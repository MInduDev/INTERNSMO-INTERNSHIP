import { NotFoundException } from '@nestjs/common';
import { NotificationsService } from '../src/modules/notifications/notifications.service';

describe('NotificationsService', () => {
  const actor = {
    userId: '11111111-1111-1111-1111-111111111111',
    hospitalId: '22222222-2222-2222-2222-222222222222',
    role: 'PATIENT',
  };

  it('rejects cross-user notification reads', async () => {
    const prisma = {
      notification: { findFirst: jest.fn().mockResolvedValue(null) },
    };
    const service = new NotificationsService(prisma as never);

    await expect(service.markRead(actor as never, '33333333-3333-3333-3333-333333333333'))
      .rejects.toBeInstanceOf(NotFoundException);
  });

  it('returns only the actor unread count', async () => {
    const prisma = { notification: { count: jest.fn().mockResolvedValue(3) } };
    const service = new NotificationsService(prisma as never);

    await expect(service.unreadCount(actor as never)).resolves.toEqual({ unreadCount: 3 });
    expect(prisma.notification.count).toHaveBeenCalledWith({
      where: {
        hospitalId: actor.hospitalId,
        recipientUserId: actor.userId,
        readAt: null,
      },
    });
  });

  it('does not create a duplicate logical notification', async () => {
    const tx = {
      notification: { findFirst: jest.fn().mockResolvedValue({ id: 'existing' }) },
    };
    const service = new NotificationsService({} as never);

    await service.createEvent(tx as never, {
      hospitalId: actor.hospitalId,
      recipientUserId: actor.userId,
      eventType: 'APPOINTMENT_CONFIRMED' as never,
      idempotencyKey: 'appointment:confirmed',
    });

    expect(tx.notification.findFirst).toHaveBeenCalled();
  });
});
