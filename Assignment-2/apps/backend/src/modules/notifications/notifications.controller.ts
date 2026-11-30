import { Body, Controller, Get, Param, ParseUUIDPipe, Patch, Put, Query, UseGuards } from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';
import { ApiBearerAuth, ApiOperation, ApiParam, ApiTags } from '@nestjs/swagger';
import { NotificationChannel } from '@prisma/client';
import { CurrentActor } from '../../common/current-actor.decorator';
import { AuthenticatedActor } from '../../common/auth-types';
import { NotificationListQueryDto, UpdateNotificationPreferenceDto } from './notification.dto';
import { NotificationsService } from './notifications.service';

@ApiTags('notifications')
@ApiBearerAuth()
@UseGuards(AuthGuard('jwt'))
@Controller({ path: 'notifications', version: '1' })
export class NotificationsController {
  constructor(private readonly notifications: NotificationsService) {}

  @Get('me')
  @ApiOperation({ summary: 'List notifications for the authenticated user with pagination' })
  list(@CurrentActor() actor: AuthenticatedActor, @Query() query: NotificationListQueryDto) {
    return this.notifications.list(actor, query.page, query.pageSize);
  }

  @Get('me/unread-count')
  @ApiOperation({ summary: 'Count unread notifications for the authenticated user' })
  unreadCount(@CurrentActor() actor: AuthenticatedActor) { return this.notifications.unreadCount(actor); }

  @Patch(':id/read')
  @ApiOperation({ summary: 'Mark one of the authenticated user’s notifications as read' })
  markRead(@CurrentActor() actor: AuthenticatedActor, @Param('id', ParseUUIDPipe) id: string) { return this.notifications.markRead(actor, id); }

  @Get('preferences')
  @ApiOperation({ summary: 'List notification channel preferences for the authenticated user' })
  preferences(@CurrentActor() actor: AuthenticatedActor) { return this.notifications.preferences(actor); }

  @Put('preferences/:channel')
  @ApiOperation({ summary: 'Update one notification channel preference for the authenticated user' })
  @ApiParam({ name: 'channel', enum: NotificationChannel })
  updatePreference(
    @CurrentActor() actor: AuthenticatedActor,
    @Param('channel') channel: string,
    @Body() dto: UpdateNotificationPreferenceDto,
  ) {
    return this.notifications.updatePreference(actor, channel.toUpperCase() as NotificationChannel, dto.enabled);
  }
}
