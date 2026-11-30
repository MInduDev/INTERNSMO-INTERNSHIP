import { Injectable, OnModuleDestroy, ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { DeleteObjectCommand, GetObjectCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { Readable } from 'node:stream';

export const CLINICAL_OBJECT_STORAGE = Symbol('CLINICAL_OBJECT_STORAGE');

export interface ClinicalObjectStorage {
  put(key: string, buffer: Buffer, contentType: string): Promise<void>;
  get(key: string): Promise<Readable>;
  remove(key: string): Promise<void>;
}

@Injectable()
export class InMemoryClinicalObjectStorage implements ClinicalObjectStorage, OnModuleDestroy {
  private readonly objects = new Map<string, Buffer>();

  async put(key: string, buffer: Buffer): Promise<void> {
    this.objects.set(key, Buffer.from(buffer));
  }

  async get(key: string): Promise<Readable> {
    const buffer = this.objects.get(key);
    if (!buffer) throw new ServiceUnavailableException({ code: 'OBJECT_STORAGE_READ_FAILED', message: 'Test object was not found' });
    return Readable.from(buffer);
  }

  async remove(key: string): Promise<void> {
    this.objects.delete(key);
  }

  onModuleDestroy(): void {
    this.objects.clear();
  }
}

@Injectable()
export class S3ClinicalObjectStorage implements ClinicalObjectStorage, OnModuleDestroy {
  private readonly client: S3Client;
  private readonly bucket?: string;

  constructor(config: ConfigService) {
    this.bucket = config.get<string>('S3_BUCKET');
    const accessKeyId = config.get<string>('S3_ACCESS_KEY_ID');
    const secretAccessKey = config.get<string>('S3_SECRET_ACCESS_KEY');
    if (!!accessKeyId !== !!secretAccessKey) throw new Error('S3_ACCESS_KEY_ID and S3_SECRET_ACCESS_KEY must be configured together');
    const endpoint = config.get<string>('S3_ENDPOINT');
    this.client = new S3Client({
      region: config.get<string>('S3_REGION') ?? 'us-east-1',
      forcePathStyle: true,
      ...(endpoint ? { endpoint } : {}),
      ...(accessKeyId && secretAccessKey ? { credentials: { accessKeyId, secretAccessKey } } : {}),
    });
  }

  async put(key: string, buffer: Buffer, contentType: string): Promise<void> {
    const bucket = this.requireBucket();
    await this.client.send(new PutObjectCommand({
      Bucket: bucket,
      Key: key,
      Body: buffer,
      ContentLength: buffer.length,
      ContentType: contentType,
      ServerSideEncryption: 'AES256',
    }));
  }

  async get(key: string): Promise<Readable> {
    const result = await this.client.send(new GetObjectCommand({ Bucket: this.requireBucket(), Key: key }));
    if (!result.Body || typeof result.Body !== 'object' || !('pipe' in result.Body)) {
      throw new ServiceUnavailableException({ code: 'OBJECT_STORAGE_READ_FAILED', message: 'Private attachment storage returned no readable stream' });
    }
    return result.Body as Readable;
  }

  async remove(key: string): Promise<void> {
    await this.client.send(new DeleteObjectCommand({ Bucket: this.requireBucket(), Key: key }));
  }

  onModuleDestroy(): void {
    this.client.destroy();
  }

  private requireBucket(): string {
    if (!this.bucket) {
      throw new ServiceUnavailableException({ code: 'OBJECT_STORAGE_NOT_CONFIGURED', message: 'Private S3-compatible attachment storage is not configured' });
    }
    return this.bucket;
  }
}
