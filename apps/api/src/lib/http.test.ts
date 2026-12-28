import { describe, expect, it } from 'vitest';
import { isBlockedCountry, requestCountry } from './http';

describe('requestCountry', () => {
  it('reads the country from the caller IP, so blocking works without CDN headers', () => {
    expect(requestCountry({ ip: '8.8.8.8' })).toBe('US');
    expect(isBlockedCountry(requestCountry({ ip: '175.45.176.1' }))).toBe(true); // North Korea
  });
  it('is unknown for private and invalid addresses', () => {
    expect(requestCountry({ ip: '10.0.0.1' })).toBeNull();
    expect(requestCountry({ ip: 'nope' })).toBeNull();
  });
});
