import {
  availabilitySchema,
  completeDeliveryRequestSchema,
  consentSchema,
  driverProfileInputSchema,
  failDeliveryRequestSchema,
  fallbackDecisionSchema,
  fallbackRequestSchema,
  handoverRequestSchema,
  inspectReturnSchema,
  locationBatchSchema,
  pushSubscriptionInputSchema,
  receiveHandoverSchema,
  rescheduleRequestSchema,
  returnRequestSchema,
  shiftInputSchema,
  shiftStartSchema,
  syncRequestSchema,
  vehicleInputSchema,
  vehicleUpdateSchema,
  type AvailabilityRequest,
  type CashDue,
  type CashReport,
  type CompleteDeliveryRequest,
  type ConsentRequest,
  type DispatchBoard,
  type DriverMe,
  type DriverProfileInput,
  type DriverView,
  type FailDeliveryRequest,
  type FallbackDecision,
  type FallbackRequest,
  type HandoverRequest,
  type HandoverView,
  type InspectReturn,
  type LocationAck,
  type LocationBatch,
  type Order,
  type OrderList,
  type PaymentProof,
  type PhotoAck,
  type PushKey,
  type PushSubscriptionInput,
  type ReceiveHandover,
  type RescheduleRequest,
  type ReturnList,
  type ReturnRequest,
  type ShiftInput,
  type ShiftStart,
  type ShiftView,
  type SyncRequest,
  type SyncResult,
  type TrackingLink,
  type TrackingView,
  type VehicleInput,
  type VehicleUpdate,
  type VehicleView,
} from '@mst/contracts';
import {
  DomainError,
  OrderService,
  type Principal,
  type PushSender,
} from '@mst/domain';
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
  UnsupportedMediaTypeException,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { z } from 'zod';
import { CurrentPrincipal, Public } from '../auth/decorators.js';
import { detectImage, MAX_IMAGE_BYTES } from '../media/image.js';
import { OBJECT_STORE, type ObjectStore } from '../media/object-store.js';
import { RateLimit } from '../security/rate-limit.js';

const id = z.string().regex(/^[0-9a-f]{24}$/, 'Not a valid ID');
const photoId = z
  .string()
  .regex(/^[A-Za-z0-9_-]{8,64}$/, 'Not a valid photo ID');
// Anything that is not a good link is answered as not found, the same as a wrong one.
const token = z.string().max(200);

export const PUSH_SENDER = Symbol('PUSH_SENDER');

/** The driver app's own requests. Every call is limited to the driver's own jobs. */
@Controller('driver')
export class DriverController {
  constructor(
    private readonly orders: OrderService,
    @Inject(OBJECT_STORE) private readonly store: ObjectStore,
    @Inject(PUSH_SENDER) private readonly push: PushSender,
  ) {}

  private get delivery() {
    return this.orders.delivery;
  }

  @Get('me')
  @Header('Cache-Control', 'no-store')
  me(@CurrentPrincipal() principal: Principal): Promise<DriverMe> {
    return this.delivery.me(principal);
  }

  @Post('shift/start')
  @HttpCode(200)
  startShift(
    @CurrentPrincipal() principal: Principal,
    @Body({ schema: shiftStartSchema }) body: ShiftStart,
  ): Promise<DriverMe> {
    return this.delivery.startShift(principal, body);
  }

  @Post('shift/end')
  @HttpCode(200)
  endShift(@CurrentPrincipal() principal: Principal): Promise<DriverMe> {
    return this.delivery.endShift(principal);
  }

  @Post('availability')
  @HttpCode(200)
  availability(
    @CurrentPrincipal() principal: Principal,
    @Body({ schema: availabilitySchema }) body: AvailabilityRequest,
  ): Promise<DriverMe> {
    return this.delivery.setAvailability(principal, body);
  }

  @Post('consent')
  @HttpCode(200)
  consent(
    @CurrentPrincipal() principal: Principal,
    @Body({ schema: consentSchema }) body: ConsentRequest,
  ): Promise<DriverMe> {
    return this.delivery.setConsent(principal, body.location);
  }

