// A stand-in for clamd in the browser e2e stack: the real ClamAV needs ~1.5 GB of RAM and minutes to download its signatures.
// It speaks the part of the clamd protocol the API uses (zINSTREAM, apps/api/src/files/clamav.ts) and finds exactly one
// "virus": the EICAR test string, the antivirus industry's harmless test file. Everything else is clean.
// Run: node apps/e2e/clamd-stub.mjs   (listens on 127.0.0.1:${CLAMD_STUB_PORT:-53310})
import { createServer } from 'node:net';

const PORT = Number(process.env.CLAMD_STUB_PORT ?? 53310);
const EICAR = 'EICAR-STANDARD-ANTIVIRUS-TEST-FILE';
const MAX = 64 * 1024 * 1024;

createServer((socket) => {
  let buf = Buffer.alloc(0);
  let commandDone = false;
  const parts = [];
  let size = 0;
  socket.on('error', () => socket.destroy());
  socket.on('data', (d) => {
    buf = Buffer.concat([buf, d]);
    if (!commandDone) {
      const z = buf.indexOf(0);
      if (z < 0) return;
      if (buf.subarray(0, z).toString() !== 'zINSTREAM') return socket.end('UNKNOWN COMMAND\0');
      commandDone = true;
      buf = buf.subarray(z + 1);
    }
    while (buf.length >= 4) {
      const n = buf.readUInt32BE(0);
      if (n === 0) {
        const data = Buffer.concat(parts).toString('latin1');
        return socket.end(data.includes(EICAR) ? 'stream: Eicar-Signature FOUND\0' : 'stream: OK\0');
      }
      if (buf.length < 4 + n) return;
      size += n;
      if (size > MAX) return socket.end('INSTREAM size limit exceeded. ERROR\0');
      parts.push(buf.subarray(4, 4 + n));
      buf = buf.subarray(4 + n);
    }
  });
}).listen(PORT, '127.0.0.1', () => console.log(`clamd stub on 127.0.0.1:${PORT}`));
