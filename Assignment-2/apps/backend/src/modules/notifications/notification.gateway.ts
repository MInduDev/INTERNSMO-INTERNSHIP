import { OnGatewayConnection, OnGatewayDisconnect, OnGatewayInit, WebSocketGateway, WebSocketServer } from '@nestjs/websockets';
import { Injectable } from '@nestjs/common';
import { UserRole } from '@prisma/client';
import { JwtService } from '@nestjs/jwt';
import { ConfigService } from '@nestjs/config';
import { Server, Socket } from 'socket.io';
import { PrismaService } from '../prisma/prisma.service';
import { RedisService } from '../redis/redis.service';

interface NotificationSocketPayload {
  sub: string;
  hospitalId: string;
  role: UserRole;
  ver: string;
  jti: string;
}

@WebSocketGateway({ namespace: '/notifications', cors: { origin: false, credentials: true } })
@Injectable()
export class NotificationGateway implements OnGatewayInit, OnGatewayConnection, OnGatewayDisconnect {
  @WebSocketServer()
  server!: Server;
  constructor(
    private readonly jwt: JwtService,
    private readonly config: ConfigService,
    private readonly prisma: PrismaService,
    private readonly redis: RedisService,
  ) {}

  afterInit(server: Server): void {
    server.use((client, next) => {
      void this.authenticate(client).then(
        (actor) => {
          client.data.actor = actor;
          next();
        },
        () => next(new Error('Unauthorized')),
      );
    });
  }

  async handleConnection(client: Socket): Promise<void> {
    const actor = client.data.actor as NotificationSocketPayload | undefined;
    if (!actor) {
      client.disconnect(true);
      return;
    }
    await client.join(this.roomFor(actor.hospitalId, actor.sub));
  }

  private async authenticate(client: Socket): Promise<NotificationSocketPayload> {
      const header = client.handshake.headers.authorization;
      const bearerToken = Array.isArray(header) ? header[0]?.replace(/^Bearer\s+/i, '') : header?.replace(/^Bearer\s+/i, '');
      const authToken = typeof client.handshake.auth?.token === 'string' ? client.handshake.auth.token : undefined;
      const token = bearerToken ?? authToken;
      if (!token) throw new Error('Missing token');
      const payload = await this.jwt.verifyAsync<NotificationSocketPayload>(token, {
        secret: this.config.getOrThrow<string>('JWT_ACCESS_SECRET'),
      });
      if (!payload.sub || !payload.hospitalId || !payload.jti || !payload.ver || !Object.values(UserRole).includes(payload.role) || payload.role === UserRole.SYSTEM) throw new Error('Invalid token claims');
      const [revoked, tokenVersion, user] = await Promise.all([
        this.redis.client.exists(`at:revoked:${payload.jti}`),
        this.redis.client.get(`user:token-version:${payload.sub}`),
        this.prisma.user.findFirst({
          where: { id: payload.sub, hospitalId: payload.hospitalId, role: payload.role, isActive: true, deletedAt: null, emailVerifiedAt: { not: null } },
          select: { id: true },
        }),
      ]);
      if (revoked || (tokenVersion ?? '0') !== payload.ver || !user) throw new Error('Invalid session');
      return payload;
  }

  handleDisconnect(client: Socket): void {
    const actor = client.data.actor as NotificationSocketPayload | undefined;
    if (actor) void client.leave(this.roomFor(actor.hospitalId, actor.sub));
  }

  emitToUser(hospitalId: string, userId: string, event: unknown): void {
    if (!this.server) return;
    this.server.in(this.roomFor(hospitalId, userId)).emit('notification', event);
  }

  private roomFor(hospitalId: string, userId: string): string {
    return `tenant:${hospitalId}:user:${userId}`;
  }
}
