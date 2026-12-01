import { getModels } from '@mst/db';
import { AddressService, ContactService } from '@mst/domain';
import { Module } from '@nestjs/common';
import { getConnectionToken } from '@nestjs/mongoose';
import type { Connection } from 'mongoose';
import {
  AddressesController,
  ContactController,
  MessagesController,
} from './account.controller.js';

@Module({
  controllers: [AddressesController, ContactController, MessagesController],
  providers: [
    {
      provide: AddressService,
      inject: [getConnectionToken()],
      useFactory: (connection: Connection) =>
        new AddressService(connection, getModels(connection)),
    },
    {
      provide: ContactService,
      inject: [getConnectionToken()],
      useFactory: (connection: Connection) =>
        new ContactService(getModels(connection)),
    },
  ],
})
export class AccountModule {}
