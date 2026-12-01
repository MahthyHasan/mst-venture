import { getModels } from '@mst/db';
import {
  AdjustmentService,
  AlertService,
  AuditService,
  InventoryService,
  OutboxAdminService,
  ProcurementService,
  TransferService,
} from '@mst/domain';
import { Module } from '@nestjs/common';
import { getConnectionToken } from '@nestjs/mongoose';
import type { Connection } from 'mongoose';
import {
  InventoryController,
  ProcurementController,
} from './inventory.controller.js';

@Module({
  controllers: [InventoryController, ProcurementController],
  providers: [
    {
      provide: InventoryService,
      inject: [getConnectionToken()],
      useFactory: (connection: Connection) =>
        new InventoryService(connection, getModels(connection)),
    },
    {
      provide: AdjustmentService,
      inject: [getConnectionToken(), AuditService],
      useFactory: (connection: Connection, audit: AuditService) =>
        new AdjustmentService(connection, getModels(connection), audit),
    },
    {
      provide: TransferService,
      inject: [getConnectionToken(), AuditService],
      useFactory: (connection: Connection, audit: AuditService) =>
        new TransferService(connection, getModels(connection), audit),
    },
    {
      provide: ProcurementService,
      inject: [getConnectionToken(), AuditService],
      useFactory: (connection: Connection, audit: AuditService) =>
        new ProcurementService(connection, getModels(connection), audit),
    },
    {
      provide: AlertService,
      inject: [getConnectionToken()],
      useFactory: (connection: Connection) =>
        new AlertService(connection, getModels(connection)),
    },
    {
      provide: OutboxAdminService,
      inject: [getConnectionToken()],
      useFactory: (connection: Connection) =>
        new OutboxAdminService(getModels(connection)),
    },
  ],
})
export class InventoryModule {}
