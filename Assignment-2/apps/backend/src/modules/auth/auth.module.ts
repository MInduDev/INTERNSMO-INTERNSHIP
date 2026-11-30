import { Module } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';
import { PassportModule } from '@nestjs/passport';
import { JobsModule } from '../jobs/jobs.module';
import { AuthorizationGuardProviders } from './authorization.providers';
import { AuthController, UsersController } from './auth.controller';
import { AuthService } from './auth.service';
import { EmailProcessor } from './email.processor';
import { JwtStrategy } from './jwt.strategy';
import { TenantAccessService } from '../../common/tenant-access.service';
import { EmailModule } from '../email/email.module';

@Module({
  imports: [PassportModule.register({ defaultStrategy: 'jwt' }), JwtModule.register({}), JobsModule, EmailModule],
  controllers: [AuthController, UsersController],
  providers: [AuthService, JwtStrategy, EmailProcessor, TenantAccessService, ...AuthorizationGuardProviders],
  exports: [JwtModule, AuthService, JwtStrategy, TenantAccessService, ...AuthorizationGuardProviders],
})
export class AuthModule {}
