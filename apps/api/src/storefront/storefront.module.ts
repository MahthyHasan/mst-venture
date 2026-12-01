import { getModels } from '@mst/db';
import { AuditService, CartService, CouponService } from '@mst/domain';
import { Module } from '@nestjs/common';
import { getConnectionToken } from '@nestjs/mongoose';
import type { Connection } from 'mongoose';
import { CartController, CouponsController } from './storefront.controller.js';

@Module({
  controllers: [CartController, CouponsController],
  providers: [
    {
      provide: CartService,
      inject: [getConnectionToken()],
      useFactory: (connection: Connection) =>
        new CartService(getModels(connection)),
    },
    {
      provide: CouponService,
      inject: [getConnectionToken(), AuditService],
      useFactory: (connection: Connection, audit: AuditService) =>
        new CouponService(connection, getModels(connection), audit),
    },
  ],
})
export class StorefrontModule {}
