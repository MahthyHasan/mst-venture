import {
  getModels,
  organizationSchema,
  sessionSchema,
  userSchema,
} from '@mst/db';
import {
  AccessTokens,
  AuditService,
  AuthService,
  PasswordResetService,
  SessionService,
} from '@mst/domain';
import { DynamicModule, Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import {
  getConnectionToken,
  getModelToken,
  MongooseModule,
} from '@nestjs/mongoose';
import type { Connection } from 'mongoose';
import { AuthController } from './auth.controller.js';
import { AuthenticationGuard } from './authentication.guard.js';
import { ConsoleNotifier, UnavailableNotifier } from './notifier.js';
import { PasswordController } from './password.controller.js';

const modelTokens = ['Organization', 'User', 'Session'].map((name) =>
  getModelToken(name),
);

@Module({})
export class AuthModule {
  static register(
    jwtSecret: string,
    options: { production: boolean } = { production: false },
  ): DynamicModule {
    return {
      module: AuthModule,
      imports: [
        MongooseModule.forFeature([
          {
            name: 'Organization',
            schema: organizationSchema,
            collection: 'organizations',
          },
          { name: 'User', schema: userSchema, collection: 'users' },
          { name: 'Session', schema: sessionSchema, collection: 'sessions' },
        ]),
      ],
      controllers: [AuthController, PasswordController],
      providers: [
        {
          provide: SessionService,
          inject: modelTokens,
          useFactory: (_organization, User, Session) =>
            new SessionService({ User, Session }, new AccessTokens(jwtSecret)),
        },
        {
          provide: AuthService,
          inject: [...modelTokens, SessionService, AuditService],
          useFactory: (Organization, User, _session, sessions, audit) =>
            new AuthService({ Organization, User }, sessions, audit),
        },
        {
          // Nothing is sent in production until an email or SMS provider exists.
          provide: PasswordResetService,
          inject: [getConnectionToken(), SessionService, AuditService],
          useFactory: (
            connection: Connection,
            sessions: SessionService,
            audit: AuditService,
          ) =>
            new PasswordResetService(
              getModels(connection),
              sessions,
              options.production
                ? new UnavailableNotifier()
                : new ConsoleNotifier(),
              { exposeDevCodes: !options.production },
              audit,
            ),
        },
        { provide: APP_GUARD, useClass: AuthenticationGuard },
      ],
    };
  }
}
