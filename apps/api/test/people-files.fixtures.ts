import type { Details } from '../src/attendance/people-files.schema.js';

/** A ZIP file with these empty entries. */
export function zipOf(names: string[]): Buffer {
  const local = names.map((n) => {
    const h = Buffer.alloc(30);
    h.writeUInt32LE(0x04034b50, 0);
    h.writeUInt16LE(n.length, 26);
    return Buffer.concat([h, Buffer.from(n)]);
  });
  const central = names.map((n) => {
    const h = Buffer.alloc(46);
    h.writeUInt32LE(0x02014b50, 0);
    h.writeUInt16LE(n.length, 28);
    return Buffer.concat([h, Buffer.from(n)]);
  });
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(names.length, 8);
  end.writeUInt16LE(names.length, 10);
  end.writeUInt32LE(Buffer.concat(central).length, 12);
  end.writeUInt32LE(Buffer.concat(local).length, 16);
  return Buffer.concat([...local, ...central, end]);
}

export const emptyDetails: Details = {
  lastName: '', firstName: '', middleName: '', birthDate: '', birthPlace: '', gender: '', nationality: '', citizenship: '',
  partyMembership: '', position: '', education: '', graduated: '', speciality: '', degree: '', academicTitle: '', languages: '', awards: '', elected: '', militaryService: '',
  passportNumber: '', passportIssuedBy: '', passportIssuedOn: '', passportExpiresOn: '', pinfl: '', tin: '', address: '', livingAddress: '', phone: '', phone2: '', personalEmail: '', maritalStatus: '',
  bankAccount: '', note: '', work: [], relatives: [],
};
