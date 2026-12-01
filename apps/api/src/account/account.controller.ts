import {
  addressInputSchema,
  contactRequestSchema,
  type AddressInput,
  type AddressList,
  type ContactMessageList,
  type ContactRequest,
  type SavedAddress,
} from '@mst/contracts';
import { AddressService, ContactService, type Principal } from '@mst/domain';
import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
} from '@nestjs/common';
import { z } from 'zod';
import { CurrentPrincipal, Public } from '../auth/decorators.js';
import { RateLimit } from '../security/rate-limit.js';

const id = z.string().regex(/^[0-9a-f]{24}$/, 'Not a valid ID');

/** A customer's own saved addresses. */
@Controller('addresses')
export class AddressesController {
  constructor(private readonly addresses: AddressService) {}

  @Get()
  list(@CurrentPrincipal() principal: Principal): Promise<AddressList> {
    return this.addresses.list(principal);
  }

  @Post()
  create(
    @CurrentPrincipal() principal: Principal,
    @Body({ schema: addressInputSchema }) body: AddressInput,
  ): Promise<SavedAddress> {
    return this.addresses.create(principal, body);
  }

  @Post(':id')
  @HttpCode(HttpStatus.OK)
  update(
    @CurrentPrincipal() principal: Principal,
    @Param('id', { schema: id }) addressId: string,
    @Body({ schema: addressInputSchema }) body: AddressInput,
  ): Promise<SavedAddress> {
    return this.addresses.update(principal, addressId, body);
  }

  @Delete(':id')
  @HttpCode(HttpStatus.NO_CONTENT)
  async remove(
    @CurrentPrincipal() principal: Principal,
    @Param('id', { schema: id }) addressId: string,
  ): Promise<void> {
    await this.addresses.remove(principal, addressId);
  }
}

/** The contact form is open to visitors, so it is tightly limited. */
@Public()
@Controller('contact')
export class ContactController {
  constructor(private readonly contact: ContactService) {}

  @Post()
  @RateLimit({ name: 'contact-ip', limit: 5, windowSeconds: 3600 })
  async send(
    @Body({ schema: contactRequestSchema }) body: ContactRequest,
  ): Promise<{ received: true }> {
    await this.contact.create(body);
    return { received: true };
  }
}

@Controller('staff/messages')
export class MessagesController {
  constructor(private readonly contact: ContactService) {}

  @Get()
  list(@CurrentPrincipal() principal: Principal): Promise<ContactMessageList> {
    return this.contact.list(principal);
  }
}
