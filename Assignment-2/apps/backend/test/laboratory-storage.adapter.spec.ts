import { ConfigService } from '@nestjs/config';
import { DeleteObjectCommand, GetObjectCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { Readable } from 'node:stream';
import { S3ClinicalObjectStorage } from '../src/modules/medical-records/clinical-object-storage';

describe('S3ClinicalObjectStorage for laboratory reports', () => {
  afterEach(() => jest.restoreAllMocks());

  it('uses private bucket commands for upload, retrieval and removal without making a network request', async () => {
    const stream = Readable.from([Buffer.from('%PDF-1.7\n%%EOF')]);
    const send = jest.spyOn(S3Client.prototype, 'send')
      .mockResolvedValueOnce({} as never)
      .mockResolvedValueOnce({ Body: stream } as never)
      .mockResolvedValueOnce({} as never);
    const config = {
      get: (name: string) => ({
        S3_BUCKET: 'private-test-bucket',
        S3_REGION: 'us-east-1',
      }[name]),
    } as ConfigService;
    const storage = new S3ClinicalObjectStorage(config);

    await storage.put('lab-reports/hospital/result/file.pdf', Buffer.from('%PDF-1.7\n%%EOF'), 'application/pdf');
    await expect(storage.get('lab-reports/hospital/result/file.pdf')).resolves.toBe(stream);
    await storage.remove('lab-reports/hospital/result/file.pdf');

    expect(send).toHaveBeenCalledTimes(3);
    expect(send.mock.calls[0][0]).toBeInstanceOf(PutObjectCommand);
    expect(send.mock.calls[1][0]).toBeInstanceOf(GetObjectCommand);
    expect(send.mock.calls[2][0]).toBeInstanceOf(DeleteObjectCommand);
    expect(send.mock.calls[0][0].input).toMatchObject({
      Bucket: 'private-test-bucket',
      Key: 'lab-reports/hospital/result/file.pdf',
      ContentType: 'application/pdf',
      ServerSideEncryption: 'AES256',
    });
    storage.onModuleDestroy();
  });
});
