import { signals as defaultWindow, type SignalWindow } from './signals.js';

/**
 * The API's own threshold alerter (docs/monitoring.md, "Mahsulot ogohlantirishlari"). Once a minute it reads the in-memory
 * signal window and sends a Telegram message when a rule starts firing, a reminder while it keeps firing, and a "resolved"
 * message when it stops. Messages hold only counts, shares and reason codes: never a name, an id, an address or an image.
 *
 * Without TELEGRAM_BOT_TOKEN and TELEGRAM_CHAT_ID it still evaluates and writes one JSON log line per change (`"msg":"alert"`).
 */

export type Severity = 'critical' | 'warning';
export interface Finding {
  /** Stable id of the rule (and of the reason, for per-reason rules). */
  key: string;
  severity: Severity;
  /** One line, Uzbek, for the owner. */
  text: string;
}

export interface Thresholds {
  /** Check-in rules look at this many minutes and need at least `checkinMinAttempts` attempts in them. */
  checkinWindowMin: number;
  checkinMinAttempts: number;
  /** A single refusal reason above this share of attempts fires. */
  checkinReasonShare: number;
  /** Accepted share below this fires (critical). */
  checkinMinSuccessShare: number;
  /** Face: share of verify/identify calls that carry pose_mismatch. */
  poseMismatchShare: number;
  faceErrorWindowMin: number;
  faceErrorCount: number;
  faceLatencyWindowMin: number;
  faceLatencyP95Sec: number;
  faceLatencyMinSamples: number;
  http5xxWindowMin: number;
  http5xxMinCount: number;
  http5xxShare: number;
  livekitWindowMin: number;
  livekitErrorCount: number;
}

export const DEFAULT_THRESHOLDS: Thresholds = {
  checkinWindowMin: 15,
  checkinMinAttempts: 10,
  checkinReasonShare: 0.4,
  checkinMinSuccessShare: 0.5,
  poseMismatchShare: 0.4,
  faceErrorWindowMin: 10,
  faceErrorCount: 3,
  faceLatencyWindowMin: 15,
  faceLatencyP95Sec: 8,
  faceLatencyMinSamples: 5,
  http5xxWindowMin: 5,
  http5xxMinCount: 10,
  http5xxShare: 0.05,
  livekitWindowMin: 10,
  livekitErrorCount: 3,
};

/** Refusal codes that mean "the system failed", not "the person did something": a few of them already fire. */
const SYSTEM_CODES: Record<string, string> = {
  face_unavailable: 'yuz xizmati javob bermayapti',
  storage_unavailable: 'fayl ombori (MinIO) ishlamayapti',
  key_unavailable: 'shifrlash kaliti ochilmayapti',
  reference_unreadable: "namuna rasmlar o‘qilmayapti",
  error: 'kutilmagan server xatosi',
};
/** Refusal codes that are normal one by one but mean a bug or a wrong setting when they are a large share. */
const SHARE_CODES: Record<string, string> = {
  face_mismatch: 'yuz mos kelmadi',
  liveness_failed: "jonlilik tekshiruvi (bosh burish) o‘tmadi",
  face_quality: 'rasm sifati past (yuz topilmadi)',
  outside_zone: 'hududdan tashqarida',
  low_accuracy: 'joylashuv aniqligi past',
  ip_not_allowed: 'kompyuter IP manzili ruxsat etilmagan',
  outside_checkin_window: 'davomat vaqtidan tashqarida',
  no_reference_photo: "namuna rasmi yo‘q",
  mock_location: 'soxta joylashuv',
};

const pct = (x: number) => `${Math.round(x * 100)}%`;

export function p95(values: number[]): number {
  if (!values.length) return 0;
  const s = [...values].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.ceil(s.length * 0.95) - 1)]!;
}

