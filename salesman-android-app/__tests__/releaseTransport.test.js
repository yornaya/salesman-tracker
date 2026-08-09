/**
 * Release Transport Tests
 *
 * Every request the app makes carries a seven-day bearer token. Over plain
 * HTTP that token is readable by anything between the phone and the server —
 * and salesmen work off café and customer Wi-Fi, so that is a routine
 * situation, not a hypothetical.
 *
 * The default API URL is deliberately cleartext, because the emulator loopback
 * has no TLS to offer. That is precisely the hazard these cover: a release
 * built with EXPO_PUBLIC_API_URL unset, or set to http:// by mistake, would
 * quietly fall back to it and leak tokens with no visible symptom.
 */

const ORIGINAL_DEV = global.__DEV__;

/** Load api.js fresh with a given URL and dev flag. */
function loadApi({ url, dev }) {
  let error = null;
  let api = null;
  jest.isolateModules(() => {
    const savedUrl = process.env.EXPO_PUBLIC_API_URL;
    global.__DEV__ = dev;
    if (url === undefined) delete process.env.EXPO_PUBLIC_API_URL;
    else process.env.EXPO_PUBLIC_API_URL = url;
    try {
      api = require('../src/services/api').default;
    } catch (err) {
      error = err;
    } finally {
      if (savedUrl === undefined) delete process.env.EXPO_PUBLIC_API_URL;
      else process.env.EXPO_PUBLIC_API_URL = savedUrl;
    }
  });
  return { api, error };
}

afterAll(() => {
  global.__DEV__ = ORIGINAL_DEV;
});

describe('a release build', () => {
  it('refuses to start with no API URL set', () => {
    // Falls back to the emulator loopback, which is cleartext.
    const { error } = loadApi({ url: undefined, dev: false });

    expect(error).toBeTruthy();
    expect(error.message).toMatch(/https:\/\/ in a release build/);
  });

  it('refuses an http:// API URL', () => {
    const { error } = loadApi({ url: 'http://api.example.com/api', dev: false });

    expect(error).toBeTruthy();
    expect(error.message).toContain('http://api.example.com/api');
  });

  it('names the offending value, so the fix is obvious', () => {
    const { error } = loadApi({ url: 'http://10.0.2.2:5000/api', dev: false });

    expect(error.message).toContain('10.0.2.2');
    expect(error.message).toMatch(/eas\.json/);
  });

  it('starts with an https:// URL', () => {
    const { api, error } = loadApi({ url: 'https://api.example.com/api', dev: false });

    expect(error).toBeNull();
    expect(api.defaults.baseURL).toBe('https://api.example.com/api');
  });

  it('accepts HTTPS whatever the case', () => {
    expect(loadApi({ url: 'HTTPS://api.example.com/api', dev: false }).error).toBeNull();
  });
});

describe('a development build', () => {
  it('still allows the emulator loopback', () => {
    // 10.0.2.2 has no TLS to offer; blocking it would stop local work.
    const { api, error } = loadApi({ url: 'http://10.0.2.2:5000/api', dev: true });

    expect(error).toBeNull();
    expect(api.defaults.baseURL).toBe('http://10.0.2.2:5000/api');
  });

  it('still works with nothing configured', () => {
    const { api, error } = loadApi({ url: undefined, dev: true });

    expect(error).toBeNull();
    expect(api.defaults.baseURL).toBe('http://10.0.2.2:5000/api');
  });
});

describe('the Expo config', () => {
  const load = (url) => {
    let config;
    jest.isolateModules(() => {
      const saved = process.env.EXPO_PUBLIC_API_URL;
      if (url === undefined) delete process.env.EXPO_PUBLIC_API_URL;
      else process.env.EXPO_PUBLIC_API_URL = url;
      config = require('../app.config.js');
      if (saved === undefined) delete process.env.EXPO_PUBLIC_API_URL;
      else process.env.EXPO_PUBLIC_API_URL = saved;
    });
    return config;
  };

  it('blocks cleartext at the platform level for an https build', () => {
    // The layer under the runtime check: even a code path that bypasses
    // api.js cannot open a plain-HTTP connection.
    expect(load('https://api.example.com/api').android.usesCleartextTraffic).toBe(false);
  });

  it('permits cleartext while developing', () => {
    expect(load(undefined).android.usesCleartextTraffic).toBe(true);
    expect(load('http://10.0.2.2:5000/api').android.usesCleartextTraffic).toBe(true);
  });

  it('keeps everything app.json declares', () => {
    const base = require('../app.json').expo;
    const config = load('https://api.example.com/api');

    expect(config.android.package).toBe(base.android.package);
    expect(config.android.permissions).toEqual(base.android.permissions);
    expect(config.plugins).toEqual(base.plugins);
    expect(config.extra).toEqual(base.extra);
  });
});
