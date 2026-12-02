import { describe, expect, it } from 'vitest';
import { dictionaries } from '../i18n';
import { isBusyError, mediaErrorText } from './capacitor';

const busy = Object.assign(new Error('Could not start video source'), { name: 'NotReadableError' });
const denied = Object.assign(new Error('Permission denied'), { name: 'NotAllowedError' });

describe('mediaErrorText', () => {
  it('says "could not start" for a busy camera and "denied" for a refused permission, in every language', () => {
    for (const lang of ['uz', 'ru', 'en'] as const) {
      expect(mediaErrorText(lang, undefined, busy)).toBe(dictionaries[lang].errMediaBusy);
      expect(mediaErrorText(lang, undefined, denied)).toBe(dictionaries[lang].errMedia);
      expect(mediaErrorText(lang)).toBe(dictionaries[lang].errMedia);
      expect(dictionaries[lang].errMediaBusy).not.toBe(dictionaries[lang].errMedia);
    }
  });
  it('treats only start failures as busy', () => {
    expect(isBusyError(busy)).toBe(true);
    expect(isBusyError(Object.assign(new Error('x'), { name: 'AbortError' }))).toBe(true);
    expect(isBusyError(denied)).toBe(false);
    expect(isBusyError(null)).toBe(false);
    expect(isBusyError('NotReadableError')).toBe(false);
  });
});
