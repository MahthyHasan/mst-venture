import {
  loginRequestSchema,
  refreshRequestSchema,
  registerRequestSchema,
  type AuthResult,
  type LoginRequest,
  type RefreshRequest,
  type RegisterRequest,
  type SessionList,
  type TokenPair,
  type User,
} from '@mst/contracts';
import { AuthService, SessionService, type Principal } from '@mst/domain';
import {
  Body,
  Controller,
  Delete,
  Get,
  Header,
  Headers,
  HttpCode,
  HttpStatus,
  Param,
  Post,
} from '@nestjs/common';
import { z } from 'zod';
import { CurrentPrincipal, Public } from './decorators.js';

const sessionIdSchema = z.string().regex(/^[0-9a-f]{24}$/, 'Not a session ID');

// Responses carry tokens or personal data, so nothing may store them.
const noStore = () => Header('Cache-Control', 'no-store');

@Controller('auth')
export class AuthController {
  constructor(
    private readonly auth: AuthService,
    private readonly sessions: SessionService,
  ) {}

  @Public()
  @Post('register')
  @noStore()
  register(
    @Body({ schema: registerRequestSchema }) body: RegisterRequest,
    @Headers('user-agent') userAgent?: string,
  ): Promise<AuthResult> {
    return this.auth.register(body, userAgent);
  }

  @Public()
  @Post('login')
  @HttpCode(HttpStatus.OK)
  @noStore()
  login(
    @Body({ schema: loginRequestSchema }) body: LoginRequest,
    @Headers('user-agent') userAgent?: string,
  ): Promise<AuthResult> {
    return this.auth.login(body, userAgent);
  }

  @Public()
  @Post('refresh')
  @HttpCode(HttpStatus.OK)
  @noStore()
  refresh(
    @Body({ schema: refreshRequestSchema }) body: RefreshRequest,
  ): Promise<TokenPair> {
    return this.sessions.refresh(body.refreshToken);
  }

  @Post('logout')
  @HttpCode(HttpStatus.NO_CONTENT)
  async logout(@CurrentPrincipal() principal: Principal): Promise<void> {
    await this.sessions.revokeOwn(principal, principal.sessionId);
  }

  @Post('logout-all')
  @HttpCode(HttpStatus.NO_CONTENT)
  async logoutAll(@CurrentPrincipal() principal: Principal): Promise<void> {
    await this.sessions.revokeAll(principal.userId, 'logout');
  }

  @Get('me')
  @noStore()
  me(@CurrentPrincipal() principal: Principal): Promise<User> {
    return this.auth.profile(principal.userId);
  }

  @Get('sessions')
  @noStore()
  list(@CurrentPrincipal() principal: Principal): Promise<SessionList> {
    return this.sessions.list(principal);
  }

  @Delete('sessions/:id')
  @HttpCode(HttpStatus.NO_CONTENT)
  async revoke(
    @CurrentPrincipal() principal: Principal,
    @Param('id', { schema: sessionIdSchema }) id: string,
  ): Promise<void> {
    await this.sessions.revokeOwn(principal, id);
  }
}
