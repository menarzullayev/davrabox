import type { Provider } from '@nestjs/common';
import type { Pool } from 'pg';
import { POOL } from '../auth/auth.guard.js';
import { loadConfig, type Config } from '../config.js';
import { masterKeyFrom } from '../files/crypto.js';
import { RECORDING, RecordingController } from './recording.controller.js';
import { RecordingService } from './recording.service.js';
import { S3Store } from './s3-store.js';
import { KeyResolver } from '../byok/key-resolver.js';

/**
 * Builds the service for the recordings the server stored before recordings moved to the browser. It needs only the object
 * storage and FILE_MASTER_KEY (the same settings uploaded files use); without them the list says so and the rest answers 503.
 */
export function createRecordingService(pool: Pool, cfg: Config): RecordingService {
  if (!cfg.S3_ENDPOINT || !cfg.S3_ACCESS_KEY || !cfg.S3_SECRET_KEY || !cfg.FILE_MASTER_KEY) return new RecordingService(pool, null);
  const master = masterKeyFrom(cfg.FILE_MASTER_KEY);
  return new RecordingService(pool, {
    master,
    keys: new KeyResolver(pool, master, { allowPrivate: cfg.BYOK_ALLOW_PRIVATE_VAULT }),
    store: new S3Store({ endpoint: cfg.S3_ENDPOINT, accessKey: cfg.S3_ACCESS_KEY, secretKey: cfg.S3_SECRET_KEY, region: cfg.RECORDING_S3_REGION }, cfg.RECORDING_BUCKET),
  });
}

/** Added to AppModule with one spread each (see app.module.ts). Needs the shared POOL provider. */
export const recordingControllers = [RecordingController];
export const recordingProviders: Provider[] = [{ provide: RECORDING, useFactory: (pool: Pool) => createRecordingService(pool, loadConfig()), inject: [POOL] }];
