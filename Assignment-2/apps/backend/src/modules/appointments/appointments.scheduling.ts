import { BadRequestException } from '@nestjs/common';
import { AvailabilityExceptionKind, NotificationEventType } from '@prisma/client';

export type Schedule = {
  id: string;
  doctorId: string;
  departmentId: string;
  weekday: number;
  startLocalTime: Date;
  endLocalTime: Date;
  slotMinutes: number;
  effectiveFrom: Date;
  effectiveTo: Date | null;
  isActive: boolean;
};

export type AvailabilityException = {
  availabilityId: string;
  exceptionDate: Date;
  kind: AvailabilityExceptionKind;
  startLocalTime: Date | null;
  endLocalTime: Date | null;
};

export type Slot = {
  startAt: Date;
  endAt: Date;
  scheduleId: string;
  timezone: string;
  startOffsetMinutes: number;
  endOffsetMinutes: number;
};

export type ReminderDeadline = {
  eventType: NotificationEventType;
  dueAt: Date;
  delay: number;
};

export function dateKey(value: Date): string {
  return `${value.getUTCFullYear()}-${String(value.getUTCMonth() + 1).padStart(2, '0')}-${String(value.getUTCDate()).padStart(2, '0')}`;
}

export function parseDate(value: string): Date {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) throw new BadRequestException({ code: 'INVALID_LOCAL_DATE', message: 'Use YYYY-MM-DD for schedule dates' });
  const parsed = new Date(`${value}T00:00:00.000Z`);
  if (!Number.isFinite(parsed.getTime()) || dateKey(parsed) !== value) throw new BadRequestException({ code: 'INVALID_LOCAL_DATE', message: 'Schedule date is invalid' });
  return parsed;
}

export function timeMinutes(value: Date): number {
  return value.getUTCHours() * 60 + value.getUTCMinutes();
}

export function localTimeDate(value: string): Date {
  return new Date(`1970-01-01T${value}Z`);
}

export function partsAt(instant: Date, timezone: string): { year: number; month: number; day: number; hour: number; minute: number; second: number } {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' }).formatToParts(instant);
  const values = Object.fromEntries(parts.filter((part) => part.type !== 'literal').map((part) => [part.type, Number(part.value)]));
  return { year: values.year, month: values.month, day: values.day, hour: values.hour, minute: values.minute, second: values.second };
}

export function offsetAt(instant: Date, timezone: string): number {
  const parts = partsAt(instant, timezone);
  return Math.round((Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute, parts.second) - instant.getTime()) / 60000);
}

export function resolveLocal(date: string, minutes: number, timezone: string): Date | null {
  const hour = Math.floor(minutes / 60);
  const minute = minutes % 60;
  const [year, month, day] = date.split('-').map(Number);
  const wall = Date.UTC(year, month - 1, day, hour, minute, 0);
  const offsets = new Set<number>();
  for (let delta = -36 * 60; delta <= 36 * 60; delta += 60) offsets.add(offsetAt(new Date(wall + delta * 60000), timezone));
  const matches = [...offsets].map((offset) => new Date(wall - offset * 60000)).filter((candidate) => {
    const parts = partsAt(candidate, timezone);
    return parts.year === year && parts.month === month && parts.day === day && parts.hour === hour && parts.minute === minute && parts.second === 0;
  }).sort((left, right) => left.getTime() - right.getTime());
  return matches[0] ?? null;
}

export function buildSlotsForDate(date: string, timezone: string, schedules: Schedule[], exceptions: AvailabilityException[]): Slot[] {
  const day = parseDate(date);
  const weekday = day.getUTCDay() || 7;
  const slots: Slot[] = [];

  for (const schedule of schedules) {
    if (!schedule.isActive || schedule.effectiveFrom > day || (schedule.effectiveTo && schedule.effectiveTo < day)) continue;
    const exception = exceptions.find((row) => row.availabilityId === schedule.id && dateKey(row.exceptionDate) === date);
    if (exception?.kind === AvailabilityExceptionKind.CLOSED) continue;
    if (exception?.kind !== AvailabilityExceptionKind.OVERRIDE_OPEN && schedule.weekday !== weekday) continue;

    let start = timeMinutes(schedule.startLocalTime);
    let end = timeMinutes(schedule.endLocalTime);
    if (exception?.kind === AvailabilityExceptionKind.OVERRIDE_OPEN && exception.startLocalTime && exception.endLocalTime) {
      start = timeMinutes(exception.startLocalTime);
      end = timeMinutes(exception.endLocalTime);
    }

    for (let localStart = start; localStart + schedule.slotMinutes <= end; localStart += schedule.slotMinutes) {
      const startAt = resolveLocal(date, localStart, timezone);
      const endAt = resolveLocal(date, localStart + schedule.slotMinutes, timezone);
      if (!startAt || !endAt || startAt >= endAt) continue;
      slots.push({
        startAt,
        endAt,
        scheduleId: schedule.id,
        timezone,
        startOffsetMinutes: offsetAt(startAt, timezone),
        endOffsetMinutes: offsetAt(endAt, timezone),
      });
    }
  }

  return slots.sort((left, right) => left.startAt.getTime() - right.startAt.getTime());
}

export function reminderDeadlines(startAt: Date, now: Date): ReminderDeadline[] {
  return [
    { eventType: NotificationEventType.APPOINTMENT_REMINDER_24H, leadTimeMs: 24 * 60 * 60 * 1000 },
    { eventType: NotificationEventType.APPOINTMENT_REMINDER_1H, leadTimeMs: 60 * 60 * 1000 },
  ].flatMap(({ eventType, leadTimeMs }) => {
    const dueAt = new Date(startAt.getTime() - leadTimeMs);
    return dueAt > now ? [{ eventType, dueAt, delay: dueAt.getTime() - now.getTime() }] : [];
  });
}

export function overlaps(aStart: Date, aEnd: Date, bStart: Date, bEnd: Date): boolean {
  return aStart < bEnd && bStart < aEnd;
}
