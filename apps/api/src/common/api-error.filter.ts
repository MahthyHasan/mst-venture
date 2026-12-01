import type { ApiErrorBody } from '@mst/contracts';
import { DomainError, type DomainErrorCode } from '@mst/domain';
import {
  ArgumentsHost,
  Catch,
  ExceptionFilter,
  HttpException,
  HttpStatus,
  Logger,
} from '@nestjs/common';
import type { Request, Response } from 'express';

const domainStatus: Record<DomainErrorCode, HttpStatus> = {
  UNAUTHENTICATED: HttpStatus.UNAUTHORIZED,
  FORBIDDEN: HttpStatus.FORBIDDEN,
  INVALID: HttpStatus.UNPROCESSABLE_ENTITY,
  UNAVAILABLE: HttpStatus.SERVICE_UNAVAILABLE,
  CONFLICT: HttpStatus.CONFLICT,
  NOT_FOUND: HttpStatus.NOT_FOUND,
  MFA_REQUIRED: HttpStatus.UNAUTHORIZED,
};

function codeFor(status: number): string {
  return HttpStatus[status] ?? 'ERROR';
}

/** Errors raised by Express middleware, such as a body that is too large. */
function clientStatusOf(error: unknown): number | undefined {
  if (typeof error !== 'object' || error === null) return undefined;
  const { status, statusCode } = error as Record<string, unknown>;
  const value = status ?? statusCode;
  return typeof value === 'number' && value >= 400 && value < 500
    ? value
    : undefined;
}

/** Gives every failed request the same response shape. */
@Catch()
export class ApiErrorFilter implements ExceptionFilter {
  private readonly logger = new Logger(ApiErrorFilter.name);

  catch(exception: unknown, host: ArgumentsHost): void {
    const http = host.switchToHttp();
    const request = http.getRequest<Request & { id?: unknown }>();
    const response = http.getResponse<Response>();
    const requestId = typeof request.id === 'string' ? request.id : undefined;

    const { status, ...error } = this.describe(exception);
    const body: ApiErrorBody = { error: { ...error, requestId } };
    response.status(status).json(body);
  }

  private describe(exception: unknown) {
    if (exception instanceof DomainError) {
      const status = domainStatus[exception.code];
      // The sign-in form tells this apart from a wrong password.
      const code =
        exception.code === 'MFA_REQUIRED' ? 'MFA_REQUIRED' : codeFor(status);
      return { status, code, message: exception.message };
    }

    if (exception instanceof HttpException) {
      const status = exception.getStatus();
      const payload = exception.getResponse();
      const message =
        typeof payload === 'string'
          ? payload
          : (payload as { message?: unknown }).message;

      // A list of messages comes from the validation pipe.
      if (Array.isArray(message)) {
        return {
          status,
          code: 'VALIDATION_FAILED',
          message: 'The request is not valid.',
          details: message.map(String),
        };
      }
      return {
        status,
        code: codeFor(status),
        message: typeof message === 'string' ? message : exception.message,
      };
    }

    const status = clientStatusOf(exception);
    if (status) {
      return {
        status,
        code: codeFor(status),
        message: 'The request could not be processed.',
      };
    }

    // Unexpected failures are logged in full and never described to the client.
    this.logger.error(
      exception instanceof Error ? exception.stack : String(exception),
    );
    return {
      status: HttpStatus.INTERNAL_SERVER_ERROR,
      code: codeFor(HttpStatus.INTERNAL_SERVER_ERROR),
      message: 'Something went wrong.',
    };
  }
}
