import { describe, expect, it } from 'vitest';
import { recipientLang } from '../src/notify/notifier.js';

describe('notification language', () => {
  it('a person without a saved language gets Uzbek mail', () => {
    expect(recipientLang(null)).toBe('uz');
    expect(recipientLang('')).toBe('uz');
    expect(recipientLang('de')).toBe('uz');
  });
  it('a saved language is kept', () => {
    expect(recipientLang('uz')).toBe('uz');
    expect(recipientLang('ru')).toBe('ru');
    expect(recipientLang('en')).toBe('en');
  });
});
