import { DynamicModule, Global, Module } from '@nestjs/common';
import { MediaController } from './media.controller.js';
import {
  OBJECT_STORE,
  S3ObjectStore,
  type S3Settings,
} from './object-store.js';

@Global()
@Module({})
export class MediaModule {
  static register(settings: S3Settings): DynamicModule {
    return {
      module: MediaModule,
      controllers: [MediaController],
      providers: [
        {
          provide: OBJECT_STORE,
          useFactory: () => new S3ObjectStore(settings),
        },
      ],
      exports: [OBJECT_STORE],
    };
  }
}
