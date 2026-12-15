import { describe, expect, it } from 'vitest';
import { createAnthropic, hasAnthropicKey, PUBLIC_API } from '../src/anthropic';

describe('the Claude API client', () => {
  it('takes FX_ANTHROPIC_API_KEY to the public API, not to the host\'s base URL', () => {
    const c = createAnthropic({ FX_ANTHROPIC_API_KEY: 'k-fx', ANTHROPIC_BASE_URL: 'http://host.invalid' });
    expect(c.apiKey).toBe('k-fx');
    expect(c.baseURL).toBe(PUBLIC_API);
    expect(createAnthropic({ FX_ANTHROPIC_API_KEY: 'k', FX_ANTHROPIC_BASE_URL: 'http://own.invalid' }).baseURL).toBe('http://own.invalid');
  });

  it('counts either name as a key', () => {
    expect(hasAnthropicKey({})).toBe(false);
    expect(hasAnthropicKey({ FX_ANTHROPIC_API_KEY: 'k' })).toBe(true);
    expect(hasAnthropicKey({ ANTHROPIC_API_KEY: 'k' })).toBe(true);
  });

  it('never takes the host\'s ANTHROPIC_AUTH_TOKEN', () => {
    expect(hasAnthropicKey({ ANTHROPIC_AUTH_TOKEN: 'host-token' })).toBe(false);
    const c = createAnthropic({ ANTHROPIC_API_KEY: 'k', ANTHROPIC_AUTH_TOKEN: 'host-token' });
    expect(c.apiKey).toBe('k');
    expect(c.authToken).toBeNull();
    expect(createAnthropic({ FX_ANTHROPIC_API_KEY: 'k', ANTHROPIC_AUTH_TOKEN: 'host-token' }).authToken).toBeNull();
  });
});
