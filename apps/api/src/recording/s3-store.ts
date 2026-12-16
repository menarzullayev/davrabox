import { s3ClientOptions } from '../common/timeouts.js';
import type { Readable } from 'node:stream';
import { DeleteObjectCommand, GetObjectCommand, S3Client } from '@aws-sdk/client-s3';
import type { ObjectStore } from './recording.service.js';

/** The recordings bucket, read and emptied only (the server writes no new recordings). */
export class S3Store implements ObjectStore {
  private readonly s3: S3Client;

  constructor(o: { endpoint: string; accessKey: string; secretKey: string; region: string }, private readonly bucket: string) {
    this.s3 = new S3Client({ endpoint: o.endpoint, region: o.region, forcePathStyle: true, credentials: { accessKeyId: o.accessKey, secretAccessKey: o.secretKey }, ...s3ClientOptions() });
  }

  async get(key: string): Promise<Readable> {
    const r = await this.s3.send(new GetObjectCommand({ Bucket: this.bucket, Key: key }));
    return r.Body as Readable;
  }

  async delete(key: string): Promise<void> {
    await this.s3.send(new DeleteObjectCommand({ Bucket: this.bucket, Key: key }));
  }
}
