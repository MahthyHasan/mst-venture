import {
  advanceRequestSchema,
  assignRequestSchema,
  checkoutRequestSchema,
  completeDeliveryRequestSchema,
  countryCodeSchema,
  failDeliveryRequestSchema,
  quoteRequestSchema,
  stockUpdateRequestSchema,
  type AdvanceRequest,
  type AreaList,
  type AssignRequest,
  type BuyerOrder,
  type BuyerOrderList,
  type CheckoutRequest,
  type CompleteDeliveryRequest,
  type CountryCode,
  type DriverList,
  type FailDeliveryRequest,
  type Order,
  type OrderList,
  type ProductList,
  type Quote,
  type QuoteRequest,
  type StockItem,
  type StockList,
  type StockUpdateRequest,
} from '@mst/contracts';
import { CatalogService, OrderService, type Principal } from '@mst/domain';
import { Body, Controller, Get, HttpCode, Param, Post } from '@nestjs/common';
import { z } from 'zod';
import { CurrentPrincipal, Public } from '../auth/decorators.js';

const id = z.string().regex(/^[0-9a-f]{24}$/, 'Not a valid ID');

/** What a destination sells. Open to visitors. */
@Public()
@Controller('markets/:country')
export class ShopController {
  constructor(private readonly catalog: CatalogService) {}

  @Get('areas')
  areas(
    @Param('country', { schema: countryCodeSchema }) country: CountryCode,
  ): Promise<AreaList> {
    return this.catalog.areas(country);
  }

  @Get('products')
  products(
    @Param('country', { schema: countryCodeSchema }) country: CountryCode,
  ): Promise<ProductList> {
    return this.catalog.products(country);
  }

  @Post('quote')
  @HttpCode(200)
  quote(
    @Param('country', { schema: countryCodeSchema }) country: CountryCode,
    @Body({ schema: quoteRequestSchema }) body: QuoteRequest,
  ): Promise<Quote> {
    return this.catalog.quote(country, body);
  }
}

/** A signed-in buyer's own orders. */
@Controller('orders')
export class OrdersController {
  constructor(private readonly orders: OrderService) {}

  @Post()
  checkout(
    @CurrentPrincipal() principal: Principal,
    @Body({ schema: checkoutRequestSchema }) body: CheckoutRequest,
  ): Promise<BuyerOrder> {
    return this.orders.checkout(principal, body);
  }

  @Get()
  mine(@CurrentPrincipal() principal: Principal): Promise<BuyerOrderList> {
    return this.orders.mine(principal);
  }

  @Post(':id/cancel')
  @HttpCode(200)
  cancel(
    @CurrentPrincipal() principal: Principal,
    @Param('id', { schema: id }) orderId: string,
  ): Promise<BuyerOrder> {
    return this.orders.cancelOwn(principal, orderId);
  }
}

/** Staff work. Each service call checks the permission and country scope. */
@Controller('staff')
export class StaffController {
  constructor(
    private readonly orders: OrderService,
    private readonly catalog: CatalogService,
  ) {}

  @Get('orders')
  list(@CurrentPrincipal() principal: Principal): Promise<OrderList> {
    return this.orders.staffList(principal);
  }

  @Post('orders/:id/advance')
  @HttpCode(200)
  advance(
    @CurrentPrincipal() principal: Principal,
    @Param('id', { schema: id }) orderId: string,
    @Body({ schema: advanceRequestSchema }) body: AdvanceRequest,
  ): Promise<Order> {
    return this.orders.advance(principal, orderId, body.to);
  }

  @Post('orders/:id/assign')
  @HttpCode(200)
  assign(
    @CurrentPrincipal() principal: Principal,
    @Param('id', { schema: id }) orderId: string,
    @Body({ schema: assignRequestSchema }) body: AssignRequest,
  ): Promise<Order> {
    return this.orders.assign(principal, orderId, body.driverId);
  }

  @Post('orders/:id/redispatch')
  @HttpCode(200)
  redispatch(
    @CurrentPrincipal() principal: Principal,
    @Param('id', { schema: id }) orderId: string,
  ): Promise<Order> {
    return this.orders.redispatch(principal, orderId);
  }

  @Get('drivers')
  drivers(@CurrentPrincipal() principal: Principal): Promise<DriverList> {
    return this.orders.drivers(principal);
  }

  @Get('stock')
  stock(@CurrentPrincipal() principal: Principal): Promise<StockList> {
    return this.catalog.stock(principal);
  }

  @Post('stock/:id')
  @HttpCode(200)
  updateStock(
    @CurrentPrincipal() principal: Principal,
    @Param('id', { schema: id }) itemId: string,
    @Body({ schema: stockUpdateRequestSchema }) body: StockUpdateRequest,
  ): Promise<StockItem> {
    return this.catalog.updateStock(principal, itemId, body);
  }
}

/** A driver's own deliveries. */
@Controller('driver/jobs')
export class DriverController {
  constructor(private readonly orders: OrderService) {}

  @Get()
  jobs(@CurrentPrincipal() principal: Principal): Promise<OrderList> {
    return this.orders.jobs(principal);
  }

  @Post(':id/start')
  @HttpCode(200)
  start(
    @CurrentPrincipal() principal: Principal,
    @Param('id', { schema: id }) orderId: string,
  ): Promise<Order> {
    return this.orders.startDelivery(principal, orderId);
  }

  @Post(':id/complete')
  @HttpCode(200)
  complete(
    @CurrentPrincipal() principal: Principal,
    @Param('id', { schema: id }) orderId: string,
    @Body({ schema: completeDeliveryRequestSchema })
    body: CompleteDeliveryRequest,
  ): Promise<Order> {
    return this.orders.completeDelivery(principal, orderId, body);
  }

  @Post(':id/fail')
  @HttpCode(200)
  fail(
    @CurrentPrincipal() principal: Principal,
    @Param('id', { schema: id }) orderId: string,
    @Body({ schema: failDeliveryRequestSchema }) body: FailDeliveryRequest,
  ): Promise<Order> {
    return this.orders.failDelivery(principal, orderId, body.reason);
  }
}
