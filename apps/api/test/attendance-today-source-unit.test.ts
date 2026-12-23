import { detailsOf } from '../src/observability/exception.filter.js';
import { describe, expect, it } from 'vitest';
import { checkinSource, type DayData } from '../src/attendance/hr.service.js';

// Unit (no database): the overview names where today's first check-in came from.
const at = new Date('2026-12-22T04:05:00Z');
const names = { zones: new Map([['z1', 'Head office']]), kiosks: new Map([['k1', 'Lobby kiosk']]) };
const ev = (o: Partial<DayData['events'][number]> = {}): DayData['events'][number] => ({ at, outside: false, corrected: false, zoneId: 'z1', device: null, ...o });

describe('checkinSource', () => {
  it('a kiosk check-in is named by its kiosk, even though it also carries the zone', () => {
    expect(checkinSource([ev({ device: 'kiosk:k1' })], at, names)).toEqual({ kind: 'kiosk', name: 'Lobby kiosk' });
  });
  it('a check-in in a zone is named by the zone', () => {
    expect(checkinSource([ev()], at, names)).toEqual({ kind: 'zone', name: 'Head office' });
  });
  it('outside every zone, or with no zone, is remote', () => {
    expect(checkinSource([ev({ outside: true })], at, names)).toEqual({ kind: 'remote', name: null });
    expect(checkinSource([ev({ zoneId: null })], at, names)).toEqual({ kind: 'remote', name: null });
  });
  it('an approved correction says so', () => {
    expect(checkinSource([ev({ corrected: true, zoneId: null })], at, names)).toEqual({ kind: 'correction', name: null });
  });
  it('picks the event at the first check-in time, not a later one', () => {
    const later = new Date('2026-12-22T09:00:00Z');
    expect(checkinSource([ev({ at: later, device: 'kiosk:k1' }), ev()], at, names)).toEqual({ kind: 'zone', name: 'Head office' });
  });
  it('nothing without a check-in; a deleted kiosk keeps its kind without a name', () => {
    expect(checkinSource([ev()], null, names)).toBeNull();
    expect(checkinSource([ev({ device: 'kiosk:gone' })], at, names)).toEqual({ kind: 'kiosk', name: null });
  });
});

describe('the refusal of a second check-in', () => {
  it('reaches the app with the time of the first and, at the kiosk, the name', () => {
    expect(detailsOf({ statusCode: 409, message: 'already_checked_in', code: 'already_checked_in', at: '2026-12-23T04:00:00.000Z', name: 'Aziza Karimova', employeeId: 'x' })).toEqual({ at: '2026-12-23T04:00:00.000Z', name: 'Aziza Karimova' });
  });
});
