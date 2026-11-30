import { marketSchema } from '@mst/db';
import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { MarketsController } from './markets.controller.js';
import { MarketsService } from './markets.service.js';

@Module({
  imports: [
    MongooseModule.forFeature([
      { name: 'Market', schema: marketSchema, collection: 'markets' },
    ]),
  ],
  controllers: [MarketsController],
  providers: [MarketsService],
})
export class MarketsModule {}
