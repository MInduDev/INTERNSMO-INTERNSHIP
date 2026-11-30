import { ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { S3ClinicalObjectStorage } from '../src/modules/medical-records/clinical-object-storage';

describe('S3ClinicalObjectStorage', () => {
  it('fails closed without a private bucket instead of claiming an upload succeeded', async () => {
    const config = { get: jest.fn(() => undefined) } as unknown as ConfigService;
    const storage = new S3ClinicalObjectStorage(config);
    await expect(storage.put('hospital/record/file.pdf', Buffer.from('not used'), 'application/pdf'))
      .rejects.toMatchObject({ status: 503 });
    await expect(storage.get('hospital/record/file.pdf')).rejects.toBeInstanceOf(ServiceUnavailableException);
    await expect(storage.remove('hospital/record/file.pdf')).rejects.toBeInstanceOf(ServiceUnavailableException);
    storage.onModuleDestroy();
  });
});