  @Get('jobs')
  @Header('Cache-Control', 'no-store')
  jobs(@CurrentPrincipal() principal: Principal): Promise<OrderList> {
    return this.orders.jobs(principal);
  }

  @Post('jobs/:id/accept')
  @HttpCode(200)
  accept(
    @CurrentPrincipal() principal: Principal,
    @Param('id', { schema: id }) orderId: string,
  ): Promise<Order> {
    return this.delivery.accept(principal, orderId);
  }

  @Post('jobs/:id/pickup')
  @HttpCode(200)
  pickup(
    @CurrentPrincipal() principal: Principal,
    @Param('id', { schema: id }) orderId: string,
  ): Promise<Order> {
    return this.delivery.pickup(principal, orderId);
  }

  @Post('jobs/:id/start')
  @HttpCode(200)
  start(
    @CurrentPrincipal() principal: Principal,
    @Param('id', { schema: id }) orderId: string,
  ): Promise<Order> {
    return this.orders.startDelivery(principal, orderId);
  }

  @Post('jobs/:id/complete')
  @HttpCode(200)
  complete(
    @CurrentPrincipal() principal: Principal,
    @Param('id', { schema: id }) orderId: string,
    @Body({ schema: completeDeliveryRequestSchema })
    body: CompleteDeliveryRequest,
  ): Promise<Order> {
    return this.orders.completeDelivery(principal, orderId, body);
  }

  @Post('jobs/:id/fail')
  @HttpCode(200)
  fail(
    @CurrentPrincipal() principal: Principal,
    @Param('id', { schema: id }) orderId: string,
    @Body({ schema: failDeliveryRequestSchema }) body: FailDeliveryRequest,
  ): Promise<Order> {
    return this.delivery.fail(principal, orderId, body);
  }

  @Post('jobs/:id/fallback')
  @HttpCode(200)
  fallback(
    @CurrentPrincipal() principal: Principal,
    @Param('id', { schema: id }) orderId: string,
    @Body({ schema: fallbackRequestSchema }) body: FallbackRequest,
  ): Promise<Order> {
    return this.delivery.requestFallback(principal, orderId, body.reason);
  }

  /** The photo is kept for managers. It is judged by its bytes, never by its name. */
  @Post('jobs/:id/photo/:photoId')
  @HttpCode(200)
  @UseInterceptors(
    FileInterceptor('file', {
      limits: { fileSize: MAX_IMAGE_BYTES, files: 1 },
    }),
  )
  async photo(
    @CurrentPrincipal() principal: Principal,
    @Param('id', { schema: id }) orderId: string,
    @Param('photoId', { schema: photoId }) clientId: string,
    @UploadedFile() file: { buffer: Buffer } | undefined,
  ): Promise<PhotoAck> {
    if (!file) throw new BadRequestException('Take a photo first.');
    const image = detectImage(file.buffer);
    if (!image) {
      throw new UnsupportedMediaTypeException('Use a JPEG, PNG or WebP photo.');
    }
    // The same photo ID is the same file, so sending it twice keeps one.
    const key = `deliveries/${orderId}/${clientId}${image.extension}`;
    const { duplicate } = await this.delivery.recordPhoto(
      principal,
      orderId,
      clientId,
      key,
    );
    if (!duplicate) await this.store.put(key, file.buffer, image.contentType);
    return { photoId: clientId, duplicate };
  }

  @Post('jobs/:id/location')
  @HttpCode(200)
  @RateLimit({ name: 'driver-location', limit: 120, windowSeconds: 60 })
  location(
    @CurrentPrincipal() principal: Principal,
    @Param('id', { schema: id }) orderId: string,
    @Body({ schema: locationBatchSchema }) body: LocationBatch,
  ): Promise<LocationAck> {
    return this.delivery.recordLocations(principal, orderId, body.points);
  }

  @Post('sync')
  @HttpCode(200)
  sync(
    @CurrentPrincipal() principal: Principal,
    @Body({ schema: syncRequestSchema }) body: SyncRequest,
  ): Promise<SyncResult> {
    return this.delivery.sync(principal, body.actions);
  }

