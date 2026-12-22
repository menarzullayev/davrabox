import { Inject, type OnApplicationBootstrap, type OnApplicationShutdown, type Provider } from '@nestjs/common';
import type { Pool } from 'pg';
import { POOL } from '../auth/auth.guard.js';
import { loadConfig } from '../config.js';
import { verifyWith } from '../attendance/face-client.js';
import { alerterFromConfig, type ThresholdAlerter } from './alerter.js';
import { CHECKIN_PROBE, CheckinProbe } from './checkin-probe.js';
import { CheckinProbeController } from './checkin-probe.controller.js';

export const ALERTER = Symbol('ALERTER');

/** Starts the threshold alerter with the application and stops it on shutdown (docs/monitoring.md). */
export class AlerterLifecycle implements OnApplicationBootstrap, OnApplicationShutdown {
  constructor(@Inject(ALERTER) private readonly alerter: ThresholdAlerter) {}
  onApplicationBootstrap(): void {
    if (process.env['ALERTER_ENABLED'] === '0') return;
    this.alerter.start();
  }
  onApplicationShutdown(): void {
    this.alerter.stop();
  }
}

export const monitoringControllers = [CheckinProbeController];
export const monitoringProviders: Provider[] = [
  {
    provide: CHECKIN_PROBE,
    useFactory: (pool: Pool) => {
      const cfg = loadConfig();
      // The probe calls the face service directly (not through FaceClient), so its synthetic "no face" answers never count
      // as product signals.
      const faces = { configured: Boolean(cfg.FACE_SERVICE_URL && cfg.FACE_SERVICE_TOKEN), verify: (i: Parameters<typeof verifyWith>[3]) => verifyWith(cfg.FACE_SERVICE_URL, cfg.FACE_SERVICE_TOKEN, fetch, i) };
      const storage = Boolean(cfg.S3_ENDPOINT && cfg.S3_ACCESS_KEY && cfg.S3_SECRET_KEY && cfg.FILE_MASTER_KEY);
      return new CheckinProbe(pool, faces, storage, cfg.SYNTHETIC_PROBE_TOKEN);
    },
    inject: [POOL],
  },
  { provide: ALERTER, useFactory: () => alerterFromConfig(loadConfig()).alerter },
  AlerterLifecycle,
];
