import 'reflect-metadata';
import { describe, expect, it } from 'vitest';
import { hrSettingsBody } from '../src/attendance/hr-settings.controller.js';
import { orderTemplateBody } from '../src/attendance/order-templates.controller.js';
import { orderBody } from '../src/attendance/orders.controller.js';
import { JSON_BODY_LIMIT } from '../src/security-headers.js';

const ok = (s: { safeParse(v: unknown): { success: boolean } }, v: unknown) => s.safeParse(v).success;

describe('order template body', () => {
  const t = (o: object = {}) => ({ kind: 'hire', name: 'Ishga qabul qilish', body: '{F.I.SH.} {Lavozim} lavozimiga\n\tqabul qilinsin.', ...o });
  it('takes a text with places and line breaks, and trims the name', () => {
    expect(orderTemplateBody.parse(t({ name: '  Hiring ' }))).toMatchObject({ name: 'Hiring', body: t().body });
  });
  it('keeps the limits', () => {
    expect(ok(orderTemplateBody, t({ name: 'x'.repeat(120), body: 'ж'.repeat(20_000) }))).toBe(true);
    for (const bad of [{ name: ' ' }, { name: 'x'.repeat(121) }, { name: 'a\nb' }, { body: ' \n ' }, { body: 'ж'.repeat(20_001) }, { body: 'a\u0000b' }, { kind: 'party' }, { extra: 1 }]) expect(ok(orderTemplateBody, t(bad))).toBe(false);
  });
  it('the longest text fits the size limit of a request, three bytes per character included', () => {
    expect(JSON_BODY_LIMIT).toBe('100kb');
    for (const ch of ['ж', '№', '"', '\n']) expect(Buffer.byteLength(JSON.stringify(t({ body: ch.repeat(20_000) })))).toBeLessThan(100 * 1024);
  });
});

describe('order body', () => {
  const o = (x: object = {}) => ({ number: '1', date: '2026-12-25', kind: 'other', employeeId: null, from: null, to: null, body: '', absenceTypeId: null, ...x });
  it('title and template are optional: an older page sends neither', () => {
    expect(orderBody.parse(o())).toMatchObject({ title: '', templateId: null });
    const templateId = '6f2a1c1e-1d0a-4b52-9a51-0d0f6c0b7a11';
    expect(orderBody.parse(o({ title: ' On hiring ', templateId, body: 'ж'.repeat(20_000) }))).toMatchObject({ title: 'On hiring', templateId });
  });
  it('refuses what is too long or not an id', () => {
    for (const bad of [{ title: 'x'.repeat(201) }, { title: 'a\nb' }, { templateId: 'x' }, { body: 'ж'.repeat(20_001) }]) expect(ok(orderBody, o(bad))).toBe(false);
  });
});

describe('HR settings body', () => {
  const s = (x: object = {}) => ({ fullName: '', city: '', address: '', tin: '', headName: '', headPosition: '', requiredDocs: [], ...x });
  it('everything may be empty, every field must be sent', () => {
    expect(ok(hrSettingsBody, s())).toBe(true);
    const { tin: _tin, ...noTin } = s();
    expect(ok(hrSettingsBody, noTin)).toBe(false);
  });
  it('knows the document kinds and takes each once', () => {
    expect(ok(hrSettingsBody, s({ requiredDocs: ['passport', 'medical086'] }))).toBe(true);
    for (const bad of [{ requiredDocs: ['passport', 'passport'] }, { requiredDocs: ['visa'] }, { tin: '1'.repeat(21) }, { city: 'a\nb' }, { extra: '' }]) expect(ok(hrSettingsBody, s(bad))).toBe(false);
  });
});
