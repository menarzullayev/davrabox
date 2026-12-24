import { describe, expect, it, vi } from 'vitest';
import { auditActionLabel, auditIsProblem } from './audit-labels';
import { createAdminClient } from './client';
import { presetRange, toLocalInput } from './helpers';
import { MAX_BULK_INVITES, parseEmails } from './Invitations';
import { samePolicyForm } from './Policies';

describe('audit action labels (A9)', () => {
  it('turns codes into words and drops the admin. prefix', () => {
    expect(auditActionLabel('meeting.cohost.grant', 'en')).toBe('Meeting: co-host · granted');
    expect(auditActionLabel('admin.user.disable', 'uz')).toBe('Foydalanuvchi: bloklandi');
    expect(auditActionLabel('recording.download.denied', 'ru')).toBe('Запись: скачивание · отказано');
  });
  it('keeps unknown parts as they are, so nothing is hidden', () => {
    expect(auditActionLabel('robot.wave', 'en')).toBe('robot: wave');
    expect(auditActionLabel('', 'en')).toBe('');
  });
  it('marks refusals and failures', () => {
    expect(auditIsProblem('kms.configure.refused')).toBe(true);
    expect(auditIsProblem('privacy.erasure.failed')).toBe(true);
    expect(auditIsProblem('meeting.create')).toBe(false);
  });
});

describe('audit export (A1)', () => {
  it('sends every list filter, actor and target included', async () => {
    const fetchFn = vi.fn(async () => new Response('x', { status: 200 }));
    const c = createAdminClient(async () => 'tok', fetchFn);
    await c.exportAudit('json', { action: 'user.', actor: 'ali@x.uz', target: 'abc' });
    const url = (fetchFn.mock.calls[0] as unknown as [string])[0];
    expect(url).toContain('actor=ali%40x.uz');
    expect(url).toContain('target=abc');
    expect(url).toContain('action=user.');
  });
});

describe('audit quick ranges', () => {
  it('starts N hours before now and leaves the end open', () => {
    const now = new Date(2026, 11, 8, 15, 30);
    expect(presetRange(24, now)).toEqual({ from: toLocalInput(new Date(2026, 11, 7, 15, 30)), to: '' });
    expect(toLocalInput(new Date(2026, 0, 2, 3, 4))).toBe('2026-01-02T03:04');
  });
});

describe('invite box (A10)', () => {
  it('splits on commas, spaces and new lines and drops repeats', () => {
    expect(parseEmails('a@x.uz, b@x.uz;\nA@x.uz  c@x.uz')).toEqual(['a@x.uz', 'b@x.uz', 'c@x.uz']);
    expect(parseEmails('  ')).toEqual([]);
    expect(MAX_BULK_INVITES).toBe(50);
  });
});

describe('policies change tracking (A4)', () => {
  const base = { requirePasscode: true, waitingRoomDefault: false, requireTotp: false, guestPolicy: 'off' as const, defaultStyle: 'a', defaultDensity: 'b', allowed: ['x', 'y'], max: '100' };
  it('is unchanged for the same values in another order', () => {
    expect(samePolicyForm(base, { ...base, allowed: ['y', 'x'], max: ' 100 ' })).toBe(true);
  });
  it('is changed when any rule differs', () => {
    expect(samePolicyForm(base, { ...base, requireTotp: true })).toBe(false);
    expect(samePolicyForm(base, { ...base, allowed: null })).toBe(false);
  });
});

describe('user list filters (A7)', () => {
  it('passes role, status and department to the API', async () => {
    const fetchFn = vi.fn(async () => new Response(JSON.stringify({ items: [], next: null }), { status: 200 }));
    const c = createAdminClient(async () => 'tok', fetchFn);
    await c.listUsers({ role: 'org_admin', status: 'disabled', department: 'none', limit: 25 });
    const url = (fetchFn.mock.calls[0] as unknown as [string])[0];
    expect(url).toBe('/api/v1/admin/users?role=org_admin&status=disabled&department=none&limit=25');
  });
});
