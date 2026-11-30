import { Body, Controller, Get, HttpCode, HttpStatus, Param, ParseUUIDPipe, Patch, Post, Query, Req, Res, UseGuards } from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';
import { ApiBearerAuth, ApiCookieAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Request, Response } from 'express';
import { CurrentActor } from '../../common/current-actor.decorator';
import { AuthenticatedActor } from '../../common/auth-types';
import { AuthService } from './auth.service';
import { UserRole } from '@prisma/client';
import { Roles } from '../../common/roles.decorator';
import { RolesGuard } from '../../common/authorization.guards';
import { AcceptInvitationDto, ChangePasswordDto, ForgotPasswordDto, GoogleAuthDto, LoginDto, PhoneOtpRequestDto, ReceptionistRegisterPatientDto, RegisterDto, ResendVerificationEmailDto, ResetPasswordDto, UpdateOwnProfileDto, VerifyEmailDto, VerifyPhoneDto } from './auth.dto';

@ApiTags('authentication')
@Controller({ path: 'auth', version: '1' })
export class AuthController {
  constructor(private readonly auth: AuthService) {}

  @Get('registration-hospitals')
  @ApiOperation({ summary: 'List active customer hospitals available for patient self-registration' })
  registrationHospitals(@Query('search') search?: string) { return this.auth.listRegistrationHospitals(search); }

  @Post('register')
  @ApiOperation({ summary: 'Register a patient account and send email verification' })
  register(@Req() request: Request, @Body() dto: RegisterDto) { return this.auth.register(dto, request.ip ?? '', String(request.id)); }

  @Post('google')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Sign in or register a patient with Google OAuth (strictly PATIENT role)' })
  googleAuth(@Req() request: Request, @Body() dto: GoogleAuthDto, @Res({ passthrough: true }) response: Response) {
    return this.auth.googleAuth(dto, response, request.ip ?? '', String(request.id));
  }

  @Post('receptionist/patients')
  @UseGuards(AuthGuard('jwt'), RolesGuard)
  @ApiBearerAuth()
  @Roles(UserRole.RECEPTIONIST)
  @ApiOperation({ summary: 'Receptionist registers a same-hospital patient and sends a password-setup link' })
  receptionistRegister(@CurrentActor() actor: AuthenticatedActor, @Req() request: Request, @Body() dto: ReceptionistRegisterPatientDto) {
    return this.auth.registerPatientByReceptionist(actor, dto, request.ip ?? '', String(request.id));
  }

  @Post('verify-email')
  @HttpCode(HttpStatus.OK)
  verifyEmail(@Req() request: Request, @Body() dto: VerifyEmailDto) { return this.auth.verifyEmail(dto, request.ip ?? '', String(request.id)); }

  @Post('resend-verification')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Resend verification OTP email' })
  resendVerification(@Body() dto: ResendVerificationEmailDto) { return this.auth.resendVerificationEmail(dto); }

  @Post('change-password')
  @HttpCode(HttpStatus.OK)
  @UseGuards(AuthGuard('jwt'))
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Change password for authenticated user' })
  changePassword(@CurrentActor() actor: AuthenticatedActor, @Req() request: Request, @Body() dto: ChangePasswordDto) {
    return this.auth.changePassword(actor, dto, request.ip ?? '', String(request.id));
  }

  @Post('accept-invitation')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Accept a one-time hospital staff invitation and set the account password' })
  acceptInvitation(@Req() request: Request, @Body() dto: AcceptInvitationDto) { return this.auth.acceptInvitation(dto, request.ip ?? '', String(request.id)); }

  @Post('login')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Sign in and issue an access token and HTTP-only refresh cookie' })
  login(@Body() dto: LoginDto, @Res({ passthrough: true }) response: Response) { return this.auth.login(dto, response); }

  @Post('refresh')
  @ApiOperation({ summary: 'Rotate the HTTP-only refresh cookie and issue a new access token' })
  @HttpCode(HttpStatus.OK)
  @ApiCookieAuth('medcore_refresh')
  refresh(@Req() request: Request, @Res({ passthrough: true }) response: Response) {
    return this.auth.refresh(request.cookies?.medcore_refresh, request.get('x-csrf-token'), request.cookies?.medcore_csrf, response);
  }

  @Post('forgot-password')
  @HttpCode(HttpStatus.OK)
  forgotPassword(@Body() dto: ForgotPasswordDto) { return this.auth.forgotPassword(dto); }

  @Post('reset-password')
  @HttpCode(HttpStatus.OK)
  resetPassword(@Req() request: Request, @Body() dto: ResetPasswordDto) { return this.auth.resetPassword(dto, request.ip ?? '', String(request.id)); }

  @Post('phone-otp')
  @HttpCode(HttpStatus.ACCEPTED)
  @UseGuards(AuthGuard('jwt'))
  @ApiBearerAuth()
  requestPhoneOtp(@CurrentActor() actor: AuthenticatedActor, @Body() dto: PhoneOtpRequestDto) { return this.auth.requestPhoneOtp(actor, dto); }

  @Post('verify-phone')
  @HttpCode(HttpStatus.OK)
  @UseGuards(AuthGuard('jwt'))
  @ApiBearerAuth()
  verifyPhone(@CurrentActor() actor: AuthenticatedActor, @Body() dto: VerifyPhoneDto) { return this.auth.verifyPhone(actor, dto.otp); }

  @Post('logout')
  @HttpCode(HttpStatus.OK)
  @UseGuards(AuthGuard('jwt'))
  @ApiBearerAuth()
  @ApiCookieAuth('medcore_refresh')
  logout(@CurrentActor() actor: AuthenticatedActor, @Req() request: Request, @Res({ passthrough: true }) response: Response) {
    return this.auth.logout(actor, actor.tokenExpiresAt, request.cookies?.medcore_refresh, response);
  }

  @Get('me')
  @UseGuards(AuthGuard('jwt'))
  @ApiBearerAuth()
  me(@CurrentActor() actor: AuthenticatedActor) { return this.auth.profile(actor); }

  @Patch('me')
  @UseGuards(AuthGuard('jwt'))
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Update editable fields on the authenticated user profile; email remains unchanged' })
  updateMe(@CurrentActor() actor: AuthenticatedActor, @Body() dto: UpdateOwnProfileDto, @Req() request: Request) {
    return this.auth.updateOwnProfile(actor, dto, request.ip ?? '', String(request.id));
  }
}

@ApiTags('users')
@ApiBearerAuth()
@UseGuards(AuthGuard('jwt'), RolesGuard)
@Controller({ path: 'users', version: '1' })
export class UsersController {
  constructor(private readonly auth: AuthService) {}

  @Get(':id')
  @ApiOperation({ summary: 'Read the authenticated user profile or a staff profile in the same hospital as Hospital Admin' })
  getById(@CurrentActor() actor: AuthenticatedActor, @Param('id', ParseUUIDPipe) id: string) {
    return this.auth.getUserById(actor, id);
  }
}
