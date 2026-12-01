import {
  paymentFilterSchema,
  paymentRejectSchema,
  reconciliationRunSchema,
  refundDecisionSchema,
  refundRequestSchema,
  type BuyerOrder,
  type MockPayment,
  type PaymentFilter,
  type PaymentList,
  type PaymentProof,
  type PaymentReject,
  type PaymentView,
  type ReconciliationList,
  type ReconciliationReportView,
  type ReconciliationRun,
  type RefundDecision,
  type RefundList,
  type RefundRequest,
  type RefundView,
  type WebhookAck,
} from '@mst/contracts';
import { OrderService, PaymentFlow, type Principal } from '@mst/domain';
import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Header,
  HttpCode,
  Inject,
  NotFoundException,
  Param,
  Post,
  Query,
  Req,
  UnsupportedMediaTypeException,
  UploadedFile,
  UseInterceptors,
  type RawBodyRequest,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import type { Request } from 'express';
import { randomBytes } from 'node:crypto';
import { z } from 'zod';
import { CurrentPrincipal, Public } from '../auth/decorators.js';
import { detectImage, MAX_IMAGE_BYTES } from '../media/image.js';
import { OBJECT_STORE, type ObjectStore } from '../media/object-store.js';
import { RateLimit } from '../security/rate-limit.js';

const id = z.string().regex(/^[0-9a-f]{24}$/, 'Not a valid ID');
const providerName = z.string().regex(/^[a-z][a-z0-9_]{1,30}$/);
const mockRef = z.string().regex(/^mock_[0-9a-f]{24}$/);
const outcome = z.enum(['success', 'failure']);

/** A buyer paying for their own orders. */
@Controller('orders/:id')
export class OrderPaymentController {
  constructor(
    private readonly orders: OrderService,
    private readonly flow: PaymentFlow,
    @Inject(OBJECT_STORE) private readonly store: ObjectStore,
  ) {}

  @Post('pay')
  @HttpCode(200)
  pay(
    @CurrentPrincipal() principal: Principal,
    @Param('id', { schema: id }) orderId: string,
  ): Promise<BuyerOrder> {
    return this.orders.pay(principal, orderId);
  }

  /** The proof is kept for staff to look at. It never confirms the payment. */
  @Post('payment-proof')
  @HttpCode(200)
  @UseInterceptors(
    FileInterceptor('file', {
      limits: { fileSize: MAX_IMAGE_BYTES, files: 1 },
    }),
  )
  async proof(
    @CurrentPrincipal() principal: Principal,
    @Param('id', { schema: id }) orderId: string,
    @UploadedFile() file: { buffer: Buffer } | undefined,
  ): Promise<BuyerOrder> {
    if (!file) throw new BadRequestException('Choose a photo of the transfer.');
    // The file's own bytes decide, never its name or claimed type.
    const image = detectImage(file.buffer);
    if (!image) {
      throw new UnsupportedMediaTypeException('Use a JPEG, PNG or WebP photo.');
    }
    const key = `proofs/${randomBytes(16).toString('hex')}${image.extension}`;
    await this.store.put(key, file.buffer, image.contentType);
    return this.flow.uploadProof(principal, orderId, {
      path: key,
      contentType: image.contentType,
    });
  }
}

/** Reports from payment providers. Open, but only signed reports count. */
@Public()
@Controller('payments')
export class PaymentWebhookController {
  constructor(private readonly flow: PaymentFlow) {}

  @Post('webhooks/:provider')
  @HttpCode(200)
  @RateLimit({ name: 'payment-webhook', limit: 300, windowSeconds: 60 })
  async webhook(
    @Param('provider', { schema: providerName }) provider: string,
    @Req() request: RawBodyRequest<Request>,
  ): Promise<WebhookAck> {
    // The signature is over the exact bytes, so the raw body is needed.
    const raw = request.rawBody?.toString('utf8');
    if (!raw) throw new BadRequestException('The report is empty.');
    const headers = Object.fromEntries(
      Object.entries(request.headers).map(([k, v]) => [
        k.toLowerCase(),
        Array.isArray(v) ? v[0] : v,
      ]),
    );
    const { outcome: result } = await this.flow.handleWebhook(
      provider,
      raw,
      headers,
    );
    return { received: true, outcome: result };
  }

