// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest';
import { GROUP_KEYS_MAX, groupMark, loadGroupKeys, mergeGroupKeys, newGroupKey, packGroupKeys, storedGroupKeys, storeGroupKeys, unpackGroupKeys } from './group-keys';
import { assertNoMeetingKey, KeyEgressError } from './guard';
import { generateMeetingKey, isValidKey } from './keys';

const CODE = '30011112222';
const at = (t: number) => ({ k: generateMeetingKey(), t });
beforeEach(() => sessionStorage.clear());

describe('the history keys of an automatic meeting', () => {
  it('everybody who knows the same keys agrees on their order, whoever learned them first; the newest comes first', () => {
    const [a, b, c] = [at(1000), at(3000), at(2000)];
    expect(mergeGroupKeys([a], [b, c])).toEqual([b, c, a]);
    expect(groupMark(mergeGroupKeys([c, b], [a]))).toBe(groupMark(mergeGroupKeys([a], [b, c])));
    const [x, y] = [at(5000), at(5000)]; // made in the same millisecond
    expect(mergeGroupKeys([x], [y])).toEqual(mergeGroupKeys([y], [x]));
  });

  it('keeps only the newest few, drops duplicates and anything malformed', () => {
    const many = [1, 2, 3, 4, 5].map(at);
    expect(mergeGroupKeys(many, many)).toEqual([many[4], many[3], many[2]]);
    expect(GROUP_KEYS_MAX).toBe(3);
    expect(mergeGroupKeys([{ k: 'short', t: 1 }, { k: generateMeetingKey(), t: Number.NaN }, null as never], [])).toEqual([]);
  });

  it('packs and unpacks for the sealed copies; malformed bytes give nothing', () => {
    const ring = mergeGroupKeys([at(1), newGroupKey(), at(77)], []);
    expect(unpackGroupKeys(packGroupKeys(ring))).toEqual(ring);
    expect(unpackGroupKeys(packGroupKeys([]))).toEqual([]);
    expect(unpackGroupKeys(new Uint8Array(41))).toEqual([]);
    expect(unpackGroupKeys(new Uint8Array(40 * 4))).toEqual([]);
    expect(unpackGroupKeys(new Uint8Array(40))).toEqual([]); // time 0 is no time
    expect(isValidKey(ring[0]!.k)).toBe(true);
  });

  it('stays in this tab, per meeting, and never goes into a request', () => {
    const ring = [newGroupKey()];
    storeGroupKeys(CODE, ring);
    expect(loadGroupKeys(CODE)).toEqual(ring);
    expect(loadGroupKeys('99999999999')).toEqual([]);
    expect(storedGroupKeys()).toEqual([ring[0]!.k]);
    expect(() => assertNoMeetingKey({ url: '/api/v1/meetings', body: `{"x":"${ring[0]!.k}"}` })).toThrow(KeyEgressError);
    sessionStorage.setItem(`davra.e2eeg.${CODE}`, '{broken');
    expect(loadGroupKeys(CODE)).toEqual([]);
  });
});
