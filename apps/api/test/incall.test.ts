import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Pool } from 'pg';
import { decodeJwt } from 'jose';
import { RoomServiceClient, TrackSource, TrackType } from 'livekit-server-sdk';
import { loadConfig } from '../src/config.js';
import { MeetingError, MeetingsService, tokenCard } from '../src/meetings/meetings.service.js';
import type { AuthedUser } from '../src/auth/auth.guard.js';
import { livekitClientOptions } from '../src/common/timeouts.js';

// Integration: in-call host controls (mute all, spotlight) and the server-set role attribute, against real Postgres and LiveKit.
const cfg = loadConfig();
const adminUrl = process.env.MIGRATE_DATABASE_URL;
if (!adminUrl) throw new Error('MIGRATE_DATABASE_URL is required for tests');
const pool = new Pool({ connectionString: cfg.DATABASE_URL, max: 4 });
const admin = new Pool({ connectionString: adminUrl, max: 2 });
const svc = new MeetingsService(pool, cfg);
const rooms = new RoomServiceClient(cfg.LIVEKIT_API_URL, cfg.LIVEKIT_API_KEY, cfg.LIVEKIT_API_SECRET, livekitClientOptions());
const sfx = Math.random().toString(36).slice(2, 8);
const slug = `ic-${sfx}`;

async function mkUser(sub: string, role: 'org_admin' | 'member'): Promise<AuthedUser> {
  const r = await pool.query('SELECT org_id, user_id FROM provision_user($1,$2,$3,$4,$5,$6)', [slug, slug, sub, `${sub}@t.local`, sub, role]);
  return { sub, email: `${sub}@t.local`, name: sub, orgSlug: slug, role, orgId: r.rows[0].org_id, userId: r.rows[0].user_id };
}
async function status(p: Promise<unknown>): Promise<number> {
  try {
    await p;
    return 200;
  } catch (e) {
    if (e instanceof MeetingError) return e.status;
    throw e;
  }
}
type Claims = { attributes?: Record<string, string>; video: { canUpdateOwnMetadata?: boolean; canPublishSources?: string[] } };
const claimsOf = (j: Awaited<ReturnType<MeetingsService['join']>>): Claims => {
  if (j.status !== 'joined') throw new Error('not joined');
  return decodeJwt(j.token) as Claims;
};

let host: AuthedUser, co: AuthedUser, member: AuthedUser;
beforeAll(async () => {
  host = await mkUser(`host-${sfx}`, 'member');
  co = await mkUser(`co-${sfx}`, 'member');
  member = await mkUser(`mem-${sfx}`, 'member');
});
afterAll(async () => {
  await admin.query('DELETE FROM organizations WHERE slug = $1', [slug]);
  await pool.end();
  await admin.end();
});

describe('role attribute in the join token', () => {
  it('host, co-host and member each get their role; nobody may update their own attributes', async () => {
    const m = await svc.create(host, { title: 'IC roles', waitingRoom: false });
    await svc.setCohost(host, m.code, co.userId, true);
    const h = claimsOf(await svc.join(host, m.code));
    const c = claimsOf(await svc.join(co, m.code));
    const p = claimsOf(await svc.join(member, m.code));
    expect(h.attributes?.role).toBe('host');
    expect(c.attributes?.role).toBe('cohost');
    expect(p.attributes?.role).toBe('member');
    for (const x of [h, c, p]) expect(x.video.canUpdateOwnMetadata).toBe(false);
  });
});

