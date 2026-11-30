import { BadRequestException, PayloadTooLargeException } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { basename } from 'node:path';

const MAX_LAB_REPORT_BYTES = 20 * 1024 * 1024;

export function validateLabReportFile(file: { originalname: string; mimetype: string; buffer: Buffer; size: number }): {
  originalFileName: string;
  byteSize: number;
  sha256Hex: string;
} {
  if (file.size < 1 || file.size > MAX_LAB_REPORT_BYTES || file.buffer.length !== file.size) {
    throw new PayloadTooLargeException({ code: 'INVALID_REPORT_SIZE', message: 'A report must be between 1 byte and 20 MB' });
  }
  const originalFileName = basename(file.originalname.replace(/\\/g, '/'));
  const hasControl = [...originalFileName].some((character) => character.charCodeAt(0) <= 31 || character.charCodeAt(0) === 127);
  const validPdf = file.buffer.subarray(0, 5).toString('ascii') === '%PDF-'
    && file.buffer.toString('latin1').trimEnd().endsWith('%%EOF');
  if (!originalFileName || file.originalname.includes('/') || file.originalname.includes('\\')
    || originalFileName.length > 255 || hasControl || !/\.pdf$/i.test(originalFileName)
    || file.mimetype !== 'application/pdf' || !validPdf) {
    throw new BadRequestException({ code: 'INVALID_REPORT_FILE', message: 'Report content, MIME type, and .pdf extension must match a valid PDF' });
  }
  return {
    originalFileName,
    byteSize: file.size,
    sha256Hex: createHash('sha256').update(file.buffer).digest('hex'),
  };
}
