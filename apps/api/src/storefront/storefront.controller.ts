import {
  cartMergeSchema,
  cartPutSchema,
  cartReviewRequestSchema,
  countryCodeSchema,
  couponInputSchema,
  couponUpdateSchema,
  type CartContent,
  type CartMerge,
  type CartPut,
  type CartReview,
  type CartReviewRequest,
  type CountryCode,
  type Coupon,
  type CouponInput,
  type CouponList,
  type CouponUpdate,
} from '@mst/contracts';
import { CartService, CouponService, type Principal } from '@mst/domain';
import {
  Body,
  Controller,
  Get,
  Header,
  HttpCode,
  Param,
  Post,
} from '@nestjs/common';
import { z } from 'zod';
import { CurrentPrincipal } from '../auth/decorators.js';

const id = z.string().regex(/^[0-9a-f]{24}$/, 'Not a valid ID');

/** A signed-in customer's saved cart, one per country. */
@Controller('cart/:country')
export class CartController {
  constructor(private readonly carts: CartService) {}

  @Get()
  @Header('Cache-Control', 'no-store')
  get(
    @CurrentPrincipal() principal: Principal,
    @Param('country', { schema: countryCodeSchema }) country: CountryCode,
  ): Promise<CartContent> {
    return this.carts.get(principal, country);
  }

  @Post()
  @HttpCode(200)
  save(
    @CurrentPrincipal() principal: Principal,
    @Param('country', { schema: countryCodeSchema }) country: CountryCode,
    @Body({ schema: cartPutSchema }) body: CartPut,
  ): Promise<CartContent> {
    return this.carts.save(principal, country, body.items);
  }

  @Post('merge')
  @HttpCode(200)
  merge(
    @CurrentPrincipal() principal: Principal,
    @Param('country', { schema: countryCodeSchema }) country: CountryCode,
    @Body({ schema: cartMergeSchema }) body: CartMerge,
  ): Promise<CartContent> {
    return this.carts.merge(principal, country, body.items);
  }

  @Post('review')
  @HttpCode(200)
  review(
    @CurrentPrincipal() principal: Principal,
    @Param('country', { schema: countryCodeSchema }) country: CountryCode,
    @Body({ schema: cartReviewRequestSchema }) body: CartReviewRequest,
  ): Promise<CartReview> {
    return this.carts.review(principal, country, body);
  }
}

/** Discount codes, managed by admins within their countries. */
@Controller('staff/coupons')
export class CouponsController {
  constructor(private readonly coupons: CouponService) {}

  @Get()
  list(@CurrentPrincipal() principal: Principal): Promise<CouponList> {
    return this.coupons.list(principal);
  }

  @Post()
  create(
    @CurrentPrincipal() principal: Principal,
    @Body({ schema: couponInputSchema }) body: CouponInput,
  ): Promise<Coupon> {
    return this.coupons.create(principal, body);
  }

  @Post(':id')
  @HttpCode(200)
  update(
    @CurrentPrincipal() principal: Principal,
    @Param('id', { schema: id }) couponId: string,
    @Body({ schema: couponUpdateSchema }) body: CouponUpdate,
  ): Promise<Coupon> {
    return this.coupons.update(principal, couponId, body);
  }
}
