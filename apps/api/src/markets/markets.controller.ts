import type { MarketList } from '@mst/contracts';
import { Controller, Get } from '@nestjs/common';
import { MarketsService } from './markets.service.js';

@Controller('markets')
export class MarketsController {
  constructor(private readonly markets: MarketsService) {}

  @Get()
  list(): Promise<MarketList> {
    return this.markets.list();
  }
}