describe('mute all', () => {
  it('only a manager can mute everyone; the event is audited without content', async () => {
    const m = await svc.create(host, { title: 'IC mute all' });
    expect(await status(svc.muteAll(member, m.code))).toBe(403);
    await svc.join(host, m.code);
    expect(await svc.muteAll(host, m.code)).toEqual({ muted: 0 });
    await svc.setCohost(host, m.code, co.userId, true);
    expect(await status(svc.muteAll(co, m.code))).toBe(200);
    const r = await admin.query("SELECT count(*)::int AS n FROM audit_log WHERE action = 'meeting.mute_all' AND target = $1", [m.code]);
    expect(r.rows[0].n).toBe(2);
  });

  it('mutes microphones and leaves the sound of a shared screen alone', async () => {
    const m = await svc.create(host, { title: 'IC mute share' });
    const own = new MeetingsService(pool, cfg);
    const muted: string[] = [];
    Object.assign((own as unknown as { rooms: object }).rooms, {
      listParticipants: async () => [{ identity: member.userId, tracks: [
        { sid: 'mic', type: TrackType.AUDIO, source: TrackSource.MICROPHONE, muted: false },
        { sid: 'share', type: TrackType.AUDIO, source: TrackSource.SCREEN_SHARE_AUDIO, muted: false },
      ] }],
      mutePublishedTrack: async (_r: string, _i: string, sid: string) => void muted.push(sid),
    });
    expect(await own.muteAll(host, m.code)).toEqual({ muted: 1 });
    expect(muted).toEqual(['mic']);
  });

  it('a wrong meeting code is not found', async () => {
    expect(await status(svc.muteAll(host, '00000000000'))).toBe(404);
  });
});

describe('end for everyone', () => {
  it('is "ended" only when the room is closed or was not there', async () => {
    const m = await svc.create(host, { title: 'IC end' });
    const own = new MeetingsService(pool, cfg);
    const answer = (fn: () => Promise<void>) => Object.assign((own as unknown as { rooms: object }).rooms, { deleteRoom: fn });
    answer(async () => { throw Object.assign(new Error('unavailable'), { status: 503 }); });
    expect(await status(own.end(host, m.code))).toBe(503);
    answer(async () => { throw Object.assign(new Error('no room'), { status: 404, code: 'not_found' }); });
    expect(await own.end(host, m.code)).toEqual({ ended: true }); // the button again
    let calls = 0;
    answer(async () => { if (++calls === 1) throw new Error('fetch failed'); });
    expect(await own.end(host, m.code)).toEqual({ ended: true }); // one lost answer is tried again
    expect(await svc.end(host, (await svc.create(host, { title: 'IC end real' })).code)).toEqual({ ended: true }); // the real media server, never started
  });
});

describe('activity audit events', () => {
  it('managers record content-free events; members and unknown events are refused', async () => {
    const m = await svc.create(host, { title: 'IC activity' });
    expect(await svc.recordActivity(host, m.code, 'poll.open')).toEqual({ recorded: true });
    expect(await status(svc.recordActivity(member, m.code, 'poll.open'))).toBe(403);
    expect(await status(svc.recordActivity(host, m.code, 'poll.leak' as never))).toBe(400);
    const r = await admin.query('SELECT action, target FROM audit_log WHERE target = $1', [m.code]);
    const acts = r.rows.map((x: { action: string }) => x.action);
    expect(acts).toContain('meeting.poll.open');
    expect(r.rows.every((x: { target: string }) => x.target === m.code)).toBe(true);
  });
});

describe('spotlight', () => {
  it('members cannot spotlight; a participant who is not in the room cannot be spotlighted', async () => {
    const m = await svc.create(host, { title: 'IC spotlight' });
    await svc.join(host, m.code);
    expect(await status(svc.setSpotlight(member, m.code, null))).toBe(403);
    expect(await status(svc.setSpotlight(host, m.code, member.userId))).toBe(404);
    expect(await status(svc.setSpotlight(host, m.code, 'not-an-identity'))).toBe(404);
  });

  it('clearing writes the room metadata and keeps the recording flag', async () => {
    const m = await svc.create(host, { title: 'IC spotlight meta' });
    await svc.join(host, m.code); // creates the media room
    await rooms.updateRoomMetadata(m.id, JSON.stringify({ recording: true, spotlight: member.userId }));
    expect(await svc.setSpotlight(host, m.code, null)).toEqual({ spotlight: null });
    const [room] = await rooms.listRooms([m.id]);
    expect(JSON.parse(room!.metadata)).toEqual({ recording: true });
    const r = await admin.query("SELECT count(*)::int AS n FROM audit_log WHERE action = 'meeting.spotlight.clear' AND target = $1", [m.code]);
    expect(r.rows[0].n).toBe(1);
    await rooms.deleteRoom(m.id).catch(() => undefined);
  });
});

