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
  MfaService,
  type Notifier,
  PasswordResetService,
  SessionService,
  SetupService,
  StaffService,
  VerificationService,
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
import { ConsoleNotifier, NOTIFIER, UnavailableNotifier } from './notifier.js';
import { PasswordController } from './password.controller.js';
import {
  InvitationController,
  MfaController,
  SetupController,
  TeamController,
  VerificationController,
} from './staff.controller.js';

const modelTokens = ['Organization', 'User', 'Session'].map((name) =>
  getModelToken(name),
);

@Module({})
export class AuthModule {
  static register(
    jwtSecret: string,
    options: {
      production: boolean;
      /** Encrypts two-step sign-in secrets. */
      mfaEncryptionKey: string;
      /** Group and country admins must use two-step sign-in. */
      requireAdminMfa: boolean;
    } = {
      production: false,
      mfaEncryptionKey: 'dev-only-mfa-key-not-for-production-0000',
      requireAdminMfa: false,
    },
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
      controllers: [
        AuthController,
        PasswordController,
        MfaController,
        VerificationController,
        InvitationController,
        TeamController,
        SetupController,
      ],
      providers: [
        {
          provide: SessionService,
          inject: modelTokens,
          useFactory: (_organization, User, Session) =>
            new SessionService(
              { User, Session },
              new AccessTokens(jwtSecret),
              () => new Date(),
              { requireAdminMfa: options.requireAdminMfa },
            ),
        },
        {
          provide: NOTIFIER,
          // Nothing is sent in production until an email or SMS provider exists.
          useFactory: () =>
            options.production
              ? new UnavailableNotifier()
              : new ConsoleNotifier(),
        },
        {
          provide: MfaService,
          inject: [getConnectionToken(), AuditService],
          useFactory: (connection: Connection, audit: AuditService) =>
            new MfaService(
              getModels(connection),
              {
                encryptionKey: options.mfaEncryptionKey,
                requiredForAdmins: options.requireAdminMfa,
              },
              audit,
            ),
        },
        {
          provide: AuthService,
          inject: [...modelTokens, SessionService, AuditService, MfaService],
          useFactory: (Organization, User, _session, sessions, audit, mfa) =>
            new AuthService({ Organization, User }, sessions, audit, mfa, {
              requireAdminMfa: options.requireAdminMfa,
            }),
        },
        {
          provide: VerificationService,
          inject: [getConnectionToken(), NOTIFIER, AuditService],
          useFactory: (
            connection: Connection,
            notifier: Notifier,
            audit: AuditService,
          ) =>
            new VerificationService(
              getModels(connection),
              notifier,
              { exposeDevCodes: !options.production },
              audit,
            ),
        },
        {
          provide: StaffService,
          inject: [
            getConnectionToken(),
            SessionService,
            NOTIFIER,
            AuditService,
          ],
          useFactory: (
            connection: Connection,
            sessions: SessionService,
            notifier: Notifier,
            audit: AuditService,
          ) =>
            new StaffService(
              connection,
              getModels(connection),
              sessions,
              notifier,
              { exposeDevTokens: !options.production },
              audit,
            ),
        },
        {
          provide: SetupService,
          inject: [getConnectionToken(), AuditService],
          useFactory: (connection: Connection, audit: AuditService) =>
            new SetupService(connection, getModels(connection), audit),
        },
        {
          // Nothing is sent in production until an email or SMS provider exists.
          provide: PasswordResetService,
          inject: [
            getConnectionToken(),
            SessionService,
            AuditService,
            NOTIFIER,
          ],
          useFactory: (
            connection: Connection,
            sessions: SessionService,
            audit: AuditService,
            notifier: Notifier,
          ) =>
            new PasswordResetService(
              getModels(connection),
              sessions,
              notifier,
              { exposeDevCodes: !options.production },
              audit,
            ),
        },
        { provide: APP_GUARD, useClass: AuthenticationGuard },
      ],
    };
  }
}
