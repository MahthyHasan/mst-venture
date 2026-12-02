import {
  assignPickerRequestSchema,
  measureRequestSchema,
  packRequestSchema,
  pickRequestSchema,
  shortRequestSchema,
  substituteRequestSchema,
  type AssignPickerRequest,
  type BuyerOrder,
  type Label,
  type MeasureRequest,
  type PackRequest,
  type PickList,
  type PickRequest,
  type Queue,
  type ShortRequest,
  type SubstituteRequest,
} from '@mst/contracts';
import { OrderService, type Principal } from '@mst/domain';
import {
  Body,
  Controller,
  Get,
  Header,
  HttpCode,
  Param,
  Post,
} from '@nestjs/common';
import { z } from 'zod';
import { CurrentPrincipal } from '../auth/decorators.js';

const id = z.string().regex(/^[0-9a-f]{24}$/, 'Not a valid ID');

/** The warehouse: take an order, pick it, settle what is short, pack it. */
@Controller('staff/fulfilment')
export class FulfilmentController {
  constructor(private readonly orders: OrderService) {}

  private get fulfilment() {
    return this.orders.fulfilment;
  }

  @Get()
  @Header('Cache-Control', 'no-store')
  queue(@CurrentPrincipal() principal: Principal): Promise<Queue> {
    return this.fulfilment.queue(principal);
  }

  @Get(':id')
  @Header('Cache-Control', 'no-store')
  view(
    @CurrentPrincipal() principal: Principal,
    @Param('id', { schema: id }) orderId: string,
  ): Promise<PickList> {
    return this.fulfilment.view(principal, orderId);
  }

  @Post(':id/claim')
  @HttpCode(200)
  claim(
    @CurrentPrincipal() principal: Principal,
    @Param('id', { schema: id }) orderId: string,
  ): Promise<PickList> {
    return this.fulfilment.claim(principal, orderId);
  }

  @Post(':id/assign')
  @HttpCode(200)
  assign(
    @CurrentPrincipal() principal: Principal,
    @Param('id', { schema: id }) orderId: string,
    @Body({ schema: assignPickerRequestSchema }) body: AssignPickerRequest,
  ): Promise<PickList> {
    return this.fulfilment.assign(principal, orderId, body.userId);
  }

  @Post(':id/pick')
  @HttpCode(200)
  pick(
    @CurrentPrincipal() principal: Principal,
    @Param('id', { schema: id }) orderId: string,
    @Body({ schema: pickRequestSchema }) body: PickRequest,
  ): Promise<PickList> {
    return this.fulfilment.pick(principal, orderId, body);
  }

  @Post(':id/short')
  @HttpCode(200)
  short(
    @CurrentPrincipal() principal: Principal,
    @Param('id', { schema: id }) orderId: string,
    @Body({ schema: shortRequestSchema }) body: ShortRequest,
  ): Promise<PickList> {
    return this.fulfilment.reportShort(principal, orderId, body);
  }

  @Post(':id/weight')
  @HttpCode(200)
  weight(
    @CurrentPrincipal() principal: Principal,
    @Param('id', { schema: id }) orderId: string,
    @Body({ schema: measureRequestSchema }) body: MeasureRequest,
  ): Promise<PickList> {
    return this.fulfilment.measure(principal, orderId, body);
  }

  @Post(':id/substitute')
  @HttpCode(200)
  substitute(
    @CurrentPrincipal() principal: Principal,
    @Param('id', { schema: id }) orderId: string,
    @Body({ schema: substituteRequestSchema }) body: SubstituteRequest,
  ): Promise<PickList> {
    return this.fulfilment.propose(principal, orderId, body);
  }

  @Post(':id/pack')
  @HttpCode(200)
  pack(
    @CurrentPrincipal() principal: Principal,
    @Param('id', { schema: id }) orderId: string,
    @Body({ schema: packRequestSchema }) body: PackRequest,
  ): Promise<PickList> {
    return this.fulfilment.pack(principal, orderId, body);
  }

  @Get(':id/label')
  @Header('Cache-Control', 'no-store')
  label(
    @CurrentPrincipal() principal: Principal,
    @Param('id', { schema: id }) orderId: string,
  ): Promise<Label> {
    return this.fulfilment.label(principal, orderId);
  }
}

/** The buyer's answer to a replacement the warehouse proposed. */
@Controller('orders/:id/substitutions/:productId')
export class SubstitutionController {
  constructor(private readonly orders: OrderService) {}

  @Post('approve')
  @HttpCode(200)
  approve(
    @CurrentPrincipal() principal: Principal,
    @Param('id', { schema: id }) orderId: string,
    @Param('productId', { schema: id }) productId: string,
  ): Promise<BuyerOrder> {
    return this.orders.answerSubstitution(principal, orderId, productId, true);
  }

  @Post('reject')
  @HttpCode(200)
  reject(
    @CurrentPrincipal() principal: Principal,
    @Param('id', { schema: id }) orderId: string,
    @Param('productId', { schema: id }) productId: string,
  ): Promise<BuyerOrder> {
    return this.orders.answerSubstitution(principal, orderId, productId, false);
  }
}
