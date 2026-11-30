import { IsEmail, IsNotEmpty, IsOptional, IsString, Length, Matches, MaxLength, MinLength } from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

const PASSWORD_COMPLEXITY_REGEX = /^(?=.*[a-z])(?=.*[A-Z])(?=.*\d)(?=.*[@$!%*?&#^()_+\-=\[\]{};':"\\|,.<>\/?]).{12,72}$/;
const PASSWORD_COMPLEXITY_MESSAGE = 'Password must be 12-72 characters long and contain at least one uppercase letter, one lowercase letter, one number, and one special character';

export class RegisterDto {
  @IsString() @Length(1, 100) firstName!: string;
  @IsString() @Length(1, 100) lastName!: string;
  @IsEmail() @MaxLength(320) email!: string;
  @IsString()
  @MinLength(12)
  @MaxLength(72)
  @Matches(PASSWORD_COMPLEXITY_REGEX, { message: PASSWORD_COMPLEXITY_MESSAGE })
  password!: string;
  @IsString() @Matches(/^[a-z0-9]+(?:-[a-z0-9]+)*$/) hospitalSlug!: string;
  @IsOptional() @IsString() @Matches(/^\+[1-9]\d{7,14}$/) phone?: string;
}

export class LoginDto {
  @ApiProperty({ example: 'central-hospital', description: 'Hospital tenant slug' })
  @IsString() @Matches(/^[a-z0-9]+(?:-[a-z0-9]+)*$/) hospitalSlug!: string;
  @ApiProperty({ format: 'email' })
  @IsEmail() @MaxLength(320) email!: string;
  @ApiProperty({ writeOnly: true, maxLength: 72 })
  @IsString() @IsNotEmpty() @MaxLength(72) password!: string;
}

export class UpdateOwnProfileDto {
  @ApiPropertyOptional({ minLength: 1, maxLength: 100 })
  @IsOptional() @IsString() @Length(1, 100) firstName?: string;

  @ApiPropertyOptional({ minLength: 1, maxLength: 100 })
  @IsOptional() @IsString() @Length(1, 100) lastName?: string;

  @ApiPropertyOptional({ nullable: true, example: '+919876543210', description: 'E.164 phone number; null clears the number and its verification status' })
  @IsOptional() @IsString() @MaxLength(32) @Matches(/^\+[1-9]\d{7,14}$/) phone?: string | null;
}

export class GoogleAuthDto {
  @IsString() @Matches(/^[a-z0-9]+(?:-[a-z0-9]+)*$/) hospitalSlug!: string;
  @IsString() @IsNotEmpty() @MaxLength(8192) idToken!: string;
}

export class VerifyEmailDto {
  @IsString() @Matches(/^[a-z0-9]+(?:-[a-z0-9]+)*$/) hospitalSlug!: string;
  @IsEmail() email!: string;
  @IsString() @Matches(/^\d{6}$/) otp!: string;
}

export class ResendVerificationEmailDto {
  @IsString() @Matches(/^[a-z0-9]+(?:-[a-z0-9]+)*$/) hospitalSlug!: string;
  @IsEmail() email!: string;
}

export class ChangePasswordDto {
  @IsString() @IsNotEmpty() @MaxLength(72) currentPassword!: string;
  @IsString()
  @MinLength(12)
  @MaxLength(72)
  @Matches(PASSWORD_COMPLEXITY_REGEX, { message: PASSWORD_COMPLEXITY_MESSAGE })
  newPassword!: string;
}

export class ForgotPasswordDto {
  @IsString() @Matches(/^[a-z0-9]+(?:-[a-z0-9]+)*$/) hospitalSlug!: string;
  @IsEmail() email!: string;
}

export class ResetPasswordDto {
  @IsString() @MinLength(32) @MaxLength(128) token!: string;
  @IsString()
  @MinLength(12)
  @MaxLength(72)
  @Matches(PASSWORD_COMPLEXITY_REGEX, { message: PASSWORD_COMPLEXITY_MESSAGE })
  newPassword!: string;
}

export class PhoneOtpRequestDto {
  @IsString() @Matches(/^\+[1-9]\d{7,14}$/) phone!: string;
}

export class VerifyPhoneDto {
  @IsString() @Matches(/^\d{6}$/) otp!: string;
}

export class AcceptInvitationDto {
  @IsString() @Matches(/^[A-Za-z0-9_-]{43}$/) token!: string;
  @IsString()
  @MinLength(12)
  @MaxLength(72)
  @Matches(PASSWORD_COMPLEXITY_REGEX, { message: PASSWORD_COMPLEXITY_MESSAGE })
  password!: string;
}

export class ReceptionistRegisterPatientDto {
  @IsString() @Length(1, 100) firstName!: string;
  @IsString() @Length(1, 100) lastName!: string;
  @IsEmail() @MaxLength(320) email!: string;
  @IsOptional() @IsString() @Matches(/^\+[1-9]\d{7,14}$/) phone?: string;
}
