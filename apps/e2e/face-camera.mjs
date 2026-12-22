// A real face for Chromium's fake camera: the on-device capture guidance (apps/web/src/attendance/face-guide.ts) only takes a frame
// when it sees one face, big enough, turned the way the prompt asks and held still, so a test pattern never gets through.
// fixtures/face/*.jpg (CC BY 4.0, see ATTRIBUTION.md) are played as a looping MJPEG clip (Chromium reads .mjpeg at 30 fps):
// front, right, front, left, each held 1.5 s. A 6 s loop fits in the capture's 9 s per-prompt wait.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const FIXTURES = join(dirname(fileURLToPath(import.meta.url)), 'fixtures', 'face');
const FPS = 30;
const HOLD_S = 1.5;

/** Writes the clip into a private temp folder; returns its path and a cleanup function. */
export async function faceCameraClip() {
  const dir = await mkdtemp(join(tmpdir(), 'davra-e2e-cam-'));
  const pose = Object.fromEntries(await Promise.all(['front', 'left', 'right'].map(async (p) => [p, await readFile(join(FIXTURES, `${p}.jpg`))])));
  const frames = [];
  for (const p of ['front', 'right', 'front', 'left']) for (let i = 0; i < FPS * HOLD_S; i++) frames.push(pose[p]);
  const path = join(dir, 'camera.mjpeg');
  await writeFile(path, Buffer.concat(frames), { flag: 'wx', mode: 0o600 });
  return { path, cleanup: () => rm(dir, { recursive: true, force: true }) };
}
