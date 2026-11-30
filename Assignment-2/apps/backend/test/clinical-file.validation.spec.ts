import { MAX_CLINICAL_FILE_BYTES, validateClinicalFile } from '../src/modules/medical-records/clinical-file.validation';

describe('clinical attachment validation', () => {
  it('accepts a PDF only when detected content, extension, and MIME all agree', () => {
    const pdf = Buffer.from('%PDF-1.7\n1 0 obj\n<<>>\nendobj\n%%EOF\n');
    const result = validateClinicalFile({ originalname: 'scan.pdf', mimetype: 'application/pdf', buffer: pdf, size: pdf.length });
    expect(result.mimeType).toBe('application/pdf');
    expect(result.sha256Hex).toMatch(/^[a-f0-9]{64}$/);
  });

  it('rejects MIME spoofing, unsafe formats, and files over 20 MiB', () => {
    const pdf = Buffer.from('%PDF-1.7\n%%EOF');
    expect(() => validateClinicalFile({ originalname: 'scan.exe', mimetype: 'application/pdf', buffer: pdf, size: pdf.length })).toThrow();
    expect(() => validateClinicalFile({ originalname: 'scan.pdf', mimetype: 'application/pdf', buffer: Buffer.from('MZ executable'), size: 13 })).toThrow();
    const tooLarge = Buffer.alloc(MAX_CLINICAL_FILE_BYTES + 1);
    expect(() => validateClinicalFile({ originalname: 'large.pdf', mimetype: 'application/pdf', buffer: tooLarge, size: tooLarge.length })).toThrow();
  });

  it('accepts a content-identified file at exactly the 20 MiB limit', () => {
    const pdf = Buffer.alloc(MAX_CLINICAL_FILE_BYTES, 0x20);
    pdf.write('%PDF-1.7\n', 0, 'ascii');
    pdf.write('%%EOF\n', pdf.length - 6, 'ascii');
    expect(validateClinicalFile({ originalname: 'large.pdf', mimetype: 'application/pdf', buffer: pdf, size: pdf.length }).byteSize)
      .toBe(MAX_CLINICAL_FILE_BYTES);
  });

  it('rejects path-bearing filenames and client MIME types that disagree with file signatures', () => {
    const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);
    expect(() => validateClinicalFile({ originalname: '../scan.png', mimetype: 'image/png', buffer: png, size: png.length })).toThrow();
    expect(() => validateClinicalFile({ originalname: 'scan.png', mimetype: 'image/jpeg', buffer: png, size: png.length })).toThrow();
  });
});
