import { AvailabilityExceptionKind, NotificationEventType } from '@prisma/client';
import { buildSlotsForDate, reminderDeadlines, resolveLocal, Schedule } from '../src/modules/appointments/appointments.scheduling';

function schedule(overrides: Partial<Schedule> = {}): Schedule {
  return {
    id: 'schedule-1',
    doctorId: 'doctor-1',
    departmentId: 'department-1',
    weekday: 1,
    startLocalTime: new Date('1970-01-01T09:00:00.000Z'),
    endLocalTime: new Date('1970-01-01T10:00:00.000Z'),
    slotMinutes: 30,
    effectiveFrom: new Date('2026-01-01T00:00:00.000Z'),
    effectiveTo: null,
    isActive: true,
    ...overrides,
  };
}

describe('appointment scheduling helpers', () => {
  it('only uses a recurring schedule on its weekday, except when an override opens that date', () => {
    const monday = '2026-07-06';
    const weeklySchedule = schedule({ weekday: 2 });
    expect(buildSlotsForDate(monday, 'UTC', [weeklySchedule], [])).toHaveLength(0);

    const override = {
      availabilityId: weeklySchedule.id,
      exceptionDate: new Date(`${monday}T00:00:00.000Z`),
      kind: AvailabilityExceptionKind.OVERRIDE_OPEN,
      startLocalTime: new Date('1970-01-01T14:00:00.000Z'),
      endLocalTime: new Date('1970-01-01T14:30:00.000Z'),
    };
    expect(buildSlotsForDate(monday, 'UTC', [weeklySchedule], [override])).toHaveLength(1);
    expect(buildSlotsForDate(monday, 'UTC', [weeklySchedule], [{ ...override, kind: AvailabilityExceptionKind.CLOSED, startLocalTime: null, endLocalTime: null }])).toHaveLength(0);
  });

  it('omits nonexistent daylight-saving wall times and chooses the earlier repeated instant', () => {
    expect(resolveLocal('2027-03-14', 150, 'America/New_York')).toBeNull();
    expect(resolveLocal('2027-11-07', 90, 'America/New_York')?.toISOString()).toBe('2027-11-07T05:30:00.000Z');
  });

  it('returns only reminder deadlines that are still in the future', () => {
    const now = new Date('2027-01-01T00:00:00.000Z');
    const appointment = new Date('2027-01-02T00:00:00.000Z');
    const reminders = reminderDeadlines(appointment, now);
    expect(reminders.map(({ eventType }) => eventType)).toEqual([NotificationEventType.APPOINTMENT_REMINDER_1H]);
    expect(reminders[0].dueAt.toISOString()).toBe('2027-01-01T23:00:00.000Z');
    expect(reminderDeadlines(new Date(now.getTime() + 30 * 60_000), now)).toEqual([]);
  });
});
