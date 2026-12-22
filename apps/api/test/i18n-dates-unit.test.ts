import { describe, expect, it } from 'vitest';
import { dateTimeText, dayText } from '../src/i18n/dates.js';
import { eventDescription } from '../src/calendar/events.service.js';

// 09:00 UTC is 14:00 in Tashkent (UTC+5, no daylight saving).
const at = new Date('2026-12-23T09:00:00Z');

describe('person-facing API dates (Asia/Tashkent, 24-hour)', () => {
  it('writes Uzbek by hand, never through Intl', () => {
    expect(dateTimeText('uz', at)).toBe('23-dekabr 2026, 14:00');
    expect(dateTimeText('uz', new Date('2026-01-05T20:30:00Z'))).toBe('6-yanvar 2026, 01:30'); // the Tashkent day, not the UTC one
  });
  it('writes Russian and English through Intl', () => {
    expect(dateTimeText('ru', at)).toBe('23 дек. 2026 г., 14:00');
    expect(dateTimeText('en', at)).toBe('23 Dec 2026, 14:00');
  });
  it('a calendar day has no time and no zone shift', () => {
    expect(dayText('uz', '2026-12-23')).toBe('23-dekabr 2026');
    expect(dayText('ru', '2026-12-23')).toBe('23 дек. 2026 г.');
    expect(dayText('en', '2026-12-01')).toBe('1 Dec 2026');
  });
  it('leaves anything that is not a real YYYY-MM-DD as it is', () => {
    expect(dayText('uz', 'yesterday')).toBe('yesterday');
    expect(dayText('uz', '2026-02-30')).toBe('2026-02-30');
  });
});

describe('calendar event description', () => {
  const url = 'https://meet.example.test/j/12345678901';
  it('is written in the requested language and mentions a passcode without its value', () => {
    expect(eventDescription('uz', url, '12345678901', true)).toBe(
      `Uchrashuvga qo‘shilish havolasi: ${url}\nUchrashuv kodi: 12345678901\nBu uchrashuv parol bilan himoyalangan: parolni tashkilotchidan so‘rang.`,
    );
    expect(eventDescription('ru', url, '12345678901', false)).toBe(`Ссылка для входа во встречу: ${url}\nКод встречи: 12345678901`);
    expect(eventDescription('en', url, '12345678901', false)).toBe(`Join the meeting: ${url}\nMeeting code: 12345678901`);
  });
});
