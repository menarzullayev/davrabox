// A stand-in for the FACE service (apps/face) in the browser e2e stack, on loopback only. The real service needs ONNX models and
// a live person turning their head on a random challenge, which a fake camera cannot do; the face models are tested in
// apps/face (pytest). This stub keeps the real HTTP contract (bearer token, /v1/enroll, /v1/verify, the answer shapes) so the
// API, its storage of sealed reference embeddings and the browser capture are exercised end to end:
//   - enroll: the embedding is derived from the photo bytes (512 values exactly representable as float32);
//   - verify: accepts only if every reference is an embedding this stub issued (so the API really stored, sealed and reopened
//     the enrolled reference), every frame is a JPEG or PNG, and there is one frame per challenge item starting with "front".
//   - identify (the office kiosk, 1:N): decided by the test through POST /__e2e/mode {"identify": ...} (no token, loopback):
//     "unknown" (the default) matches nobody; "last" matches the person whose gallery holds the last enrolled embedding;
//     "confirm" offers that person (and one other, if any) as "not sure", so the kiosk asks who it is.
// GET /stats (no token, loopback) counts the calls, so a suite can tell that a check-in really asked for a face decision.
//   FACE_SERVICE_TOKEN=... FACE_STUB_PORT=58090 node apps/e2e/face-stub.mjs
import { createHash, timingSafeEqual } from 'node:crypto';
import { createServer } from 'node:http';

const TOKEN = process.env.FACE_SERVICE_TOKEN;
if (!TOKEN || TOKEN.length < 8) throw new Error('FACE_SERVICE_TOKEN is required');
const PORT = Number(process.env.FACE_STUB_PORT ?? 58090);
const MAX_BODY = 6 * 1024 * 1024;

const issued = new Set();
let lastIssued = null;
let identifyMode = 'unknown';
const stats = { enroll: 0, verify: 0, accepted: 0, rejected: 0, identify: 0 };

/** 512 values in [-1, 1) with 7 fraction bits: they survive the API's Float32Array round trip unchanged. */
export function embeddingOf(image) {
  const out = [];
  for (let i = 0; out.length < 512; i++) {
    for (const b of createHash('sha256').update(image).update(String(i)).digest()) if (out.length < 512) out.push((b - 128) / 128);
  }
  return out;
}
const keyOf = (v) => v.join(',');

export function imageKind(b) {
  if (b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'jpeg';
  if (b.length > 8 && b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'png';
  return null;
}

/** The bearer token, compared in constant time (as hashes, so the lengths always match). */
const digest = (v) => createHash('sha256').update(String(v ?? '')).digest();
const authorized = (req) => timingSafeEqual(digest(req.headers.authorization), digest(`Bearer ${TOKEN}`));

/** The kiosk's 1:N answer, as the test asked for it (see the mode above). */
function identifyAnswer(body) {
  stats.identify++;
  const gallery = Array.isArray(body.gallery) ? body.gallery : [];
  const frames = Array.isArray(body.frames) ? body.frames : [];
  const perFrame = frames.map(() => ({ score: 0.9 }));
  const live = { liveness: { active: true, reasons: [] }, antiSpoof: { live: true, score: 0.99 } };
  const hit = lastIssued && gallery.find((g) => Array.isArray(g.embeddings) && g.embeddings.some((e) => Array.isArray(e) && keyOf(e.map(Number)) === lastIssued));
  if (identifyMode === 'unknown' || !hit) return { decision: 'reject', match: null, second: null, perFrame, ...live, reasons: ['frame0:no_match'] };
  if (identifyMode === 'confirm') {
    const other = gallery.find((g) => g.id !== hit.id);
    return { decision: 'confirm', match: { id: hit.id, score: 0.62 }, second: other ? { id: other.id, score: 0.6 } : null, perFrame, ...live, reasons: ['margin_small'] };
  }
  return { decision: 'accept', match: { id: hit.id, score: 0.91 }, second: null, perFrame, ...live, reasons: [] };
}

function send(res, status, body) {
  res.writeHead(status, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(body));
}

async function readJson(req) {
  const chunks = [];
  let n = 0;
  for await (const c of req) {
    n += c.length;
    if (n > MAX_BODY) return { tooLarge: true };
    chunks.push(c);
  }
  try {
    return { body: JSON.parse(Buffer.concat(chunks).toString('utf8')) };
  } catch {
    return { body: null };
  }
}

const server = createServer(async (req, res) => {
  if (req.method === 'GET' && req.url === '/healthz') return send(res, 200, { ok: true, stub: true });
  if (req.method === 'GET' && req.url === '/stats') return send(res, 200, stats);
  if (req.method !== 'POST') return send(res, 404, { error: 'not_found' });
  if (req.url === '/__e2e/mode') {
    const { body } = await readJson(req);
    if (!['last', 'confirm', 'unknown'].includes(body?.identify)) return send(res, 400, { error: 'mode' });
    identifyMode = body.identify;
    return send(res, 200, { identify: identifyMode });
  }
  if (!authorized(req)) return send(res, 401, { error: 'unauthorized' });
  const { body, tooLarge } = await readJson(req);
  if (tooLarge) return send(res, 413, { error: 'too_large' });
  if (!body) return send(res, 422, { error: 'invalid_input' });

  if (req.url === '/v1/enroll') {
    stats.enroll++;
    const image = typeof body.image === 'string' ? Buffer.from(body.image, 'base64') : null;
    if (!image || !imageKind(image)) return send(res, 422, { reason: 'low_quality' });
    const embedding = embeddingOf(image);
    issued.add(keyOf(embedding));
    lastIssued = keyOf(embedding);
    return send(res, 200, { embedding, quality: 0.9, bbox: [10, 10, 100, 100] });
  }

  if (req.url === '/v1/verify') {
    stats.verify++;
    const { frames, challenge, references } = body;
    const okShape = Array.isArray(frames) && Array.isArray(challenge) && Array.isArray(references) && frames.length >= 2 && frames.length === challenge.length && references.length >= 1;
    if (!okShape || challenge[0] !== 'front') return send(res, 422, { error: 'invalid_input' });
    const reasons = [];
    frames.forEach((f, i) => {
      if (typeof f !== 'string' || !imageKind(Buffer.from(f, 'base64'))) reasons.push(`frame${i}:no_face`);
    });
    const match = references.every((r) => Array.isArray(r) && r.length === 512 && issued.has(keyOf(r.map(Number))));
    if (!match) reasons.push('frame0:no_match');
    const accept = reasons.length === 0;
    stats[accept ? 'accepted' : 'rejected']++;
    return send(res, 200, {
      decision: accept ? 'accept' : 'reject',
      match,
      score: match ? 0.9 : 0.1,
      perFrame: frames.map(() => ({ score: match ? 0.9 : 0.1 })),
      liveness: { active: accept, reasons: [] },
      antiSpoof: { live: true, score: 0.99 },
      reasons,
    });
  }

  if (req.url === '/v1/identify') return send(res, 200, identifyAnswer(body));
  return send(res, 404, { error: 'not_found' });
});

server.listen(PORT, '127.0.0.1', () => console.log(`face stub on http://127.0.0.1:${PORT}`));
