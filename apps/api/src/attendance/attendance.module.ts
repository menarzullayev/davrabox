import type { Provider } from '@nestjs/common';
import type { Pool } from 'pg';
import { POOL } from '../auth/auth.guard.js';
import { loadConfig, type Config } from '../config.js';
import { masterKeyFrom } from '../files/crypto.js';
import { KeyResolver } from '../byok/key-resolver.js';
import { RateLimitService } from '../rate-limit/service.js';
import { ATTENDANCE, AttendanceController } from './attendance.controller.js';
import { AttendanceService } from './attendance.service.js';
import { CHECKIN, CLIENT_IP, CheckinController } from './checkin.controller.js';
import { CheckinService } from './checkin.service.js';
import { FaceClient } from './face-client.js';
import { S3AttendanceStore } from './store.js';
import { TimesheetController } from './timesheet.controller.js';

function storageFrom(pool: Pool, cfg: Config) {
  if (!cfg.S3_ENDPOINT || !cfg.S3_ACCESS_KEY || !cfg.S3_SECRET_KEY || !cfg.FILE_MASTER_KEY) return null;
  const master = masterKeyFrom(cfg.FILE_MASTER_KEY);
  const { S3_ACCESS_KEY: accessKey, S3_SECRET_KEY: secretKey } = cfg;
  return {
    keys: new KeyResolver(pool, master, { allowPrivate: cfg.BYOK_ALLOW_PRIVATE_VAULT }),
    store: new S3AttendanceStore({ endpoint: cfg.S3_ENDPOINT, accessKey, secretKey }, cfg.S3_BUCKET),
  };
}

/** Photos share the file-sharing object storage and FILE_MASTER_KEY (and the organization's BYOK key); the face service is separate. */
export function createAttendanceService(pool: Pool, cfg: Config): AttendanceService {
  return new AttendanceService(pool, { faces: new FaceClient(cfg.FACE_SERVICE_URL, cfg.FACE_SERVICE_TOKEN), storage: storageFrom(pool, cfg) });
}

export function createCheckinService(pool: Pool, cfg: Config, rate: RateLimitService): CheckinService {
  return new CheckinService(pool, {
    faces: new FaceClient(cfg.FACE_SERVICE_URL, cfg.FACE_SERVICE_TOKEN),
    storage: storageFrom(pool, cfg),
    limiter: rate.limiter({ name: 'att-checkin', max: 10, windowMs: 60_000 }),
    challengeLimiter: rate.limiter({ name: 'att-challenge', max: 20, windowMs: 60_000 }),
  });
}

export const attendanceControllers = [AttendanceController, CheckinController, TimesheetController];
export const attendanceProviders: Provider[] = [
  { provide: ATTENDANCE, useFactory: (pool: Pool) => createAttendanceService(pool, loadConfig()), inject: [POOL] },
  { provide: CHECKIN, useFactory: (pool: Pool, rate: RateLimitService) => createCheckinService(pool, loadConfig(), rate), inject: [POOL, RateLimitService] },
  { provide: CLIENT_IP, useFactory: (rate: RateLimitService) => (req: Parameters<RateLimitService['clientIp']>[0]) => rate.clientIp(req), inject: [RateLimitService] },
];