  @Get('cash')
  @Header('Cache-Control', 'no-store')
  cash(@CurrentPrincipal() principal: Principal): Promise<CashDue> {
    return this.delivery.cashDue(principal);
  }

  @Post('cash/handover')
  @HttpCode(201)
  handover(
    @CurrentPrincipal() principal: Principal,
    @Body({ schema: handoverRequestSchema }) body: HandoverRequest,
  ): Promise<HandoverView> {
    return this.delivery.submitHandover(principal, body);
  }

  @Get('push-key')
  pushKey(@CurrentPrincipal() principal: Principal): PushKey {
    this.delivery.requireDriver(principal);
    return this.push.publicKey ? { publicKey: this.push.publicKey } : {};
  }

  @Post('push')
  @HttpCode(204)
  async subscribe(
    @CurrentPrincipal() principal: Principal,
    @Body({ schema: pushSubscriptionInputSchema })
    body: PushSubscriptionInput,
  ): Promise<void> {
    await this.delivery.subscribePush(principal, body);
  }
}

/** Dispatch, drivers, shifts, returns and cash for staff. Each call checks its permission. */
@Controller('staff')
export class DeliveryStaffController {
  constructor(
    private readonly orders: OrderService,
    @Inject(OBJECT_STORE) private readonly store: ObjectStore,
  ) {}

  private get delivery() {
    return this.orders.delivery;
  }

  @Get('delivery/board')
  @Header('Cache-Control', 'no-store')
  board(@CurrentPrincipal() principal: Principal): Promise<DispatchBoard> {
    return this.delivery.board(principal);
  }

  @Post('delivery/vehicles')
  @HttpCode(201)
  createVehicle(
    @CurrentPrincipal() principal: Principal,
    @Body({ schema: vehicleInputSchema }) body: VehicleInput,
  ): Promise<VehicleView> {
    return this.delivery.createVehicle(principal, body);
  }

  @Post('delivery/vehicles/:id')
  @HttpCode(200)
  updateVehicle(
    @CurrentPrincipal() principal: Principal,
    @Param('id', { schema: id }) vehicleId: string,
    @Body({ schema: vehicleUpdateSchema }) body: VehicleUpdate,
  ): Promise<VehicleView> {
    return this.delivery.updateVehicle(principal, vehicleId, body);
  }

  @Post('delivery/drivers/:id/profile')
  @HttpCode(200)
  profile(
    @CurrentPrincipal() principal: Principal,
    @Param('id', { schema: id }) userId: string,
    @Body({ schema: driverProfileInputSchema }) body: DriverProfileInput,
  ): Promise<DriverView> {
    return this.delivery.saveProfile(principal, userId, body);
  }

  @Post('delivery/shifts')
  @HttpCode(201)
  createShift(
    @CurrentPrincipal() principal: Principal,
    @Body({ schema: shiftInputSchema }) body: ShiftInput,
  ): Promise<ShiftView> {
    return this.delivery.createShift(principal, body);
  }

  @Post('delivery/shifts/:id/cancel')
  @HttpCode(200)
  cancelShift(
    @CurrentPrincipal() principal: Principal,
    @Param('id', { schema: id }) shiftId: string,
  ): Promise<ShiftView> {
    return this.delivery.cancelShift(principal, shiftId);
  }

  @Post('delivery/shifts/:id/end')
  @HttpCode(200)
  endShift(
    @CurrentPrincipal() principal: Principal,
    @Param('id', { schema: id }) shiftId: string,
  ): Promise<ShiftView> {
    return this.delivery.endShiftFor(principal, shiftId);
  }

  @Post('orders/:id/unassign')
  @HttpCode(200)
  unassign(
    @CurrentPrincipal() principal: Principal,
    @Param('id', { schema: id }) orderId: string,
  ): Promise<Order> {
    return this.delivery.unassign(principal, orderId);
  }

  @Post('delivery/:id/reschedule')
  @HttpCode(200)
  reschedule(
    @CurrentPrincipal() principal: Principal,
    @Param('id', { schema: id }) orderId: string,
    @Body({ schema: rescheduleRequestSchema }) body: RescheduleRequest,
  ): Promise<Order> {
    return this.delivery.reschedule(principal, orderId, body);
  }

