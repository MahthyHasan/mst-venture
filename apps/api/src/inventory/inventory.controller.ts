import {
  adjustmentDecisionSchema,
  adjustmentRequestSchema,
  purchaseOrderInputSchema,
  receiptInputSchema,
  supplierInputSchema,
  supplierUpdateSchema,
  transferRequestSchema,
  type Adjustment,
  type AdjustmentDecision,
  type AdjustmentList,
  type AdjustmentRequest,
  type AlertList,
  type Inventory,
  type OutboxList,
  type PurchaseOrder,
  type PurchaseOrderInput,
  type PurchaseOrderList,
  type Receipt,
  type ReceiptInput,
  type ReceiptList,
  type Reconciliation,
  type Supplier,
  type SupplierInput,
  type SupplierList,
  type SupplierUpdate,
  type Transfer,
  type TransferList,
  type TransferRequest,
} from '@mst/contracts';
import {
  AdjustmentService,
  AlertService,
  InventoryService,
  OutboxAdminService,
  ProcurementService,
  TransferService,
  type Principal,
} from '@mst/domain';
import {
  Body,
  Controller,
  Get,
  Header,
  HttpCode,
  Param,
  Post,
  Query,
} from '@nestjs/common';
import { z } from 'zod';
import { CurrentPrincipal } from '../auth/decorators.js';

const id = z.string().regex(/^[0-9a-f]{24}$/, 'Not a valid ID');
const outboxQuery = z.strictObject({
  status: z.enum(['pending', 'processing', 'done', 'failed']).default('failed'),
});

/** Stock by warehouse, corrections, transfers, alerts and the books. */
@Controller('staff/inventory')
export class InventoryController {
  constructor(
    private readonly inventory: InventoryService,
    private readonly adjustments: AdjustmentService,
    private readonly transfers: TransferService,
    private readonly alerts: AlertService,
    private readonly outbox: OutboxAdminService,
  ) {}

  @Get('stock')
  @Header('Cache-Control', 'no-store')
  stock(@CurrentPrincipal() principal: Principal): Promise<Inventory> {
    return this.inventory.stockByWarehouse(principal);
  }

  @Get('adjustments')
  listAdjustments(
    @CurrentPrincipal() principal: Principal,
  ): Promise<AdjustmentList> {
    return this.adjustments.list(principal);
  }

  @Post('adjustments')
  requestAdjustment(
    @CurrentPrincipal() principal: Principal,
    @Body({ schema: adjustmentRequestSchema }) body: AdjustmentRequest,
  ): Promise<Adjustment> {
    return this.adjustments.request(principal, body);
  }

  @Post('adjustments/:id/approve')
  @HttpCode(200)
  approveAdjustment(
    @CurrentPrincipal() principal: Principal,
    @Param('id', { schema: id }) adjustmentId: string,
    @Body({ schema: adjustmentDecisionSchema }) body: AdjustmentDecision,
  ): Promise<Adjustment> {
    return this.adjustments.decide(principal, adjustmentId, true, body);
  }

  @Post('adjustments/:id/reject')
  @HttpCode(200)
  rejectAdjustment(
    @CurrentPrincipal() principal: Principal,
    @Param('id', { schema: id }) adjustmentId: string,
    @Body({ schema: adjustmentDecisionSchema }) body: AdjustmentDecision,
  ): Promise<Adjustment> {
    return this.adjustments.decide(principal, adjustmentId, false, body);
  }

  @Get('transfers')
  listTransfers(
    @CurrentPrincipal() principal: Principal,
  ): Promise<TransferList> {
    return this.transfers.list(principal);
  }

  @Post('transfers')
  createTransfer(
    @CurrentPrincipal() principal: Principal,
    @Body({ schema: transferRequestSchema }) body: TransferRequest,
  ): Promise<Transfer> {
    return this.transfers.create(principal, body);
  }

  @Post('transfers/:id/receive')
  @HttpCode(200)
  receiveTransfer(
    @CurrentPrincipal() principal: Principal,
    @Param('id', { schema: id }) transferId: string,
  ): Promise<Transfer> {
    return this.transfers.receive(principal, transferId);
  }

