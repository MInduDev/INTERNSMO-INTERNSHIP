import { Global, Module } from '@nestjs/common';
import { PrismaService } from './prisma.service';
import { TenantContextService } from '../../common/tenant-context.service';

@Global()
@Module({ providers: [TenantContextService, PrismaService], exports: [PrismaService, TenantContextService] })
export class PrismaModule {}