/** Pure: the rules that fire right now. */
export function evaluate(w: SignalWindow, t: Thresholds = DEFAULT_THRESHOLDS): Finding[] {
  const out: Finding[] = [];
  const m = t.checkinWindowMin;

  // --- check-in ---
  const attempts = w.count('checkin:attempt', m);
  const refused = w.countsByPrefix('checkin:refused:', m);
  for (const [code, label] of Object.entries(SYSTEM_CODES)) {
    const n = refused.get(code) ?? 0;
    if (n >= 3) out.push({ key: `checkin_system:${code}`, severity: 'critical', text: `Davomatdan o‘tish buzildi: ${label} — so‘nggi ${m} daqiqada ${n} ta urinish shu sababli rad etildi.` });
  }
  if (attempts >= t.checkinMinAttempts) {
    const ok = w.count('checkin:ok', m);
    if (ok / attempts < t.checkinMinSuccessShare) {
      out.push({ key: 'checkin_success_low', severity: 'critical', text: `Davomatdan o‘tish: so‘nggi ${m} daqiqada ${attempts} urinishdan faqat ${ok} tasi o‘tdi (${pct(ok / attempts)}).` });
    }
    for (const [code, label] of Object.entries(SHARE_CODES)) {
      const n = refused.get(code) ?? 0;
      if (n / attempts >= t.checkinReasonShare) {
        out.push({ key: `checkin_reason:${code}`, severity: 'warning', text: `Davomatdan o‘tish: "${label}" sababli rad etish ko‘paydi — ${attempts} urinishdan ${n} tasi (${pct(n / attempts)}), so‘nggi ${m} daqiqa.` });
      }
    }
  }

  // --- face service ---
  const faceCalls = w.count('face:call:verify', m) + w.count('face:call:identify', m);
  const reasons = w.countsByPrefix('face:reason:', m);
  const pose = reasons.get('pose_mismatch') ?? 0;
  if (faceCalls >= t.checkinMinAttempts && pose / faceCalls >= t.poseMismatchShare) {
    out.push({ key: 'face_pose_mismatch', severity: 'critical', text: `Yuz tekshiruvi: bosh holati (chap/o‘ng/yuqori) mos kelmayapti — ${faceCalls} tekshiruvdan ${pose} tasida (${pct(pose / faceCalls)}). Odatda bu xato, odamlar emas.` });
  }
  const spoofMissing = reasons.get('antispoof_unavailable') ?? 0;
  if (spoofMissing > 0) {
    out.push({ key: 'face_antispoof_missing', severity: 'critical', text: `Yuz xizmati: anti-spoof modeli yuklanmagan — har bir davomatdan o‘tish rad etiladi (${spoofMissing} ta, so‘nggi ${m} daqiqa).` });
  }
  const faceErrors = w.count('face:error:verify', t.faceErrorWindowMin) + w.count('face:error:identify', t.faceErrorWindowMin) + w.count('face:error:enroll', t.faceErrorWindowMin);
  if (faceErrors >= t.faceErrorCount) {
    out.push({ key: 'face_errors', severity: 'critical', text: `Yuz xizmati xato qaytaryapti yoki javob bermayapti: so‘nggi ${t.faceErrorWindowMin} daqiqada ${faceErrors} marta.` });
  }
  const lat = w.samples('face:latency', t.faceLatencyWindowMin);
  if (lat.length >= t.faceLatencyMinSamples && p95(lat) > t.faceLatencyP95Sec) {
    out.push({ key: 'face_slow', severity: 'warning', text: `Yuz xizmati sekin: p95 ${p95(lat).toFixed(1)} s (chegara ${t.faceLatencyP95Sec} s), ${lat.length} so‘rov, so‘nggi ${t.faceLatencyWindowMin} daqiqa.` });
  }

  // --- API 5xx ---
  const total = w.count('http:total', t.http5xxWindowMin);
  const e5 = w.count('http:5xx', t.http5xxWindowMin);
  if (e5 >= t.http5xxMinCount && total > 0 && e5 / total >= t.http5xxShare) {
    out.push({ key: 'http_5xx', severity: 'critical', text: `API 5xx xatolari: so‘nggi ${t.http5xxWindowMin} daqiqada ${total} so‘rovdan ${e5} tasi (${pct(e5 / total)}).` });
  }

  // --- media server ---
  const lk = [...w.countsByPrefix('livekit:error:', t.livekitWindowMin).values()].reduce((a, b) => a + b, 0);
  if (lk >= t.livekitErrorCount) {
    out.push({ key: 'livekit_errors', severity: 'critical', text: `Uchrashuvlar: media server (LiveKit) xona ochishda xato — so‘nggi ${t.livekitWindowMin} daqiqada ${lk} marta. Odamlar uchrashuvga kira olmasligi mumkin.` });
  }
  return out;
}

// --- delivery -----------------------------------------------------------------------------------------------------------
export interface Notifier {
  send(text: string): Promise<void>;
}

/** Telegram Bot API sendMessage. The token is only ever in the URL of this one request; it is never logged. */
export class TelegramNotifier implements Notifier {
  constructor(private readonly token: string, private readonly chatId: string, private readonly fetchFn: typeof fetch = fetch, private readonly log: (line: string) => void = (l) => console.log(l)) {}

