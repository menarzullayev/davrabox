import { expect, it } from 'vitest';
import { saveBlob as shared } from '../call/download';
import { saveBlob } from './download';

it('admin exports are saved the way the Android app can save (call/download.ts), not through a blob link', () => {
  expect(saveBlob).toBe(shared);
});
