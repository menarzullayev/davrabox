// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { detectLang } from './i18n';

describe('detectLang', () => {
  const setLanguage = (value: string) => Object.defineProperty(navigator, 'language', { value, configurable: true });
  beforeEach(() => {
    localStorage.clear();
    history.replaceState({}, '', '/');
  });
  afterEach(() => {
    delete (navigator as { language?: string }).language;
  });

  it('a new visitor gets Uzbek whatever the browser language is', () => {
    setLanguage('ru');
    expect(detectLang()).toBe('uz');
    setLanguage('en-US');
    expect(detectLang()).toBe('uz');
  });

  it('?lang= wins over the saved choice', () => {
    localStorage.setItem('lang', 'en');
    history.replaceState({}, '', '/?lang=ru');
    expect(detectLang()).toBe('ru');
  });

  it('a saved choice wins over the default', () => {
    localStorage.setItem('lang', 'en');
    expect(detectLang()).toBe('en');
  });
});
