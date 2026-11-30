import { Injectable, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PassportStrategy } from '@nestjs/passport';
import { UserRole } from '@prisma/client';
import { ExtractJwt, Strategy } from 'passport-jwt';
import { AuthenticatedActor } from '../../common/auth-types';
import { PrismaService } from '../prisma/prisma.service';
import { RedisService } from '../redis/redis.service';

interface AccessClaims { sub: string; hospitalId: string; role: UserRole; jti: string; ver: string; iat: number; exp: number }

@Injectable()
export class JwtStrategy extends PassportStrategy(Strategy) {
  constructor(config: ConfigService, private readonly prisma: PrismaService, private readonly redis: RedisService) {
    super({ jwtFromRequest: ExtractJwt.fromAuthHeaderAsBearerToken(), ignoreExpiration: false, secretOrKey: config.getOrThrow<string>('JWT_ACCESS_SECRET') });
  }

  async validate(payload: AccessClaims): Promise<AuthenticatedActor> {
    if (!payload?.sub || !payload.hospitalId || !payload.jti || !payload.ver || !Object.values(UserRole).includes(payload.role)) throw new UnauthorizedException();
    if (payload.role === UserRole.SYSTEM) throw new UnauthorizedException();
    const [blocked, version, user] = await Promise.all([
      this.redis.client.exists(`at:revoked:${payload.jti}`),
      this.redis.client.get(`user:token-version:${payload.sub}`),
      this.prisma.user.findFirst({
        where: { id: payload.sub, hospitalId: payload.hospitalId, isActive: true, deletedAt: null, emailVerifiedAt: { not: null } },
        select: { id: true, hospitalId: true, role: true, email: true, firstName: true, lastName: true, canApproveLabReports: true },
      }),
    ]);
    if (blocked || (version ?? '0') !== payload.ver || !user || user.role !== payload.role) throw new UnauthorizedException();
    return { userId: user.id, hospitalId: user.hospitalId, role: user.role, tokenId: payload.jti, tokenVersion: payload.ver, tokenExpiresAt: payload.exp, email: user.email, firstName: user.firstName, lastName: user.lastName, canApproveLabReports: user.canApproveLabReports };
  }
}
