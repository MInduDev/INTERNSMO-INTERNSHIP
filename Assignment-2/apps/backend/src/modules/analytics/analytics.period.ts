import { BadRequestException } from '@nestjs/common';

const DATE_ONLY_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const SEARCH_WINDOW_MS = 36 * 60 * 60 * 1000;
const SEARCH_STEP_MS = 15 * 60 * 1000;

export interface HospitalDateRange {
  from?: string;
  to?: string;
  startInclusive?: Date;
  endExclusive?: Date;
}

function utcDate(year: number, month: number, day: number): Date {
  const result = new Date(0);
  result.setUTCHours(0, 0, 0, 0);
  result.setUTCFullYear(year, month - 1, day);
  return result;
}

function isValidDateOnly(value: string): boolean {
  if (!DATE_ONLY_PATTERN.test(value)) return false;
  const [year, month, day] = value.split('-').map(Number);
  if (year < 1 || year > 9998) return false;
  const parsed = utcDate(year, month, day);
  return parsed.getUTCFullYear() === year && parsed.getUTCMonth() === month - 1 && parsed.getUTCDate() === day;
}

function nextDate(value: string): string {
  const [year, month, day] = value.split('-').map(Number);
  const next = utcDate(year, month, day);
  next.setUTCDate(next.getUTCDate() + 1);
  return `${String(next.getUTCFullYear()).padStart(4, '0')}-${String(next.getUTCMonth() + 1).padStart(2, '0')}-${String(next.getUTCDate()).padStart(2, '0')}`;
}

function localDateAt(timestamp: number, formatter: Intl.DateTimeFormat): string {
  const parts = new Map(formatter.formatToParts(new Date(timestamp)).map(({ type, value }) => [type, value]));
  const year = parts.get('year');
  const month = parts.get('month');
  const day = parts.get('day');
  if (!year || !month || !day) throw new RangeError('Unable to resolve hospital-local date');
  return `${year.padStart(4, '0')}-${month}-${day}`;
}

export function hospitalLocalDateBoundary(date: string, timeZone: string): Date {
  if (!isValidDateOnly(date)) throw new BadRequestException({ code: 'INVALID_ANALYTICS_DATE', message: 'Analytics dates must be valid YYYY-MM-DD calendar dates' });

  const formatter = new Intl.DateTimeFormat('en-US', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  });
  const [year, month, day] = date.split('-').map(Number);
  const approximateUtc = utcDate(year, month, day).getTime();
  const firstSearchPoint = approximateUtc - SEARCH_WINDOW_MS;
  const lastSearchPoint = approximateUtc + SEARCH_WINDOW_MS;
  let previousPoint = firstSearchPoint;
  let previousDate = localDateAt(previousPoint, formatter);

  for (let point = firstSearchPoint + SEARCH_STEP_MS; point <= lastSearchPoint; point += SEARCH_STEP_MS) {
    const pointDate = localDateAt(point, formatter);
    if (previousDate < date && pointDate >= date) {
      let low = previousPoint;
      let high = point;
      while (high - low > 1) {
        const middle = low + Math.floor((high - low) / 2);
        if (localDateAt(middle, formatter) >= date) high = middle;
        else low = middle;
      }
      return new Date(high);
    }
    previousPoint = point;
    previousDate = pointDate;
  }

  throw new RangeError(`Unable to resolve the start of ${date} in ${timeZone}`);
}

export function resolveHospitalDateRange(from: string | undefined, to: string | undefined, timeZone: string): HospitalDateRange {
  if (from && !isValidDateOnly(from)) throw new BadRequestException({ code: 'INVALID_ANALYTICS_DATE', message: 'Analytics dates must be valid YYYY-MM-DD calendar dates' });
  if (to && !isValidDateOnly(to)) throw new BadRequestException({ code: 'INVALID_ANALYTICS_DATE', message: 'Analytics dates must be valid YYYY-MM-DD calendar dates' });
  if (from && to && from > to) throw new BadRequestException({ code: 'INVALID_ANALYTICS_RANGE', message: 'Analytics from date must not exceed to date' });

  return {
    ...(from ? { from, startInclusive: hospitalLocalDateBoundary(from, timeZone) } : {}),
    ...(to ? { to, endExclusive: hospitalLocalDateBoundary(nextDate(to), timeZone) } : {}),
  };
}
