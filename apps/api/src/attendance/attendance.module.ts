import { Inject, type OnApplicationBootstrap, type OnApplicationShutdown, type Provider } from '@nestjs/common';
import type { Pool } from 'pg';
import { POOL } from '../auth/auth.guard.js';
import { loadConfig, type Config } from '../config.js';
import { scanBuffer } from '../files/clamav.js';
import { masterKeyFrom } from '../files/crypto.js';
import { KeyResolver } from '../byok/key-resolver.js';
import { RateLimitService } from '../rate-limit/service.js';
import { ATTENDANCE, AttendanceController } from './attendance.controller.js';
import { AttendanceService } from './attendance.service.js';
import { BALANCES, BalancesController } from './balances.controller.js';
import { BalancesService } from './balances.service.js';
import { CHECKIN, CLIENT_IP, CheckinController } from './checkin.controller.js';
import { CheckinService } from './checkin.service.js';
import { FaceClient } from './face-client.js';
import { KIOSK, KioskController } from './kiosk.controller.js';
import { KioskService } from './kiosk.service.js';
import { S3AttendanceStore } from './store.js';
import { HR, HrController } from './hr.controller.js';
import { HrService } from './hr.service.js';
import { HR_SETTINGS, HrSettingsController } from './hr-settings.controller.js';
import { HrSettingsService } from './hr-settings.service.js';
import { ORDER_TEMPLATES, OrderTemplatesController } from './order-templates.controller.js';
import { OrderTemplatesService } from './order-templates.service.js';
import { ORDERS, OrdersController } from './orders.controller.js';
import { OrdersService } from './orders.service.js';
import { PEOPLE_FILES, PeopleFilesController } from './people-files.controller.js';
import { PeopleFilesService } from './people-files.service.js';
import { RECORDS, RecordsController } from './records.controller.js';
import { RecordsService } from './records.service.js';
import { SHIFTS, ShiftsController } from './shifts.controller.js';
import { ShiftsService } from './shifts.service.js';
import { RosterNoticesJob } from './roster-notices.job.js';
import { SWAPS, SwapsController } from './swaps.controller.js';
import { SwapsService } from './swaps.service.js';
import { CropRetentionJob } from './crop-retention.job.js';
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

export function createKioskService(pool: Pool, cfg: Config, rate: RateLimitService): KioskService {
  return new KioskService(pool, {
    faces: new FaceClient(cfg.FACE_SERVICE_URL, cfg.FACE_SERVICE_TOKEN),
    storage: storageFrom(pool, cfg),
    limiter: rate.limiter({ name: 'att-kiosk', max: 30, windowMs: 60_000 }),
    challengeLimiter: rate.limiter({ name: 'att-kiosk-challenge', max: 60, windowMs: 60_000 }),
    pairLimiter: rate.limiter({ name: 'att-kiosk-pair', max: 10, windowMs: 60_000 }),
  });
}

/** Personal details and documents: the same storage and keys as the photos, the same antivirus as files shared in a meeting. */
export function createPeopleFilesService(pool: Pool, cfg: Config): PeopleFilesService {
  const { CLAMAV_HOST: host, CLAMAV_PORT: port } = cfg;
  return new PeopleFilesService(pool, { storage: storageFrom(pool, cfg), scan: host ? (data) => scanBuffer(data, host, port) : null });
}

export const ROSTER_NOTICES_JOB = Symbol('ROSTER_NOTICES_JOB');

/** Starts the turning of roster changes into employee notices with the application (off when background jobs are off). */
export class RosterNoticesLifecycle implements OnApplicationBootstrap, OnApplicationShutdown {
  constructor(@Inject(ROSTER_NOTICES_JOB) private readonly job: RosterNoticesJob) {}
  onApplicationBootstrap(): void {
    if (process.env['PRIVACY_BACKGROUND_JOBS'] === '0' || process.env['SIGNUP_BACKGROUND_JOBS'] === '0') return;
    this.job.start();
  }
  onApplicationShutdown(): void {
    this.job.stop();
  }
}

export const CROP_RETENTION_JOB = Symbol('CROP_RETENTION_JOB');

/** Starts the hourly check-in photo retention (photo_retention_days) with the application (off when background jobs are off). */
export class CropRetentionLifecycle implements OnApplicationBootstrap, OnApplicationShutdown {
  constructor(@Inject(CROP_RETENTION_JOB) private readonly job: CropRetentionJob) {}
  onApplicationBootstrap(): void {
    if (process.env['PRIVACY_BACKGROUND_JOBS'] === '0' || process.env['SIGNUP_BACKGROUND_JOBS'] === '0') return;
    this.job.start();
  }
  onApplicationShutdown(): void {
    this.job.stop();
  }
}

export const attendanceControllers = [AttendanceController, CheckinController, KioskController, HrController, HrSettingsController, OrderTemplatesController, OrdersController, PeopleFilesController, RecordsController, TimesheetController, ShiftsController, SwapsController, BalancesController];
export const attendanceProviders: Provider[] = [
  { provide: ATTENDANCE, useFactory: (pool: Pool) => createAttendanceService(pool, loadConfig()), inject: [POOL] },
  { provide: CHECKIN, useFactory: (pool: Pool, rate: RateLimitService) => createCheckinService(pool, loadConfig(), rate), inject: [POOL, RateLimitService] },
  { provide: KIOSK, useFactory: (pool: Pool, rate: RateLimitService) => createKioskService(pool, loadConfig(), rate), inject: [POOL, RateLimitService] },
  { provide: SHIFTS, useFactory: (pool: Pool) => new ShiftsService(pool), inject: [POOL] },
  { provide: BALANCES, useFactory: (pool: Pool) => new BalancesService(pool), inject: [POOL] },
  { provide: RECORDS, useFactory: (pool: Pool) => new RecordsService(pool, storageFrom(pool, loadConfig())), inject: [POOL] },
  { provide: HR, useFactory: (pool: Pool) => new HrService(pool), inject: [POOL] },
  { provide: HR_SETTINGS, useFactory: (pool: Pool) => new HrSettingsService(pool), inject: [POOL] },
  { provide: ORDER_TEMPLATES, useFactory: (pool: Pool) => new OrderTemplatesService(pool), inject: [POOL] },
  { provide: ORDERS, useFactory: (pool: Pool) => new OrdersService(pool), inject: [POOL] },
  { provide: PEOPLE_FILES, useFactory: (pool: Pool) => createPeopleFilesService(pool, loadConfig()), inject: [POOL] },
  { provide: SWAPS, useFactory: (pool: Pool) => new SwapsService(pool), inject: [POOL] },
  { provide: ROSTER_NOTICES_JOB, useFactory: (pool: Pool) => new RosterNoticesJob(pool), inject: [POOL] },
  RosterNoticesLifecycle,
  { provide: CROP_RETENTION_JOB, useFactory: (pool: Pool) => new CropRetentionJob(pool, { store: storageFrom(pool, loadConfig())?.store ?? null }), inject: [POOL] },
  CropRetentionLifecycle,
  { provide: CLIENT_IP, useFactory: (rate: RateLimitService) => (req: Parameters<RateLimitService['clientIp']>[0]) => rate.clientIp(req), inject: [RateLimitService] },
];
