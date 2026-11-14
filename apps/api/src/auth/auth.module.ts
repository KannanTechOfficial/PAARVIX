/*
 * Paarvix — See your data clearly.
 * Copyright (C) 2026 Kannan / KannanTech (kannantech.com)
 * Licensed under the GNU Affero General Public License v3.0. See LICENSE.
 * Commercial licenses: support@kannantech.com
 */

import { Module } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';
import { PassportModule } from '@nestjs/passport';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { AuthController } from './auth.controller';
import { AuthService } from './auth.service';
import { requireSecret } from './require-secret';
import { JwtStrategy } from './jwt.strategy';
import { GoogleService } from './google.service';
import { LoginThrottleService } from './login-throttle.service';
import { TwoFactorService } from './two-factor.service';

@Module({
  imports: [
    PassportModule.register({ defaultStrategy: 'jwt' }),
    JwtModule.registerAsync({
      imports: [ConfigModule],
      inject: [ConfigService],
      useFactory: (config: ConfigService) => ({
        secret: requireSecret(config, 'JWT_SECRET'),
        signOptions: {
          expiresIn: (config.get<string>('JWT_EXPIRY', '15m') as any),
        },
      }),
    }),
  ],
  controllers: [AuthController],
  providers: [AuthService, JwtStrategy, GoogleService, LoginThrottleService, TwoFactorService],
  exports: [AuthService, TwoFactorService],
})
export class AuthModule {}
