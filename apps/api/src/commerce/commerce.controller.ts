import {
  advanceRequestSchema,
  assignRequestSchema,
  checkoutRequestSchema,
  completeDeliveryRequestSchema,
  countryCodeSchema,
  createProductRequestSchema,
  updateProductRequestSchema,
  type CreateProductRequest,
  type UpdateProductRequest,
  failDeliveryRequestSchema,
  quoteRequestSchema,
  stockUpdateRequestSchema,
  type AdvanceRequest,
  type AreaList,
  type AuditList,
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
import {
  AuditService,
  CatalogService,
  OrderService,
  type Principal,
} from '@mst/domain';
import { randomBytes } from 'node:crypto';
import {
  BadRequestException,
  Body,
  Controller,
  Get,
  HttpCode,
  Inject,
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

const id = z.string().regex(/^[0-9a-f]{24}$/, 'Not a valid ID');

/** What a destination sells. Open to visitors. */
@Public()
@Controller('markets/:country')
export class ShopController {
  constructor(
    private readonly catalog: CatalogService,
    private readonly orders: OrderService,
  ) {}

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
    return this.orders.quote(country, body);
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
    private readonly audit: AuditService,
    @Inject(OBJECT_STORE) private readonly store: ObjectStore,
  ) {}

  @Post('products')
  createProduct(
    @CurrentPrincipal() principal: Principal,
    @Body({ schema: createProductRequestSchema }) body: CreateProductRequest,
  ): Promise<StockList> {
    return this.catalog.createProduct(principal, body);
  }

  @Post('products/:id')
  @HttpCode(200)
  updateProduct(
    @CurrentPrincipal() principal: Principal,
    @Param('id', { schema: id }) productId: string,
    @Body({ schema: updateProductRequestSchema }) body: UpdateProductRequest,
  ): Promise<StockList> {
    return this.catalog.updateProduct(principal, productId, body);
  }

  @Post('products/:id/image')
  @HttpCode(200)
  @UseInterceptors(
    FileInterceptor('file', {
      limits: { fileSize: MAX_IMAGE_BYTES, files: 1 },
    }),
  )
  async uploadImage(
    @CurrentPrincipal() principal: Principal,
    @Param('id', { schema: id }) productId: string,
    @UploadedFile() file?: Express.Multer.File,
  ): Promise<StockList> {
    if (!file) throw new BadRequestException('Choose an image file.');
    // The file's own bytes decide what it is, not its name or claimed type.
    const image = detectImage(file.buffer);
    if (!image) {
      throw new UnsupportedMediaTypeException('Use a JPEG, PNG or WebP photo.');
    }
    await this.catalog.assertCanManageProduct(principal, productId);

    const key = `${randomBytes(16).toString('hex')}${image.extension}`;
    await this.store.put(`products/${key}`, file.buffer, image.contentType);
    try {
      const previous = await this.catalog.setProductImage(
        principal,
        productId,
        key,
      );
      if (previous) {
        await this.store.remove(`products/${previous}`).catch(() => undefined);
      }
    } catch (error) {
      await this.store.remove(`products/${key}`).catch(() => undefined);
      throw error;
    }
    return this.catalog.productItems(principal, productId);
  }

  @Get('audit')
  activity(@CurrentPrincipal() principal: Principal): Promise<AuditList> {
    return this.audit.list(principal);
  }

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