describe('in-meeting permissions', () => {
  it('only a manager changes them; they are written to the room and the next join token follows them', async () => {
    const m = await svc.create(host, { title: 'IC perms', waitingRoom: false });
    await svc.setCohost(host, m.code, co.userId, true);
    const hj = await svc.join(host, m.code);
    if (hj.status !== 'joined') throw new Error('not joined');
    expect(await status(svc.setMeetingPermissions(member, m.code, { share: 'all' }))).toBe(403);
    const live = await svc.setMeetingPermissions(co, m.code, { share: 'host', unmute: false });
    expect(live).toMatchObject({ share: 'host', unmute: false });
    const [room] = await rooms.listRooms([hj.meetingId]);
    expect(JSON.parse(room!.metadata).perm).toMatchObject({ share: 'host', unmute: false });
    // A member joining now may publish the camera only; the host side keeps everything.
    expect(claimsOf(await svc.join(member, m.code)).video.canPublishSources).toEqual(['camera']);
    expect(claimsOf(await svc.join(co, m.code)).video.canPublishSources).toBeUndefined();
    await svc.setMeetingPermissions(host, m.code, { share: 'all', unmute: true });
    expect(claimsOf(await svc.join(member, m.code)).video.canPublishSources).toBeUndefined();
    const r = await admin.query("SELECT count(*)::int AS n FROM audit_log WHERE action = 'meeting.permissions' AND target LIKE $1", [`${m.code}:%`]);
    expect(r.rows[0].n).toBe(2);
  });

  it('a personal exception in the room survives a reconnect; someone who is not in the room cannot be given one', async () => {
    const m = await svc.create(host, { title: 'IC allow', waitingRoom: false });
    const j = await svc.join(host, m.code);
    if (j.status !== 'joined') throw new Error('not joined');
    await svc.setMeetingPermissions(host, m.code, { share: 'host' });
    expect(await status(svc.setParticipantPermissions(host, m.code, member.userId, { screen: true }))).toBe(404); // not connected
    expect(await status(svc.setParticipantPermissions(member, m.code, member.userId, { screen: true }))).toBe(403);
    // As if the host had allowed this member while connected: the exception is in the room metadata.
    const [room] = await rooms.listRooms([j.meetingId]);
    const meta = JSON.parse(room!.metadata || '{}');
    await rooms.updateRoomMetadata(j.meetingId, JSON.stringify({ ...meta, perm: { ...meta.perm, allow: { [member.userId]: { screen: true } } } }));
    expect(claimsOf(await svc.join(member, m.code)).video.canPublishSources).toBeUndefined();
    expect(claimsOf(await svc.join(co, m.code)).video.canPublishSources).toEqual(['camera', 'microphone']);
  });

  it('the host side learns the lock state when it joins', async () => {
    const m = await svc.create(host, { title: 'IC lock', waitingRoom: false });
    await svc.setLocked(host, m.code, true);
    const j = await svc.join(host, m.code);
    expect(j.status === 'joined' && j.locked).toBe(true);
  });

  it('mute takes a kind; a member cannot use it', async () => {
    const m = await svc.create(host, { title: 'IC mute kinds', waitingRoom: false });
    await svc.join(host, m.code);
    expect(await status(svc.muteParticipant(member, m.code, host.userId, 'video'))).toBe(403);
    expect(await status(svc.muteParticipant(host, m.code, member.userId, 'screen'))).toBe(404); // not connected
  });
});

