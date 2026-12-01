import {
  forgotPasswordRequestSchema,
  resetPasswordRequestSchema,
  verifyResetCodeRequestSchema,
  type ForgotPasswordRequest,
  type ResetPasswordRequest,
  type VerifyResetCodeRequest,
} from '@mst/contracts';
import { PasswordResetService } from '@mst/domain';
import {
  Body,
  Controller,
  Header,
  HttpCode,
  HttpStatus,
  Post,
} from '@nestjs/common';
import { RateLimit } from '../security/rate-limit.js';
import { Public } from './decorators.js';

const noStore = () => Header('Cache-Control', 'no-store');

@Public()
@Controller('auth/password')
export class PasswordController {
  constructor(private readonly resets: PasswordResetService) {}

  @Post('forgot')
  @HttpCode(HttpStatus.ACCEPTED)
  @RateLimit({ name: 'forgot-ip', limit: 10, windowSeconds: 3600 })
  @RateLimit({
    name: 'forgot-account',
    limit: 3,
    windowSeconds: 3600,
    by: 'identifier',
  })
  @noStore()
  forgot(
    @Body({ schema: forgotPasswordRequestSchema }) body: ForgotPasswordRequest,
  ) {
    return this.resets.request(body.identifier);
  }

  @Post('verify')
  @HttpCode(HttpStatus.OK)
  @RateLimit({ name: 'verify-ip', limit: 30, windowSeconds: 900 })
  @RateLimit({
    name: 'verify-account',
    limit: 10,
    windowSeconds: 900,
    by: 'identifier',
  })
  @noStore()
  verify(
    @Body({ schema: verifyResetCodeRequestSchema })
    body: VerifyResetCodeRequest,
  ) {
    return this.resets.verify(body);
  }

  @Post('reset')
  @HttpCode(HttpStatus.NO_CONTENT)
  @RateLimit({ name: 'reset-ip', limit: 20, windowSeconds: 3600 })
  async reset(
    @Body({ schema: resetPasswordRequestSchema }) body: ResetPasswordRequest,
  ): Promise<void> {
    await this.resets.reset(body);
  }
}
