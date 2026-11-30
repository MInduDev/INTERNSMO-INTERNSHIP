import { BadRequestException } from '@nestjs/common';
import { hospitalLocalDateBoundary, resolveHospitalDateRange } from '../src/modules/analytics/analytics.period';

describe('hospital-local analytics date boundaries', () => {
  it('converts an inclusive local calendar day to a half-open UTC range', () => {
    const range = resolveHospitalDateRange('2026-11-25', '2026-11-25', 'Asia/Kolkata');

    expect(range.startInclusive?.toISOString()).toBe('2026-11-24T18:30:00.000Z');
    expect(range.endExclusive?.toISOString()).toBe('2026-11-25T18:30:00.000Z');
  });

  it('uses the correct 23-hour and 25-hour local days across daylight-saving transitions', () => {
    const springForward = resolveHospitalDateRange('2026-03-08', '2026-03-08', 'America/New_York');
    const fallBack = resolveHospitalDateRange('2026-11-01', '2026-11-01', 'America/New_York');

    expect(springForward.endExclusive!.getTime() - springForward.startInclusive!.getTime()).toBe(23 * 60 * 60 * 1000);
    expect(fallBack.endExclusive!.getTime() - fallBack.startInclusive!.getTime()).toBe(25 * 60 * 60 * 1000);
  });

  it('treats a skipped local calendar date as an empty period at the next valid boundary', () => {
    const range = resolveHospitalDateRange('2011-12-30', '2011-12-30', 'Pacific/Apia');

    expect(range.startInclusive?.toISOString()).toBe('2011-12-30T10:00:00.000Z');
    expect(range.endExclusive?.toISOString()).toBe(range.startInclusive?.toISOString());
  });

  it('rejects invalid calendar dates and reversed ranges', () => {
    expect(() => hospitalLocalDateBoundary('2026-02-30', 'UTC')).toThrow(BadRequestException);
    expect(() => resolveHospitalDateRange('2026-11-26', '2026-11-25', 'UTC')).toThrow(BadRequestException);
  });
});
