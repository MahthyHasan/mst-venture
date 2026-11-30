import type { Principal } from '@mst/domain';
import {
  createParamDecorator,
  ExecutionContext,
  SetMetadata,
} from '@nestjs/common';
import type { Request } from 'express';

export const IS_PUBLIC = Symbol('IS_PUBLIC');

/** Allows a route without signing in. Every other route needs a token. */
export const Public = () => SetMetadata(IS_PUBLIC, true);

export type AuthenticatedRequest = Request & { principal?: Principal };

/** The signed-in caller. Only for routes that are not public. */
export const CurrentPrincipal = createParamDecorator(
  (_data: unknown, context: ExecutionContext): Principal => {
    const { principal } = context
      .switchToHttp()
      .getRequest<AuthenticatedRequest>();
    if (!principal) throw new Error('Used on a route without authentication.');
    return principal;
  },
);