  @Post('transfers/:id/cancel')
  @HttpCode(200)
  cancelTransfer(
    @CurrentPrincipal() principal: Principal,
    @Param('id', { schema: id }) transferId: string,
  ): Promise<Transfer> {
    return this.transfers.cancel(principal, transferId);
  }

  @Get('alerts')
  @Header('Cache-Control', 'no-store')
  listAlerts(@CurrentPrincipal() principal: Principal): Promise<AlertList> {
    return this.alerts.list(principal);
  }

  @Get('outbox')
  @Header('Cache-Control', 'no-store')
  listOutbox(
    @CurrentPrincipal() principal: Principal,
    @Query({ schema: outboxQuery }) query: z.output<typeof outboxQuery>,
  ): Promise<OutboxList> {
    return this.outbox.list(principal, query.status);
  }

  @Post('outbox/:id/retry')
  @HttpCode(204)
  retryOutbox(
    @CurrentPrincipal() principal: Principal,
    @Param('id', { schema: id }) eventId: string,
  ): Promise<void> {
    return this.outbox.retry(principal, eventId);
  }

  @Get('reconciliation')
  @Header('Cache-Control', 'no-store')
  reconciliation(
    @CurrentPrincipal() principal: Principal,
  ): Promise<Reconciliation> {
    return this.inventory.reconcile(principal);
  }
}

/** Suppliers, purchase orders and the goods that arrive against them. */
@Controller('staff/procurement')
export class ProcurementController {
  constructor(private readonly procurement: ProcurementService) {}

  @Get('suppliers')
  suppliers(@CurrentPrincipal() principal: Principal): Promise<SupplierList> {
    return this.procurement.listSuppliers(principal);
  }

  @Post('suppliers')
  createSupplier(
    @CurrentPrincipal() principal: Principal,
    @Body({ schema: supplierInputSchema }) body: SupplierInput,
  ): Promise<Supplier> {
    return this.procurement.createSupplier(principal, body);
  }

  @Post('suppliers/:id')
  @HttpCode(200)
  updateSupplier(
    @CurrentPrincipal() principal: Principal,
    @Param('id', { schema: id }) supplierId: string,
    @Body({ schema: supplierUpdateSchema }) body: SupplierUpdate,
  ): Promise<Supplier> {
    return this.procurement.updateSupplier(principal, supplierId, body);
  }

  @Get('orders')
  orders(@CurrentPrincipal() principal: Principal): Promise<PurchaseOrderList> {
    return this.procurement.listOrders(principal);
  }

  @Post('orders')
  createOrder(
    @CurrentPrincipal() principal: Principal,
    @Body({ schema: purchaseOrderInputSchema }) body: PurchaseOrderInput,
  ): Promise<PurchaseOrder> {
    return this.procurement.createOrder(principal, body);
  }

  @Post('orders/:id/approve')
  @HttpCode(200)
  approve(
    @CurrentPrincipal() principal: Principal,
    @Param('id', { schema: id }) orderId: string,
  ): Promise<PurchaseOrder> {
    return this.procurement.approve(principal, orderId);
  }

  @Post('orders/:id/cancel')
  @HttpCode(200)
  cancel(
    @CurrentPrincipal() principal: Principal,
    @Param('id', { schema: id }) orderId: string,
  ): Promise<PurchaseOrder> {
    return this.procurement.cancel(principal, orderId);
  }

  @Post('orders/:id/receipts')
  receive(
    @CurrentPrincipal() principal: Principal,
    @Param('id', { schema: id }) orderId: string,
    @Body({ schema: receiptInputSchema }) body: ReceiptInput,
  ): Promise<Receipt> {
    return this.procurement.receive(principal, orderId, body);
  }

  @Get('orders/:id/receipts')
  async receipts(
    @CurrentPrincipal() principal: Principal,
    @Param('id', { schema: id }) orderId: string,
  ): Promise<ReceiptList> {
    return {
      receipts: await this.procurement.listReceipts(principal, orderId),
    };
  }
}
