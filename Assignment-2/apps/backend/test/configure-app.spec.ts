import { parseTrustProxyHops } from '../src/config/configure-app';

describe('parseTrustProxyHops', () => {
  it.each([
    [undefined, 0],
    ['', 0],
    ['0', 0],
    ['1', 1],
    ['3', 3],
  ])('parses %s as %i trusted proxy hops', (value, expected) => {
    expect(parseTrustProxyHops(value)).toBe(expected);
  });

  it.each(['-1', '1.5', 'true', '1,2'])('rejects invalid trusted proxy hop value %s', (value) => {
    expect(() => parseTrustProxyHops(value)).toThrow('TRUST_PROXY_HOPS must be a non-negative integer');
  });
});