describe('local recording: "who may record"', () => {
  it('follows the host’s setting: host only, the host side, or everyone signed in; only the host hands out the right under "host only"', async () => {
    let rule = 'host';
    const ruled = new MeetingsService(pool, cfg);
    ruled.hooks = {
      hostSettings: async () => ({ whoMayRecord: rule }) as never,
      orgRules: async () => ({ joinDisclaimer: '', countryRule: 'off', countries: [] }),
      lobby: async () => undefined,
    };
    const m = await ruled.create(host, { title: 'IC record rule', waitingRoom: false });
    await ruled.setCohost(host, m.code, co.userId, true);
    await ruled.join(host, m.code);
    const code = async (p: Promise<unknown>) => {
      try {
        await p;
        return 'ok';
      } catch (e) {
        return e instanceof MeetingError ? `${e.status}:${(e.extra as { code?: string } | undefined)?.code ?? ''}` : 'throw';
      }
    };
    // 409 "join the meeting first" means the permission check passed (these users have no media connection here).
    expect(await code(ruled.setLocalRecording(co, m.code, 'recording'))).toBe('403:record_not_allowed');
    expect(await code(ruled.setParticipantPermissions(co, m.code, member.userId, { record: true }))).toBe('403:record_host_only');
    rule = 'cohost';
    expect(await code(ruled.setLocalRecording(co, m.code, 'recording'))).toBe('409:');
    expect(await code(ruled.setLocalRecording(member, m.code, 'recording'))).toBe('403:record_not_allowed');
    rule = 'all';
    expect(await code(ruled.setLocalRecording(member, m.code, 'recording'))).toBe('409:');
    expect(await code(ruled.setLocalRecording(member, m.code, 'off'))).toBe('ok');
  });
});

describe('profile card attributes in the join token', () => {
  const card = { avatar: 'a'.repeat(32), title: 'Engineer', dept: 'Platform' };

  it('carries picture, job title and department, so the call screen needs no per-person lookups', async () => {
    svc.cardOf = async () => card;
    try {
      const m = await svc.create(host, { title: 'IC card', waitingRoom: false });
      const a = claimsOf(await svc.join(member, m.code)).attributes;
      expect(a).toEqual({ role: 'member', avatar: card.avatar, title: 'Engineer', dept: 'Platform' });
    } finally {
      svc.cardOf = null;
    }
  });

  it('a person without a profile gets only the role, and a failing lookup does not block the join', async () => {
    svc.cardOf = async () => ({ avatar: null, title: null, dept: null });
    try {
      const m = await svc.create(host, { title: 'IC card empty', waitingRoom: false });
      expect(claimsOf(await svc.join(member, m.code)).attributes).toEqual({ role: 'member' });
      svc.cardOf = async () => {
        throw new Error('down');
      };
      expect(claimsOf(await svc.join(member, m.code)).attributes).toEqual({ role: 'member' });
    } finally {
      svc.cardOf = null;
    }
  });

  it('job title and department are left out while guests may join (attributes reach everyone in the room); long values are cut', () => {
    expect(tokenCard(card, false)).toEqual({ avatar: card.avatar });
    expect(tokenCard({ avatar: null, title: 'x'.repeat(200), dept: 'd' }, true)).toEqual({ title: 'x'.repeat(80), dept: 'd' });
    expect(tokenCard(null, true)).toEqual({});
  });
});

describe('live role attribute', () => {
  it('granting and revoking co-host rewrites the participant role attribute at once (the call screen follows it without polling)', async () => {
    const m = await svc.create(host, { title: 'IC live role', waitingRoom: false });
    const priv = svc as unknown as { rooms: { updateParticipant: (room: string, id: string, u: { attributes?: Record<string, string> }) => Promise<unknown> } };
    const real = priv.rooms.updateParticipant.bind(priv.rooms);
    const seen: Array<[string, Record<string, string> | undefined]> = [];
    priv.rooms.updateParticipant = async (room, id, u) => {
      if (u.attributes) seen.push([id, u.attributes]);
      return real(room, id, u);
    };
    try {
      await svc.setCohost(host, m.code, co.userId, true);
      await svc.setCohost(host, m.code, co.userId, false);
    } finally {
      priv.rooms.updateParticipant = real;
    }
    expect(seen).toEqual([
      [co.userId, { role: 'cohost' }],
      [co.userId, { role: 'member' }],
    ]);
  });
});