  async send(text: string): Promise<void> {
    try {
      const res = await this.fetchFn(`https://api.telegram.org/bot${this.token}/sendMessage`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ chat_id: this.chatId, text: text.slice(0, 4000), disable_web_page_preview: true }),
        redirect: 'error',
        signal: AbortSignal.timeout(10_000),
      });
      void res.body?.cancel().catch(() => undefined);
      if (!res.ok) this.log(JSON.stringify({ ts: new Date().toISOString(), level: 'warn', msg: 'alert_delivery_failed', status: res.status }));
    } catch {
      this.log(JSON.stringify({ ts: new Date().toISOString(), level: 'warn', msg: 'alert_delivery_failed', status: 0 }));
    }
  }
}

export interface AlerterOptions {
  site?: string;
  thresholds?: Thresholds;
  intervalMs?: number;
  /** While a rule keeps firing, it is repeated this often. */
  repeatMs?: number;
  now?: () => number;
  log?: (line: string) => void;
}

const ICON: Record<Severity, string> = { critical: '🔴', warning: '🟠' };

export class ThresholdAlerter {
  private active = new Map<string, { finding: Finding; since: number; lastSent: number }>();
  private timer: NodeJS.Timeout | null = null;
  private readonly o: Required<Omit<AlerterOptions, 'thresholds'>> & { thresholds: Thresholds };

  constructor(private readonly notifier: Notifier | null, private readonly window: SignalWindow = defaultWindow, opts: AlerterOptions = {}) {
    this.o = {
      site: opts.site ?? 'SamMeet',
      thresholds: opts.thresholds ?? DEFAULT_THRESHOLDS,
      intervalMs: opts.intervalMs ?? 60_000,
      repeatMs: opts.repeatMs ?? 60 * 60_000,
      now: opts.now ?? Date.now,
      log: opts.log ?? ((l) => console.log(l)),
    };
  }

  start(): void {
    if (this.timer) return;
    this.timer = setInterval(() => void this.tick(), this.o.intervalMs);
    this.timer.unref();
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  /** One evaluation; returns the message it sent (or would send), for tests. */
  async tick(): Promise<string | null> {
    const now = this.o.now();
    const firing = evaluate(this.window, this.o.thresholds);
    const lines: string[] = [];
    const seen = new Set<string>();
    for (const f of firing) {
      seen.add(f.key);
      const prev = this.active.get(f.key);
      if (!prev) {
        this.active.set(f.key, { finding: f, since: now, lastSent: now });
        lines.push(`${ICON[f.severity]} ${f.text}`);
        this.logChange('firing', f);
      } else if (now - prev.lastSent >= this.o.repeatMs) {
        prev.lastSent = now;
        prev.finding = f;
        lines.push(`${ICON[f.severity]} Hali ham davom etyapti (${Math.round((now - prev.since) / 60_000)} daqiqa): ${f.text}`);
      }
    }
    for (const [key, a] of this.active) {
      if (seen.has(key)) continue;
      this.active.delete(key);
      lines.push(`✅ Tiklandi (${Math.round((now - a.since) / 60_000)} daqiqa davom etdi): ${a.finding.text}`);
      this.logChange('resolved', a.finding);
    }
    if (!lines.length) return null;
    const text = `${this.o.site} — ogohlantirish\n\n${lines.join('\n\n')}`;
    if (this.notifier) await this.notifier.send(text);
    return text;
  }

  private logChange(state: 'firing' | 'resolved', f: Finding): void {
    this.o.log(JSON.stringify({ ts: new Date(this.o.now()).toISOString(), level: f.severity === 'critical' && state === 'firing' ? 'error' : 'warn', msg: 'alert', state, key: f.key, severity: f.severity }));
  }
}

const TOKEN_RE = /^\d{5,12}:[A-Za-z0-9_-]{30,}$/;
const CHAT_RE = /^-?\d{1,20}$/;

/** Builds the alerter from configuration: a Telegram notifier only when both values are set and well-formed. */
export function alerterFromConfig(cfg: { TELEGRAM_BOT_TOKEN?: string; TELEGRAM_CHAT_ID?: string; ALERT_SITE_NAME?: string }, fetchFn: typeof fetch = fetch, log: (line: string) => void = (l) => console.log(l)): { alerter: ThresholdAlerter; telegram: boolean } {
  const token = cfg.TELEGRAM_BOT_TOKEN?.trim() ?? '';
  const chat = cfg.TELEGRAM_CHAT_ID?.trim() ?? '';
  const ok = TOKEN_RE.test(token) && CHAT_RE.test(chat);
  if ((token || chat) && !ok) log(JSON.stringify({ ts: new Date().toISOString(), level: 'warn', msg: 'alert_telegram_config_invalid' }));
  const notifier = ok ? new TelegramNotifier(token, chat, fetchFn, log) : null;
  return { alerter: new ThresholdAlerter(notifier, defaultWindow, { site: cfg.ALERT_SITE_NAME?.trim() || 'SamMeet', log }), telegram: ok };
}
