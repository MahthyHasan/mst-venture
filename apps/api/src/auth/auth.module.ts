import { organizationSchema, sessionSchema, userSchema } from '@mst/db';
import { AccessTokens, AuthService, SessionService } from '@mst/domain';
import { DynamicModule, Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { getModelToken, MongooseModule } from '@nestjs/mongoose';
import { AuthController } from './auth.controller.js';
import { AuthenticationGuard } from './authentication.guard.js';

const modelTokens = ['Organization', 'User', 'Session'].map((name) =>
  getModelToken(name),
);

@Module({})
export class AuthModule {
  static register(jwtSecret: string): DynamicModule {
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
      controllers: [AuthController],
      providers: [
        {
          provide: SessionService,
          inject: modelTokens,
          useFactory: (_organization, User, Session) =>
            new SessionService({ User, Session }, new AccessTokens(jwtSecret)),
        },
        {
          provide: AuthService,
          inject: [...modelTokens, SessionService],
          useFactory: (Organization, User, _session, sessions) =>
            new AuthService({ Organization, User }, sessions),
        },
        { provide: APP_GUARD, useClass: AuthenticationGuard },
      ],
    };
  }
}