  /** The stand-in provider's hosted page. Absent unless test payments are on. */
  @Get('mock/:ref')
  @Header('Cache-Control', 'no-store')
  mockPage(
    @Param('ref', { schema: mockRef }) ref: string,
  ): Promise<MockPayment> {
    return this.flow.mockPage(ref);
  }

  @Post('mock/:ref/:outcome')
  @HttpCode(200)
  @RateLimit({ name: 'payment-mock', limit: 60, windowSeconds: 60 })
  complete(
    @Param('ref', { schema: mockRef }) ref: string,
    @Param('outcome', { schema: outcome }) result: 'success' | 'failure',
  ): Promise<MockPayment> {
    return this.flow.completeMock(ref, result);
  }
}

/** Payments, refunds and reconciliation for staff. Each call checks its permission. */
@Controller('staff')
export class StaffPaymentsController {
  constructor(
    private readonly flow: PaymentFlow,
    @Inject(OBJECT_STORE) private readonly store: ObjectStore,
  ) {}

  @Get('payments')
  @Header('Cache-Control', 'no-store')
  list(
    @CurrentPrincipal() principal: Principal,
    @Query() query: unknown,
  ): Promise<PaymentList> {
    const parsed = paymentFilterSchema.safeParse(query ?? {});
    return this.flow.list(
      principal,
      parsed.success ? parsed.data : { filter: 'attention' },
    );
  }

  /** Only staff with access to payments can see a proof; it is never public. */
  @Get('payments/:id/proof')
  @Header('Cache-Control', 'no-store')
  async proof(
    @CurrentPrincipal() principal: Principal,
    @Param('id', { schema: id }) paymentId: string,
  ): Promise<PaymentProof> {
    const found = await this.flow.proofPath(principal, paymentId);
    const stored = await this.store.get(found.path);
    if (!stored) throw new NotFoundException('There is no proof.');
    const chunks: Buffer[] = [];
    for await (const chunk of stored.body)
      chunks.push(Buffer.from(chunk as Uint8Array));
    return {
      contentType: found.contentType,
      data: Buffer.concat(chunks).toString('base64'),
    };
  }

  @Post('payments/:id/verify')
  @HttpCode(200)
  verify(
    @CurrentPrincipal() principal: Principal,
    @Param('id', { schema: id }) paymentId: string,
  ): Promise<PaymentView> {
    return this.flow.verify(principal, paymentId);
  }

  @Post('payments/:id/reject')
  @HttpCode(200)
  reject(
    @CurrentPrincipal() principal: Principal,
    @Param('id', { schema: id }) paymentId: string,
    @Body({ schema: paymentRejectSchema }) body: PaymentReject,
  ): Promise<PaymentView> {
    return this.flow.reject(principal, paymentId, body.note);
  }

  @Get('payments/reconciliation')
  reports(
    @CurrentPrincipal() principal: Principal,
  ): Promise<ReconciliationList> {
    return this.flow.listReconciliation(principal);
  }

  @Post('payments/reconciliation')
  @HttpCode(200)
  run(
    @CurrentPrincipal() principal: Principal,
    @Body({ schema: reconciliationRunSchema }) body: ReconciliationRun,
  ): Promise<ReconciliationReportView> {
    return this.flow.runReconciliation(principal, body);
  }

  @Get('refunds')
  @Header('Cache-Control', 'no-store')
  refunds(@CurrentPrincipal() principal: Principal): Promise<RefundList> {
    return this.flow.listRefunds(principal);
  }

  @Post('orders/:id/refunds')
  requestRefund(
    @CurrentPrincipal() principal: Principal,
    @Param('id', { schema: id }) orderId: string,
    @Body({ schema: refundRequestSchema }) body: RefundRequest,
  ): Promise<RefundView> {
    return this.flow.requestRefund(principal, orderId, body);
  }

  @Post('refunds/:id/approve')
  @HttpCode(200)
  approve(
    @CurrentPrincipal() principal: Principal,
    @Param('id', { schema: id }) refundId: string,
    @Body({ schema: refundDecisionSchema }) body: RefundDecision,
  ): Promise<RefundView> {
    return this.flow.approveRefund(principal, refundId, body);
  }

  @Post('refunds/:id/reject')
  @HttpCode(200)
  rejectRefund(
    @CurrentPrincipal() principal: Principal,
    @Param('id', { schema: id }) refundId: string,
    @Body({ schema: refundDecisionSchema }) body: RefundDecision,
  ): Promise<RefundView> {
    return this.flow.rejectRefund(principal, refundId, body);
  }
}

export type { PaymentFilter };
