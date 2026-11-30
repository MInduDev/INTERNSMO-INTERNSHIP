import { validateEnvironment } from '../src/config/environment';

const validEnvironment = {
  DATABASE_URL: 'postgresql://medcore:password@localhost:5432/medcore',
  REDIS_URL: 'redis://localhost:6379',
  JWT_ACCESS_SECRET: 'a'.repeat(64),
  JWT_REFRESH_SECRET: 'b'.repeat(64),
};

describe('validateEnvironment JWT secrets', () => {
  it('accepts distinct hexadecimal secrets representing at least 32 bytes', () => {
    expect(validateEnvironment({
      ...validEnvironment,
      JWT_ACCESS_SECRET: 'a'.repeat(66),
    }).JWT_ACCESS_SECRET).toBe('a'.repeat(66));
  });

  it('rejects secrets shorter than 32 bytes', () => {
    expect(() => validateEnvironment({
      ...validEnvironment,
      JWT_ACCESS_SECRET: 'a'.repeat(62),
    })).toThrow('JWT_ACCESS_SECRET must be at least 64 hexadecimal characters');
  });

  it('rejects non-hexadecimal and odd-length secret encodings', () => {
    expect(() => validateEnvironment({
      ...validEnvironment,
      JWT_ACCESS_SECRET: `${'a'.repeat(63)}g`,
    })).toThrow('JWT_ACCESS_SECRET must be at least 64 hexadecimal characters');
    expect(() => validateEnvironment({
      ...validEnvironment,
      JWT_REFRESH_SECRET: 'b'.repeat(65),
    })).toThrow('JWT_REFRESH_SECRET must be at least 64 hexadecimal characters');
  });

  it('rejects duplicate secrets', () => {
    expect(() => validateEnvironment({
      ...validEnvironment,
      JWT_REFRESH_SECRET: validEnvironment.JWT_ACCESS_SECRET,
    })).toThrow('JWT access and refresh secrets must differ');
  });
});
