import { describe, expect, it } from 'vitest';
import { roomClock } from '../src/meetings/room-metadata.js';

describe('roomClock (the join answer of members and guests)', () => {
  it('counts from when the room opened and gives the end only where the plan has a limit', () => {
    const room = { creationTime: 1_700_000_000n };
    expect(roomClock(room, 60)).toEqual({ startedAt: '2023-11-14T22:13:20.000Z', endsAt: '2023-11-14T23:13:20.000Z' });
    expect(roomClock(room, null)).toEqual({ startedAt: '2023-11-14T22:13:20.000Z' });
    expect(roomClock(undefined, 60)).toEqual({});
  });
});
