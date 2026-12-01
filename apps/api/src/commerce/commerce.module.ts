import { getModels } from '@mst/db';
import {
  AuditService,
  CatalogService,
  ContextService,
  ImportService,
  OrderService,
  TaxonomyService,
  ZoneService,
} from '@mst/domain';
import { DynamicModule, Module } from '@nestjs/common';
import { getConnectionToken } from '@nestjs/mongoose';
import type { Connection } from 'mongoose';
import {
  DriverController,
  OrdersController,
  ShopController,
  StaffController,
} from './commerce.controller.js';
import {
  CatalogAdminController,
  ShopCategoriesController,
} from './taxonomy.controller.js';
import {
  ContextController,
  defaultGeocoder,
  DiscoveryController,
  GEOCODER,
  ZonesController,
} from './geo.controller.js';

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
        ShopCategoriesController,
        CatalogAdminController,
        DiscoveryController,
        ContextController,
        ZonesController,
      ],
      providers: [
        {
          provide: CatalogService,
          inject: [getConnectionToken(), AuditService],
          useFactory: (connection: Connection, audit: AuditService) =>
            new CatalogService(connection, getModels(connection), audit),
        },
        { provide: GEOCODER, useFactory: defaultGeocoder },
        {
          provide: ZoneService,
          inject: [getConnectionToken(), AuditService],
          useFactory: (connection: Connection, audit: AuditService) =>
            new ZoneService(connection, getModels(connection), audit),
        },
        {
          provide: ContextService,
          inject: [getConnectionToken()],
          useFactory: (connection: Connection) =>
            new ContextService(getModels(connection)),
        },
        {
          provide: ImportService,
          inject: [getConnectionToken(), CatalogService],
          useFactory: (connection: Connection, catalog: CatalogService) =>
            new ImportService(getModels(connection), catalog),
        },
        {
          provide: TaxonomyService,
          inject: [getConnectionToken(), AuditService],
          useFactory: (connection: Connection, audit: AuditService) =>
            new TaxonomyService(connection, getModels(connection), audit),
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
