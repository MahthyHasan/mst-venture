import { buildOpenApiDocument, type OpenApiDocument } from '@mst/contracts';
import { Controller, Get } from '@nestjs/common';
import { Public } from '../auth/decorators.js';

const document = buildOpenApiDocument();

@Public()
@Controller()
export class OpenApiController {
  @Get('openapi.json')
  get(): OpenApiDocument {
    return document;
  }
}
