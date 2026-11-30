import { BadRequestException, PayloadTooLargeException } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { basename } from 'node:path';

export const MAX_CLINICAL_FILE_BYTES = 20 * 1024 * 1024;

const MIME_BY_EXTENSION: Record<string, string> = {
  '.pdf': 'application/pdf',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.tif': 'image/tiff',
  '.tiff': 'image/tiff',
};

export interface ValidatedClinicalFile {
  originalFileName: string;
  mimeType: string;
  byteSize: number;
  sha256Hex: string;
  extension: string;
}

function detectMime(buffer: Buffer): string | undefined {
  if (buffer.length >= 8 && buffer.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png';
  if (buffer.length >= 4 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[buffer.length - 2] === 0xff && buffer[buffer.length - 1] === 0xd9) return 'image/jpeg';
  if (buffer.length >= 8 && buffer.subarray(0, 4).toString('ascii') === 'II*\0') return 'image/tiff';
  if (buffer.length >= 8 && buffer.subarray(0, 4).toString('ascii') === 'MM\0*') return 'image/tiff';
  if (buffer.length >= 10 && buffer.subarray(0, 5).toString('ascii') === '%PDF-' && buffer.toString('latin1').trimEnd().endsWith('%%EOF')) return 'application/pdf';
  return undefined;
}

export function validateClinicalFile(file: { originalname: string; mimetype: string; buffer: Buffer; size: number }): ValidatedClinicalFile {
  if (file.size < 1 || file.size > MAX_CLINICAL_FILE_BYTES || file.buffer.length !== file.size) {
    throw new PayloadTooLargeException({ code: 'INVALID_ATTACHMENT_SIZE', message: 'Attachment size must be between 1 byte and 20 MB' });
  }
  const safeName = basename(file.originalname.replace(/\\/g, '/'));
  const extension = safeName.slice(safeName.lastIndexOf('.')).toLowerCase();
  const detectedMime = detectMime(file.buffer);
  const hasControl = [...safeName].some((character) => character.charCodeAt(0) <= 31 || character.charCodeAt(0) === 127);
  if (!safeName || file.originalname.includes('/') || file.originalname.includes('\\') || safeName.length > 255 || hasControl
    || !detectedMime || MIME_BY_EXTENSION[extension] !== detectedMime || file.mimetype !== detectedMime) {
    throw new BadRequestException({ code: 'UNSAFE_ATTACHMENT', message: 'Attachment content, MIME type, and file extension must match an allowed scanned document or image format' });
  }
  return {
    originalFileName: safeName,
    mimeType: detectedMime,
    byteSize: file.size,
    sha256Hex: createHash('sha256').update(file.buffer).digest('hex'),
    extension,
  };
}