  @Post('delivery/:id/return')
  @HttpCode(200)
  returnParcel(
    @CurrentPrincipal() principal: Principal,
    @Param('id', { schema: id }) orderId: string,
    @Body({ schema: returnRequestSchema }) body: ReturnRequest,
  ): Promise<Order> {
    return this.delivery.returnToWarehouse(principal, orderId, body);
  }

  @Post('delivery/:id/fallback')
  @HttpCode(200)
  decideFallback(
    @CurrentPrincipal() principal: Principal,
    @Param('id', { schema: id }) orderId: string,
    @Body({ schema: fallbackDecisionSchema }) body: FallbackDecision,
  ): Promise<Order> {
    return this.delivery.decideFallback(principal, orderId, body);
  }

  @Get('delivery/returns')
  @Header('Cache-Control', 'no-store')
  returns(@CurrentPrincipal() principal: Principal): Promise<ReturnList> {
    return this.delivery.returned(principal);
  }

  @Post('delivery/:id/inspect')
  @HttpCode(200)
  inspect(
    @CurrentPrincipal() principal: Principal,
    @Param('id', { schema: id }) orderId: string,
    @Body({ schema: inspectReturnSchema }) body: InspectReturn,
  ): Promise<Order> {
    return this.delivery.inspectReturn(principal, orderId, body);
  }

  /** Only staff who dispatch can see a delivery photo; it is never public. */
  @Get('delivery/:id/photo')
  @Header('Cache-Control', 'no-store')
  async photo(
    @CurrentPrincipal() principal: Principal,
    @Param('id', { schema: id }) orderId: string,
  ): Promise<PaymentProof> {
    const path = await this.delivery.photoPath(principal, orderId);
    const stored = await this.store.get(path);
    if (!stored) throw new NotFoundException('There is no photo.');
    const chunks: Buffer[] = [];
    for await (const chunk of stored.body) {
      chunks.push(Buffer.from(chunk as Uint8Array));
    }
    return {
      contentType: path.endsWith('.png')
        ? 'image/png'
        : path.endsWith('.webp')
          ? 'image/webp'
          : 'image/jpeg',
      data: Buffer.concat(chunks).toString('base64'),
    };
  }

  @Get('delivery/cash')
  @Header('Cache-Control', 'no-store')
  cash(@CurrentPrincipal() principal: Principal): Promise<CashReport> {
    return this.delivery.cashReport(principal);
  }

  @Post('delivery/cash/:id/receive')
  @HttpCode(200)
  receive(
    @CurrentPrincipal() principal: Principal,
    @Param('id', { schema: id }) handoverId: string,
    @Body({ schema: receiveHandoverSchema }) body: ReceiveHandover,
  ): Promise<HandoverView> {
    return this.delivery.receiveHandover(principal, handoverId, body);
  }
}

/** The buyer asks for a link to share with whoever receives the parcel. */
@Controller('orders/:id')
export class OrderTrackingController {
  constructor(private readonly orders: OrderService) {}

  @Post('tracking-link')
  @HttpCode(200)
  link(
    @CurrentPrincipal() principal: Principal,
    @Param('id', { schema: id }) orderId: string,
  ): Promise<TrackingLink> {
    return this.orders.delivery.trackingLink(principal, orderId);
  }
}

/** Anyone with the link sees where the delivery is, and nothing else. */
@Public()
@Controller('track')
export class TrackingController {
  constructor(private readonly orders: OrderService) {}

  @Get(':token')
  @Header('Cache-Control', 'no-store')
  @RateLimit({ name: 'tracking', limit: 120, windowSeconds: 60 })
  async view(
    @Param('token', { schema: token }) value: string,
  ): Promise<TrackingView> {
    try {
      return await this.orders.delivery.trackingView(value);
    } catch (error) {
      if (error instanceof DomainError) {
        throw new NotFoundException(error.message);
      }
      throw error;
    }
  }
}
