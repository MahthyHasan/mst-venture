import {
  Controller,
  Get,
  Header,
  Inject,
  NotFoundException,
  Param,
  StreamableFile,
} from '@nestjs/common';
import { z } from 'zod';
import { Public } from '../auth/decorators.js';
import { OBJECT_STORE, type ObjectStore } from './object-store.js';

// Names are made by this API: 32 random hex characters and a known extension.
const photoName = z
  .string()
  .regex(/^[0-9a-f]{32}\.(jpg|png|webp)$/, 'Not a photo name');

/** Product photos are shown to shoppers, so they are public. */
@Public()
@Controller('media')
export class MediaController {
  constructor(@Inject(OBJECT_STORE) private readonly store: ObjectStore) {}

  @Get(':key')
  // A new upload gets a new name, so a stored photo never changes.
  @Header('Cache-Control', 'public, max-age=31536000, immutable')
  async photo(
    @Param('key', { schema: photoName }) key: string,
  ): Promise<StreamableFile> {
    const stored = await this.store.get(`products/${key}`);
    if (!stored) throw new NotFoundException('Photo not found.');
    return new StreamableFile(stored.body, {
      type: stored.contentType,
      length: stored.length,
    });
  }
}
