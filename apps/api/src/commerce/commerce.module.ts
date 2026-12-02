import { getModels } from '@mst/db';
import {
  AuditService,
  CatalogService,
  ContextService,
  createProviderRegistry,
  NoPush,
  VapidPush,
  PaymentFlow,
  ImportService,
  OrderService,
  TaxonomyService,
  ZoneService,
} from '@mst/domain';
import { DynamicModule, Module } from '@nestjs/common';
import { getConnectionToken } from '@nestjs/mongoose';
import type { Connection } from 'mongoose';
import {
  OrdersController,
  ShopController,
  StaffController,
} from './commerce.controller.js';
import {
  DeliveryStaffController,
  DriverController,
  OrderTrackingController,
  PUSH_SENDER,
  TrackingController,
} from './delivery.controller.js';
import {
  FulfilmentController,
  SubstitutionController,
} from './fulfilment.controller.js';
import {
  OrderPaymentController,
  PaymentWebhookController,
  StaffPaymentsController,
} from './payments.controller.js';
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
  static register(options: {
    allowTestPayments: boolean;
    /** The card provider of each country (`none`: no card payment there). */
    cardProviders: { LK: 'none' | 'mock'; QA: 'none' | 'mock' };
    webhookSecret: string;
    webUrl: string;
    trackingSecret: string;
    locationRetentionDays: number;
    /** Keys for alerts to drivers' phones; without them alerts go by SMS. */
    vapid?: { publicKey: string; privateKey: string; subject: string };
  }): DynamicModule {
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
        OrderPaymentController,
        FulfilmentController,
        SubstitutionController,
        DeliveryStaffController,
        OrderTrackingController,
        TrackingController,
        PaymentWebhookController,
        StaffPaymentsController,
      ],
      providers: [
        {
          provide: PUSH_SENDER,
          useFactory: () =>
            options.vapid
              ? new VapidPush(
                  options.vapid.publicKey,
                  options.vapid.privateKey,
                  options.vapid.subject,
                )
              : new NoPush(),
        },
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
              {
                allowTestPayments: options.allowTestPayments,
                providers: createProviderRegistry(
                  getModels(connection),
                  options.cardProviders,
                  {
                    webhookSecret: options.webhookSecret,
                    webUrl: options.webUrl,
                  },
                ),
                payments: { webUrl: options.webUrl },
                delivery: {
                  trackingSecret: options.trackingSecret,
                  locationRetentionDays: options.locationRetentionDays,
                },
              },
            ),
        },
        {
          provide: PaymentFlow,
          inject: [getConnectionToken(), OrderService, AuditService],
          useFactory: (
            connection: Connection,
            orders: OrderService,
            audit: AuditService,
          ) =>
            new PaymentFlow(connection, getModels(connection), orders, audit),
        },
      ],
    };
  }
}
