import type { MarketList } from '@mst/contracts';
import { Controller, Get } from '@nestjs/common';
import { MarketsService } from './markets.service.js';
import { Public } from '../auth/decorators.js';

@Public()
@Controller('markets')
export class MarketsController {
  constructor(private readonly markets: MarketsService) {}

  @Get()
  list(): Promise<MarketList> {
    return this.markets.list();
  }
}
