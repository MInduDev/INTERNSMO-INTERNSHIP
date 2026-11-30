import { createParamDecorator, ExecutionContext, UnauthorizedException } from '@nestjs/common';
import { AuthenticatedActor } from './auth-types';

export const CurrentActor = createParamDecorator((_data: unknown, context: ExecutionContext): AuthenticatedActor => {
  const request = context.switchToHttp().getRequest<{ user?: AuthenticatedActor }>();
  if (!request.user) throw new UnauthorizedException();
  return request.user;
});
