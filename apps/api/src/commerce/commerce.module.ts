import { getModels } from '@mst/db';
import { CatalogService, OrderService } from '@mst/domain';
import { DynamicModule, Module } from '@nestjs/common';
import { getConnectionToken } from '@nestjs/mongoose';
import type { Connection } from 'mongoose';
import {
  DriverController,
  OrdersController,
  ShopController,
  StaffController,
} from './commerce.controller.js';

@Module({})
export class CommerceModule {
  static register(options: { allowTestPayments: boolean }): DynamicModule {
    return {
      module: CommerceModule,
      controllers: [
        ShopController,
        OrdersController,
        StaffController,
        DriverController,
      ],
      providers: [
        {
          provide: CatalogService,
          inject: [getConnectionToken()],
          useFactory: (connection: Connection) =>
            new CatalogService(connection, getModels(connection)),
        },
        {
          provide: OrderService,
          inject: [getConnectionToken(), CatalogService],
          useFactory: (connection: Connection, catalog: CatalogService) =>
            new OrderService(
              connection,
              getModels(connection),
              catalog,
              options,
            ),
        },
      ],
    };
  }
}
