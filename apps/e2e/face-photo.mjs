// An enrolment photo made at run time, so no binary lives in the repository (the e2e face stub accepts any image).
import { writeFile } from 'node:fs/promises';
import { crc32, deflateSync } from 'node:zlib';

const W = 640;
const H = 480;
/** A light oval "face" on a mid-grey background: bright enough for the capture's luma check (50..215). */
const lumaAt = (x, y) => (((x - W / 2) / 150) ** 2 + ((y - H / 2) / 190) ** 2 <= 1 ? 175 : 110);

/** A light oval on grey as a PNG (greyscale, 8 bit): the enrolment photo (the e2e face stub accepts any image). */
export async function writePng(path) {
  const chunk = (type, data) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length);
    const td = Buffer.concat([Buffer.from(type), data]);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(td) >>> 0);
    return Buffer.concat([len, td, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(W, 0);
  ihdr.writeUInt32BE(H, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 0; // greyscale
  const raw = Buffer.alloc((W + 1) * H);
  for (let r = 0; r < H; r++) for (let c = 0; c < W; c++) raw[r * (W + 1) + 1 + c] = lumaAt(c, r);
  await writeFile(path, Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]), { flag: 'wx', mode: 0o600 });
}
