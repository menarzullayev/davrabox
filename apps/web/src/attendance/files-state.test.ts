import { describe, expect, it } from 'vitest';
import { fullDetails, type PeopleFilesItem } from './filesApi';
import { badDate, dmy, duesOf, expiryOf, FILE_FILTER, fileRows, mergeDetails, parseDmy, tidy } from './files-state';

const today = '2026-12-25';
const item = (name: string, documents: PeopleFilesItem['documents']): PeopleFilesItem => ({ employeeId: name, userId: null, name, department: null, position: null, active: true, hasDetails: false, documents });

describe('what is missing and what expires', () => {
  it('a document is good through its last day; "soon" is 30 days', () => {
    expect([expiryOf('2026-12-24', today), expiryOf('2026-12-25', today), expiryOf('2027-01-24', today), expiryOf('2027-01-25', today)]).toEqual(['expired', 'soon', 'soon', 'ok']);
  });
  it('a newer passport takes the place of the old one, certificates count each', () => {
    expect(duesOf([{ kind: 'passport', expiresOn: '2020-01-01' }, { kind: 'passport', expiresOn: '2030-01-01' }, { kind: 'photo', expiresOn: null }], today)).toEqual([{ kind: 'passport', date: '2030-01-01', state: 'ok' }]);
    expect(duesOf([{ kind: 'certificate', expiresOn: '2030-01-01' }, { kind: 'certificate', expiresOn: '2020-01-01' }], today).map((d) => d.state)).toEqual(['expired', 'ok']);
  });
  it('an expired required document is not complete, an expired optional one is; signed orders are never missing', () => {
    const rows = fileRows([item('a', [{ kind: 'passport', expiresOn: '2020-01-01' }]), item('b', [{ kind: 'passport', expiresOn: null }, { kind: 'certificate', expiresOn: '2020-01-01' }]), item('c', [])], ['passport', 'signedOrder'], today);
    const names = (f: keyof typeof FILE_FILTER) => rows.filter(FILE_FILTER[f]).map((r) => r.name);
    expect(names('complete')).toEqual(['b']);
    expect(names('missing')).toEqual(['c']);
    expect(names('expiring')).toEqual(['a', 'b']);
  });
});

describe('typed dates', () => {
  it('reads the usual ways to write a day and refuses one that does not exist', () => {
    expect(['31.12.1990', '1/2/1990', '1990-12-31', ' 05.06.2001 '].map(parseDmy)).toEqual(['1990-12-31', '1990-02-01', '1990-12-31', '2001-06-05']);
    expect(['31.02.1990', '01.01.0199', '1990', 'abc', ''].map(parseDmy)).toEqual([null, null, null, null, null]);
    expect(['', '1990-12-31', '31.02.1990', '31.12'].map(badDate)).toEqual([false, false, true, true]);
    expect([dmy('1990-12-31'), dmy('31.1')]).toEqual(['31.12.1990', '31.1']);
  });
});

describe('two administrators', () => {
  it("mine stays, theirs comes in, and what both changed is named", () => {
    const base = fullDetails({ phone: '1', address: 'A', position: 'P' });
    const { merged, clashes } = mergeDetails(base, { ...base, phone: '2', address: 'B' }, { ...base, address: 'C', position: 'Q' });
    expect([merged.phone, merged.address, merged.position]).toEqual(['2', 'B', 'Q']);
    expect(clashes).toEqual(['address']);
  });
  it('blank rows and outer spaces are not stored', () => {
    const d = tidy(fullDetails({ phone: ' 1 ', work: [{ from: '', to: ' ', place: '' }, { from: '2019', to: '', place: ' X ' }] }));
    expect(d.phone).toBe('1');
    expect(d.work).toEqual([{ from: '2019', to: '', place: 'X' }]);
  });
});
