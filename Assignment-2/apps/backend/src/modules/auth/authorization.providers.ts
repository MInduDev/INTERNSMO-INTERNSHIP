import { PermissionsGuard, RolesGuard } from '../../common/authorization.guards';

export const AuthorizationGuardProviders = [RolesGuard, PermissionsGuard];
