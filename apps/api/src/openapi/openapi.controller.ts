import { buildOpenApiDocument, type OpenApiDocument } from '@mst/contracts';
import { Controller, Get } from '@nestjs/common';

const document = buildOpenApiDocument();

@Controller()
export class OpenApiController {
  @Get('openapi.json')
  get(): OpenApiDocument {
    return document;
  }
}
