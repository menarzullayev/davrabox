import { DisconnectReason } from 'livekit-client';
import { describe, expect, it } from 'vitest';
import { leaveNotice } from './disconnect';

describe('leaveNotice', () => {
  it('says why the call closed, and nothing when the person left themselves', () => {
    expect(leaveNotice(DisconnectReason.CLIENT_INITIATED)).toBeNull();
    expect(leaveNotice(DisconnectReason.ROOM_DELETED)).toBe('meetingEndedByHost');
    expect(leaveNotice(DisconnectReason.ROOM_DELETED, 'not json')).toBe('meetingEndedByHost');
    expect(leaveNotice(DisconnectReason.ROOM_DELETED, '{"closing":"time_limit"}')).toBe('callTimeLimit');
    expect(leaveNotice(DisconnectReason.ROOM_DELETED, '{"closing":"suspended"}')).toBe('callSuspended');
    expect(leaveNotice(DisconnectReason.PARTICIPANT_REMOVED)).toBe('callRemoved');
    expect(leaveNotice(DisconnectReason.DUPLICATE_IDENTITY)).toBe('callDuplicate');
    expect(leaveNotice(DisconnectReason.SERVER_SHUTDOWN)).toBe('callLost');
    expect(leaveNotice(undefined)).toBe('callLost');
  });
});
