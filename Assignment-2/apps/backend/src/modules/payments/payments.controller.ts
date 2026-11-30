import { BadRequestException, Body, Controller, Get, Headers, Param, ParseUUIDPipe, Post, Query, Req, UseGuards } from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';
import { ApiBearerAuth, ApiHeader, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Request } from 'express';
import { UserRole } from '@prisma/client';
import { AuthenticatedActor } from '../../common/auth-types';
import { CurrentActor } from '../../common/current-actor.decorator';
import { Roles } from '../../common/roles.decorator';
import { RolesGuard } from '../../common/authorization.guards';
import { CashPaymentDto, InitiatePaymentDto, PaymentHistoryQueryDto, VerifyRazorpayPaymentDto } from './payments.dto';
import { PaymentsService } from './payments.service';

@ApiTags('payments')
@ApiBearerAuth()
@UseGuards(AuthGuard('jwt'), RolesGuard)
@Controller({ path: 'payments', version: '1' })
export class PaymentsController {
  constructor(private readonly payments: PaymentsService) {}

  @Post('razorpay/initiate')
  @Roles(UserRole.PATIENT, UserRole.RECEPTIONIST, UserRole.ACCOUNTANT)
  @ApiOperation({ summary: 'Initiate or resume a full Razorpay payment attempt for an authorized finalized invoice' })
  initiate(@CurrentActor() actor: AuthenticatedActor, @Body() dto: InitiatePaymentDto, @Req() req: Request) {
    return this.payments.initiateRazorpay(actor, dto, req.ip ?? '', String(req.id));
  }

  @Post('razorpay/verify')
  @Roles(UserRole.PATIENT, UserRole.RECEPTIONIST, UserRole.ACCOUNTANT)
  @ApiOperation({ summary: 'Verify Razorpay checkout signature server-side and mark the invoice paid on success' })
  verify(@CurrentActor() actor: AuthenticatedActor, @Body() dto: VerifyRazorpayPaymentDto, @Req() req: Request) {
    return this.payments.verifyRazorpay(actor, dto, req.ip ?? '', String(req.id));
  }

  @Post('cash')
  @Roles(UserRole.ACCOUNTANT)
  @ApiOperation({ summary: 'Record one full counter-cash payment and mark its finalized invoice paid' })
  cash(@CurrentActor() actor: AuthenticatedActor, @Body() dto: CashPaymentDto, @Req() req: Request) {
    return this.payments.cash(actor, dto, req.ip ?? '', String(req.id));
  }

  @Get('history')
  @Roles(UserRole.PATIENT, UserRole.RECEPTIONIST, UserRole.ACCOUNTANT, UserRole.HOSPITAL_ADMIN, UserRole.SUPER_ADMIN)
  @ApiOperation({ summary: 'List payment attempts visible to the authenticated patient or hospital staff with pagination' })
  history(@CurrentActor() actor: AuthenticatedActor, @Query() query: PaymentHistoryQueryDto, @Req() req: Request) {
    return this.payments.history(actor, query, req.ip ?? '', String(req.id));
  }

  @Get('razorpay/config')
  @Roles(UserRole.PATIENT, UserRole.RECEPTIONIST, UserRole.ACCOUNTANT, UserRole.HOSPITAL_ADMIN)
  @ApiOperation({ summary: 'Read public Razorpay checkout configuration status; secret credentials are never returned' })
  razorpayConfig(@CurrentActor() actor: AuthenticatedActor) {
    return this.payments.razorpayConfig(actor);
  }

  @Post('attempts/:attemptId/cancel')
  @Roles(UserRole.PATIENT, UserRole.RECEPTIONIST, UserRole.ACCOUNTANT)
  @ApiOperation({ summary: 'Cancel an initiated payment attempt that belongs to the caller’s patient or hospital scope' })
  cancel(@CurrentActor() actor: AuthenticatedActor, @Param('attemptId', ParseUUIDPipe) attemptId: string, @Req() req: Request) {
    return this.payments.cancel(actor, attemptId, req.ip ?? '', String(req.id));
  }
}

@ApiTags('payment webhooks')
@Controller({ path: 'payments/webhooks', version: '1' })
export class PaymentWebhookController {
  constructor(private readonly payments: PaymentsService) {}

  @Post('razorpay')
  @ApiOperation({ summary: 'Process a Razorpay webhook after raw-body HMAC signature verification and event deduplication' })
  @ApiHeader({ name: 'x-razorpay-signature', required: true, description: 'HMAC-SHA256 signature over the raw request body' })
  @ApiHeader({ name: 'x-razorpay-event-id', required: false, description: 'Provider event identifier used for idempotent processing' })
  razorpay(
    @Req() req: Request,
    @Headers('x-razorpay-signature') signature: string,
    @Headers('x-razorpay-event-id') eventId?: string,
  ) {
    const rawBody = (req as Request & { rawBody?: Buffer }).rawBody;
    if (!rawBody) throw new BadRequestException({ code: 'RAW_WEBHOOK_BODY_UNAVAILABLE', message: 'Raw webhook body is required for signature verification' });
    return this.payments.webhook(rawBody, signature ?? '', req.ip ?? '', String(req.id), eventId);
  }
}
