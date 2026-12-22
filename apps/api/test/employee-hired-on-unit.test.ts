import { describe, expect, it } from 'vitest';
import { employeeCreateFields, employeeUpdateFields, isCalendarDate } from '../src/admin/employees.js';

// Unit (no database): the start date field of the employee form (owner decision 2026-12-22).
const base = { firstName: 'Ali', lastName: 'Valiyev', login: 'ali.valiyev', password: 'x', consent: 'true', consentVersion: 'v1' };

describe('hiredOn', () => {
  it('accepts a real date, and an empty field as "not known"', () => {
    expect(employeeCreateFields.parse({ ...base, hiredOn: '2026-12-01' }).hiredOn).toBe('2026-12-01');
    expect(employeeCreateFields.parse({ ...base, hiredOn: '' }).hiredOn).toBeNull();
    expect(employeeCreateFields.parse(base).hiredOn).toBeUndefined();
    expect(employeeUpdateFields.parse({ hiredOn: '' }).hiredOn).toBeNull(); // clearing it on edit
  });
  it('refuses what is not a calendar date', () => {
    for (const bad of ['2026-02-30', '2026-13-01', '26-12-01', '2026-12-01T00:00', '1900-01-01', 'yesterday']) {
      expect(isCalendarDate(bad)).toBe(false);
      expect(employeeCreateFields.safeParse({ ...base, hiredOn: bad }).success).toBe(false);
    }
    expect(isCalendarDate('2024-02-29')).toBe(true);
  });
});
