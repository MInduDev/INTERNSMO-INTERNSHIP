import { Controller, Get, Query, UseGuards } from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { UserRole } from '@prisma/client';
import { AuthenticatedActor } from '../../common/auth-types';
import { RolesGuard } from '../../common/authorization.guards';
import { CurrentActor } from '../../common/current-actor.decorator';
import { Roles } from '../../common/roles.decorator';
import { HospitalAnalyticsQueryDto } from './analytics.dto';
import { AnalyticsService } from './analytics.service';

@ApiTags('analytics')
@ApiBearerAuth()
@UseGuards(AuthGuard('jwt'), RolesGuard)
@Controller({ path: 'analytics', version: '1' })
export class AnalyticsController {
  constructor(private readonly analytics: AnalyticsService) {}

  @Get('hospital/dashboard')
  @Roles(UserRole.HOSPITAL_ADMIN)
  @ApiOperation({ summary: 'Read hospital-local dashboard metrics for today and the previous six days' })
  hospitalDashboard(@CurrentActor() actor: AuthenticatedActor) {
    return this.analytics.hospitalDashboard(actor);
  }

  @Get('hospital')
  @Roles(UserRole.HOSPITAL_ADMIN, UserRole.ACCOUNTANT)
  @ApiOperation({ summary: 'Read hospital-scoped aggregate operational and collection metrics' })
  hospital(@CurrentActor() actor: AuthenticatedActor, @Query() query: HospitalAnalyticsQueryDto) {
    return this.analytics.hospital(actor, query);
  }

  @Get('revenue')
  @Roles(UserRole.HOSPITAL_ADMIN, UserRole.ACCOUNTANT)
  @ApiOperation({ summary: 'Read currency-separated invoice and collection reporting; revenue remains unavailable pending OD-PAY-04' })
  async revenue(@CurrentActor() actor: AuthenticatedActor, @Query() query: HospitalAnalyticsQueryDto) {
    const report = await this.analytics.hospital(actor, query);
    return {
      timezone: report.timezone,
      period: { from: report.period.from, to: report.period.to, startInclusive: report.period.startInclusive, endExclusive: report.period.endExclusive },
      invoiceCountByStatus: report.period.invoiceCountByStatus,
      invoiceValueByStatus: report.period.invoiceValueByStatus,
      outstandingBalanceByCurrency: report.period.outstandingBalanceByCurrency,
      grossSuccessfulCollectionsByCurrency: report.period.grossSuccessfulCollectionsByCurrency,
      revenue: { available: false, reason: 'OD-PAY-04' },
    };
  }
}
