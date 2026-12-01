import { getModels } from '@mst/db';
import { AuditService, CatalogService, OrderService } from '@mst/domain';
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
          inject: [getConnectionToken(), AuditService],
          useFactory: (connection: Connection, audit: AuditService) =>
            new CatalogService(connection, getModels(connection), audit),
        },
        {
          provide: OrderService,
          inject: [getConnectionToken(), CatalogService, AuditService],
          useFactory: (
            connection: Connection,
            catalog: CatalogService,
            audit: AuditService,
          ) =>
            new OrderService(
              connection,
              getModels(connection),
              catalog,
              audit,
              options,
            ),
        },
      ],
    };
  }
}
