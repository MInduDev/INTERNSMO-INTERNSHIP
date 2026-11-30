import { BadRequestException, PayloadTooLargeException } from '@nestjs/common';
import { validateLabReportFile } from '../src/modules/laboratory/laboratory-file.validation';

describe('validateLabReportFile', () => {
  const validPdf = Buffer.from('%PDF-1.7\n1 0 obj\n<<>>\nendobj\n%%EOF\n');

  it('accepts a PDF whose file signature, extension, MIME type and size agree', () => {
    expect(validateLabReportFile({
      originalname: 'report.pdf',
      mimetype: 'application/pdf',
      buffer: validPdf,
      size: validPdf.length,
    })).toMatchObject({
      originalFileName: 'report.pdf',
      byteSize: validPdf.length,
      sha256Hex: expect.stringMatching(/^[a-f0-9]{64}$/),
    });
  });

  it('rejects a PDF MIME header when the bytes are not a PDF', () => {
    const invalidPdf = Buffer.from('not a pdf');
    expect(() => validateLabReportFile({
      originalname: 'report.pdf',
      mimetype: 'application/pdf',
      buffer: invalidPdf,
      size: invalidPdf.length,
    })).toThrow(BadRequestException);
  });

  it('rejects paths and oversized reports', () => {
    expect(() => validateLabReportFile({
      originalname: '..\\report.pdf',
      mimetype: 'application/pdf',
      buffer: validPdf,
      size: validPdf.length,
    })).toThrow(BadRequestException);
    expect(() => validateLabReportFile({
      originalname: 'report.pdf',
      mimetype: 'application/pdf',
      buffer: Buffer.alloc(20 * 1024 * 1024 + 1),
      size: 20 * 1024 * 1024 + 1,
    })).toThrow(PayloadTooLargeException);
  });
});
