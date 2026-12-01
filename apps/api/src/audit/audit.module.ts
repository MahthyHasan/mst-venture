import { getModels } from '@mst/db';
import { AuditService } from '@mst/domain';
import { Global, Module } from '@nestjs/common';
import { getConnectionToken } from '@nestjs/mongoose';
import type { Connection } from 'mongoose';

/** Available to every module, so any action can be recorded. */
@Global()
@Module({
  providers: [
    {
      provide: AuditService,
      inject: [getConnectionToken()],
      useFactory: (connection: Connection) =>
        new AuditService(getModels(connection)),
    },
  ],
  exports: [AuditService],
})
export class AuditModule {}
