import { DeleteObjectCommand, GetObjectCommand, HeadBucketCommand, CreateBucketCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { s3ClientOptions } from '../common/timeouts.js';

/** Where attendance objects (encrypted photos and crops) live. Faked in tests; S3AttendanceStore in production. */
export interface AttendanceStore {
  put(key: string, body: Buffer): Promise<void>;
  get(key: string): Promise<Buffer>;
  delete(key: string): Promise<void>;
}

/** The same bucket and credentials as shared files; keys are under attendance/<org>/. */
export class S3AttendanceStore implements AttendanceStore {
  private readonly s3: S3Client;
  private ready = false;

  constructor(o: { endpoint: string; accessKey: string; secretKey: string }, private readonly bucket: string) {
    this.s3 = new S3Client({ endpoint: o.endpoint, region: 'us-east-1', forcePathStyle: true, credentials: { accessKeyId: o.accessKey, secretAccessKey: o.secretKey }, ...s3ClientOptions() });
  }

  private async ensureBucket(): Promise<void> {
    if (this.ready) return;
    try {
      await this.s3.send(new HeadBucketCommand({ Bucket: this.bucket }));
    } catch {
      await this.s3.send(new CreateBucketCommand({ Bucket: this.bucket }));
    }
    this.ready = true;
  }

  async put(key: string, body: Buffer): Promise<void> {
    await this.ensureBucket();
    await this.s3.send(new PutObjectCommand({ Bucket: this.bucket, Key: key, Body: body, ContentType: 'application/octet-stream' }));
  }

  async get(key: string): Promise<Buffer> {
    const r = await this.s3.send(new GetObjectCommand({ Bucket: this.bucket, Key: key }));
    return Buffer.from(await r.Body!.transformToByteArray());
  }

  async delete(key: string): Promise<void> {
    await this.s3.send(new DeleteObjectCommand({ Bucket: this.bucket, Key: key }));
  }
}
