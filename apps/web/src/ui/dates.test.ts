import { describe, expect, it } from 'vitest';
import { dateText, monthYearText, timeText } from './dates';

const d = new Date(2026, 11, 21, 18, 5); // 21 December 2026, 18:05 (local)

describe('Uzbek dates are written by hand (browsers lack the month names)', () => {
  it('full month, year and 24-hour time', () => {
    expect(dateText('uz', d)).toBe('21-dekabr 2026');
    expect(dateText('uz', d, { time: true })).toBe('21-dekabr 2026, 18:05');
    expect(dateText('uz-Latn', d)).toBe('21-dekabr 2026');
  });
  it('abbreviated month for tight places', () => {
    expect(dateText('uz', d, { short: true })).toBe('21-dek 2026');
  });
  it('shortYear leaves the current year out', () => {
    const now = new Date();
    const thisYear = new Date(now.getFullYear(), 0, 5);
    expect(dateText('uz', thisYear, { shortYear: true })).toBe('5-yanvar');
    expect(dateText('uz', new Date(2020, 11, 21), { shortYear: true })).toBe('21-dekabr 2020');
  });
  it('month header', () => {
    expect(monthYearText('uz', d)).toBe('Dekabr 2026');
  });
});

describe('times are 24-hour in every language', () => {
  it.each(['uz', 'ru', 'en'])('%s', (lang) => {
    expect(timeText(lang, d)).toBe('18:05');
    expect(dateText(lang, d, { time: true })).toMatch(/18:05$/);
  });
});

describe('Russian and English use the platform formats', () => {
  it('English', () => {
    expect(dateText('en', d)).toBe('Dec 21, 2026');
  });
  it('Russian has its own month name', () => {
    expect(dateText('ru', d)).toMatch(/21 дек/);
  });
});
