import {
  contextRequestSchema,
  countryCodeSchema,
  searchQuerySchema,
  slotRequestSchema,
  zoneInputSchema,
  zoneUpdateSchema,
  type ContextRequest,
  type CountryCode,
  type PlaceList,
  type SearchParams,
  type SearchResult,
  type ShoppingContext,
  type SlotList,
  type SlotRequest,
  type Zone,
  type ZoneInput,
  type ZoneList,
  type ZoneUpdate,
} from '@mst/contracts';
import {
  CatalogService,
  ContextService,
  GazetteerGeocoder,
  ZoneService,
  type Geocoder,
  type Principal,
} from '@mst/domain';
import {
  Body,
  Controller,
  Get,
  Header,
  HttpCode,
  Inject,
  Param,
  Post,
  Query,
} from '@nestjs/common';
import { z } from 'zod';
import { CurrentPrincipal, Public } from '../auth/decorators.js';
import { RateLimit } from '../security/rate-limit.js';

export const GEOCODER = Symbol('GEOCODER');
export const defaultGeocoder = (): Geocoder => new GazetteerGeocoder();

const id = z.string().regex(/^[0-9a-f]{24}$/, 'Not a valid ID');
const placeQuery = z.strictObject({ q: z.string().trim().max(60).default('') });

/** Search, places and delivery slots for shoppers. Open to visitors. */
@Public()
@Controller('markets/:country')
export class DiscoveryController {
  constructor(
    private readonly catalog: CatalogService,
    private readonly zones: ZoneService,
    @Inject(GEOCODER) private readonly geocoder: Geocoder,
  ) {}

  @Get('search')
  @RateLimit({ name: 'search-ip', limit: 120, windowSeconds: 60 })
  search(
    @Param('country', { schema: countryCodeSchema }) country: CountryCode,
    @Query({ schema: searchQuerySchema }) query: SearchParams,
  ): Promise<SearchResult> {
    return this.catalog.search(country, query);
  }

  @Get('places')
  @RateLimit({ name: 'places-ip', limit: 60, windowSeconds: 60 })
  @Header('Cache-Control', 'no-store')
  async places(
    @Param('country', { schema: countryCodeSchema }) country: CountryCode,
    @Query({ schema: placeQuery }) query: z.output<typeof placeQuery>,
  ): Promise<PlaceList> {
    return { places: await this.geocoder.search(country, query.q) };
  }

  @Post('slots')
  @HttpCode(200)
  @RateLimit({ name: 'slots-ip', limit: 60, windowSeconds: 60 })
  @Header('Cache-Control', 'no-store')
  slots(
    @Param('country', { schema: countryCodeSchema }) country: CountryCode,
    @Body({ schema: slotRequestSchema }) body: SlotRequest,
  ): Promise<SlotList> {
    return this.zones.openSlots(country, body.location);
  }
}

/** Where a destination is, and what that means for the order. */
@Public()
@Controller('context')
export class ContextController {
  constructor(private readonly context: ContextService) {}

  @Post()
  @HttpCode(200)
  @RateLimit({ name: 'context-ip', limit: 60, windowSeconds: 60 })
  @Header('Cache-Control', 'no-store')
  resolve(
    @Body({ schema: contextRequestSchema }) body: ContextRequest,
  ): Promise<ShoppingContext> {
    return this.context.resolve(body);
  }
}

/** Delivery zones, for the staff who manage a country. */
@Controller('staff/zones')
export class ZonesController {
  constructor(private readonly zones: ZoneService) {}

  @Get()
  list(@CurrentPrincipal() principal: Principal): Promise<ZoneList> {
    return this.zones.list(principal);
  }

  @Post()
  create(
    @CurrentPrincipal() principal: Principal,
    @Body({ schema: zoneInputSchema }) body: ZoneInput,
  ): Promise<Zone> {
    return this.zones.create(principal, body);
  }

  @Post(':id')
  @HttpCode(200)
  update(
    @CurrentPrincipal() principal: Principal,
    @Param('id', { schema: id }) zoneId: string,
    @Body({ schema: zoneUpdateSchema }) body: ZoneUpdate,
  ): Promise<Zone> {
    return this.zones.update(principal, zoneId, body);
  }
}
