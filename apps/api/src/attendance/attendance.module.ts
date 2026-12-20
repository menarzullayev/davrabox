import type { Provider } from '@nestjs/common';
import type { Pool } from 'pg';
import { POOL } from '../auth/auth.guard.js';
import { loadConfig, type Config } from '../config.js';
import { masterKeyFrom } from '../files/crypto.js';
import { KeyResolver } from '../byok/key-resolver.js';
import { ATTENDANCE, AttendanceController } from './attendance.controller.js';
import { AttendanceService } from './attendance.service.js';
import { FaceClient } from './face-client.js';
import { S3AttendanceStore } from './store.js';

/** Photos share the file-sharing object storage and FILE_MASTER_KEY (and the organization's BYOK key); the face service is separate. */
export function createAttendanceService(pool: Pool, cfg: Config): AttendanceService {
  const faces = new FaceClient(cfg.FACE_SERVICE_URL, cfg.FACE_SERVICE_TOKEN);
  if (!cfg.S3_ENDPOINT || !cfg.S3_ACCESS_KEY || !cfg.S3_SECRET_KEY || !cfg.FILE_MASTER_KEY) return new AttendanceService(pool, { faces, storage: null });
  const master = masterKeyFrom(cfg.FILE_MASTER_KEY);
  const { S3_ACCESS_KEY: accessKey, S3_SECRET_KEY: secretKey } = cfg;
  return new AttendanceService(pool, {
    faces,
    storage: {
      keys: new KeyResolver(pool, master, { allowPrivate: cfg.BYOK_ALLOW_PRIVATE_VAULT }),
      store: new S3AttendanceStore({ endpoint: cfg.S3_ENDPOINT, accessKey, secretKey }, cfg.S3_BUCKET),
    },
  });
}

export const attendanceControllers = [AttendanceController];
export const attendanceProviders: Provider[] = [{ provide: ATTENDANCE, useFactory: (pool: Pool) => createAttendanceService(pool, loadConfig()), inject: [POOL] }];
