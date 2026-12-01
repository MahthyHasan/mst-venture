import {
  brandInputSchema,
  brandUpdateSchema,
  categoryInputSchema,
  categoryUpdateSchema,
  countryCodeSchema,
  importRequestSchema,
  marketOfferSchema,
  taxCategoryInputSchema,
  taxRateInputSchema,
  type Brand,
  type BrandInput,
  type BrandUpdate,
  type Category,
  type CategoryInput,
  type CategoryUpdate,
  type CountryCode,
  type ImportReport,
  type ImportRequest,
  type StockList,
  type CreateProductRequest,
  type MissingTranslationList,
  type PriceHistory,
  type ShopCategoryList,
  type TaxCategory,
  type TaxCategoryInput,
  type TaxRate,
  type TaxRateInput,
  type Taxonomy,
} from '@mst/contracts';
import {
  CatalogService,
  ImportService,
  TaxonomyService,
  type Principal,
} from '@mst/domain';
import { Body, Controller, Get, HttpCode, Param, Post } from '@nestjs/common';
import { z } from 'zod';
import { CurrentPrincipal, Public } from '../auth/decorators.js';

const id = z.string().regex(/^[0-9a-f]{24}$/, 'Not a valid ID');

/** The categories a destination shows. Open to visitors. */
@Public()
@Controller('markets/:country')
export class ShopCategoriesController {
  constructor(private readonly taxonomy: TaxonomyService) {}

  @Get('categories')
  categories(
    @Param('country', { schema: countryCodeSchema }) country: CountryCode,
  ): Promise<ShopCategoryList> {
    return this.taxonomy.shopCategories(country);
  }
}

/** Categories, brands, tax rules, price history and translations for staff. */
@Controller('staff')
export class CatalogAdminController {
  constructor(
    private readonly taxonomy: TaxonomyService,
    private readonly catalog: CatalogService,
    private readonly importer: ImportService,
  ) {}

  @Get('catalog/taxonomy')
  list(@CurrentPrincipal() principal: Principal): Promise<Taxonomy> {
    return this.taxonomy.taxonomy(principal);
  }

  @Post('catalog/categories')
  createCategory(
    @CurrentPrincipal() principal: Principal,
    @Body({ schema: categoryInputSchema }) body: CategoryInput,
  ): Promise<Category> {
    return this.taxonomy.createCategory(principal, body);
  }

  @Post('catalog/categories/:id')
  @HttpCode(200)
  updateCategory(
    @CurrentPrincipal() principal: Principal,
    @Param('id', { schema: id }) categoryId: string,
    @Body({ schema: categoryUpdateSchema }) body: CategoryUpdate,
  ): Promise<Category> {
    return this.taxonomy.updateCategory(principal, categoryId, body);
  }

  @Post('catalog/brands')
  createBrand(
    @CurrentPrincipal() principal: Principal,
    @Body({ schema: brandInputSchema }) body: BrandInput,
  ): Promise<Brand> {
    return this.taxonomy.createBrand(principal, body);
  }

  @Post('catalog/brands/:id')
  @HttpCode(200)
  updateBrand(
    @CurrentPrincipal() principal: Principal,
    @Param('id', { schema: id }) brandId: string,
    @Body({ schema: brandUpdateSchema }) body: BrandUpdate,
  ): Promise<Brand> {
    return this.taxonomy.updateBrand(principal, brandId, body);
  }

  @Post('catalog/tax-categories')
  createTaxCategory(
    @CurrentPrincipal() principal: Principal,
    @Body({ schema: taxCategoryInputSchema }) body: TaxCategoryInput,
  ): Promise<TaxCategory> {
    return this.taxonomy.createTaxCategory(principal, body);
  }

  @Post('catalog/tax-rates')
  @HttpCode(200)
  setTaxRate(
    @CurrentPrincipal() principal: Principal,
    @Body({ schema: taxRateInputSchema }) body: TaxRateInput,
  ): Promise<TaxRate> {
    return this.taxonomy.setTaxRate(principal, body);
  }

  @Get('stock/:id/prices')
  prices(
    @CurrentPrincipal() principal: Principal,
    @Param('id', { schema: id }) marketProductId: string,
  ): Promise<PriceHistory> {
    return this.catalog.priceHistory(principal, marketProductId);
  }

  @Get('translations')
  translations(
    @CurrentPrincipal() principal: Principal,
  ): Promise<MissingTranslationList> {
    return this.taxonomy.missingTranslations(principal);
  }

  @Post('catalog/import')
  @HttpCode(200)
  importProducts(
    @CurrentPrincipal() principal: Principal,
    @Body({ schema: importRequestSchema }) body: ImportRequest,
  ): Promise<ImportReport> {
    return this.importer.run(principal, body);
  }

  @Post('products/:id/markets')
  @HttpCode(200)
  addMarketOffer(
    @CurrentPrincipal() principal: Principal,
    @Param('id', { schema: id }) productId: string,
    @Body({ schema: marketOfferSchema })
    body: CreateProductRequest['markets'][number],
  ): Promise<StockList> {
    return this.catalog.addMarketOffer(principal, productId, body);
  }
}
