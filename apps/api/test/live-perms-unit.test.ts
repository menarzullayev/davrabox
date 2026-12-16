import { describe, expect, it } from 'vitest';
import { TrackSource } from 'livekit-server-sdk';
import { mayRecordLocally, parseLivePerms, publishSources, roomPolicy } from '../src/meetings/meeting-policy.js';
import { effective, validValue } from '../src/settings/catalog.js';
import { parseLocalRecorders } from '../src/meetings/room-metadata.js';

// Unit: the in-meeting permissions (who may share / unmute, personal exceptions) turned into LiveKit publish grants.
const open = roomPolicy({ screenShare: 'all' } as never);
const hostOnly = roomPolicy({ screenShare: 'host' } as never);

describe('publishSources with live permissions', () => {
  it('without live changes it follows the host settings (unchanged behaviour)', () => {
    expect(publishSources(open, false, 'off')).toBeUndefined();
    expect(publishSources(hostOnly, false, 'off')).toEqual([TrackSource.CAMERA, TrackSource.MICROPHONE]);
  });

  it('the live share choice wins over the setting, both ways', () => {
    expect(publishSources(hostOnly, false, 'off', { share: 'all' })).toBeUndefined();
    expect(publishSources(open, false, 'off', { share: 'host' })).toEqual([TrackSource.CAMERA, TrackSource.MICROPHONE]);
  });

  it('"participants may not unmute" removes the microphone, a personal "allow to talk" gives it back', () => {
    expect(publishSources(open, false, 'off', { unmute: false }, 'u1')).toEqual([TrackSource.CAMERA, TrackSource.SCREEN_SHARE, TrackSource.SCREEN_SHARE_AUDIO]);
    expect(publishSources(open, false, 'off', { unmute: false, allow: { u1: { mic: true } } }, 'u1')).toBeUndefined();
    expect(publishSources(open, false, 'off', { unmute: false, allow: { u1: { mic: true } } }, 'u2')).not.toContain(TrackSource.MICROPHONE);
  });

  it('a personal "allow to share" opens sharing for that person only', () => {
    const live = { share: 'host' as const, allow: { u1: { screen: true } } };
    expect(publishSources(open, false, 'off', live, 'u1')).toBeUndefined();
    expect(publishSources(open, false, 'off', live, 'u2')).toEqual([TrackSource.CAMERA, TrackSource.MICROPHONE]);
  });

  it('the host side keeps everything whatever the rules', () => {
    expect(publishSources(hostOnly, true, 'open', { share: 'host', unmute: false })).toBeUndefined();
  });

  it('both rules at once leave the camera only', () => {
    expect(publishSources(open, false, 'off', { share: 'host', unmute: false }, 'u1')).toEqual([TrackSource.CAMERA]);
  });
});

describe('parseLivePerms', () => {
  it('keeps the known keys and drops anything malformed', () => {
    expect(parseLivePerms(undefined)).toEqual({});
    expect(parseLivePerms([1])).toEqual({});
    expect(parseLivePerms({ share: 'everyone', unmute: 'no' })).toEqual({});
    expect(parseLivePerms({ share: 'all', unmute: false, allow: { 'guest:ab-1': { mic: true, x: 1 }, 'bad id!': { mic: true }, u2: { mic: false } } })).toEqual({
      share: 'all',
      unmute: false,
      allow: { 'guest:ab-1': { mic: true } },
    });
  });
});

describe('local recording permission and flag', () => {
  it('"who may record" decides local recording: host only, the host side, or every signed-in participant', () => {
    const rule = (v?: string) => roomPolicy(effective(new Map(), v ? new Map([['whoMayRecord', v]]) : new Map())).record;
    expect(rule()).toBe('cohost');
    expect(rule('host')).toBe('host');
    expect(rule('all')).toBe('all');
    expect(validValue('whoMayRecord', 'everyone')).toBeUndefined();
    expect([mayRecordLocally('host', 'host', false), mayRecordLocally('host', 'cohost', false), mayRecordLocally('host', 'member', true)]).toEqual([true, false, true]);
    expect([mayRecordLocally('cohost', 'cohost', false), mayRecordLocally('cohost', 'member', false), mayRecordLocally('cohost', 'member', true)]).toEqual([true, false, true]);
    expect(mayRecordLocally('all', 'member', false)).toBe(true);
  });
  it('"allow to record" is kept as its own exception and never opens a media source', () => {
    expect(parseLivePerms({ allow: { u1: { record: true }, u2: { record: 'yes' } } })).toEqual({ allow: { u1: { record: true } } });
    expect(publishSources(open, false, 'off', { unmute: false, allow: { u1: { record: true } } }, 'u1')).not.toContain(TrackSource.MICROPHONE);
  });

  it('parses who records from the room metadata strictly', () => {
    const m = parseLocalRecorders({ u1: { n: 'Aziz', p: true }, u2: { n: 5 }, 'bad id!': { n: 'x' }, u3: 'no' });
    expect([...m.entries()]).toEqual([['u1', { n: 'Aziz', p: true }], ['u2', { n: '' }]]);
    expect(parseLocalRecorders(null).size).toBe(0);
    expect(parseLocalRecorders([{ n: 'x' }]).size).toBe(0);
  });
});
