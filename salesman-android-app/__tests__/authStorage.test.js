/**
 * Auth Token Storage Tests
 *
 * The token is a seven-day bearer credential. It moved from AsyncStorage —
 * plain SQLite in the app's data directory — to SecureStore, backed by the
 * Android Keystore.
 *
 * Two things about that move can break the app outright rather than visibly:
 *
 *   - anything still reading the old location gets nothing, and every request
 *     goes out unauthenticated (api.js read AsyncStorage directly, and did)
 *   - salesmen upgrading from an older build have their token in the old
 *     location, and without a migration are silently signed out on launch
 *
 * Both are covered here, along with the fallback for a device with no
 * keystore.
 */

import AsyncStorage from '@react-native-async-storage/async-storage';
import * as SecureStore from 'expo-secure-store';

import {
  saveAuth,
  saveToken,
  loadAuth,
  getToken,
  clearAuth,
} from '../src/services/authService';

const TOKEN_KEY = 'employee_token';
const EMPLOYEE_KEY = 'employee_data';
const EMPLOYEE = { id: 'e1', name: 'Test Salesman', employeeCode: 'SLM-ABC123' };

beforeEach(async () => {
  global.__secureStore.clear();
  await AsyncStorage.clear();
  jest.clearAllMocks();
  SecureStore.isAvailableAsync.mockResolvedValue(true);
  // authService caches the availability probe, so the module has to be reset
  // between tests that disagree about whether a keystore exists.
  jest.resetModules();
});

describe('where the token is kept', () => {
  it('writes the token to the keystore, not to AsyncStorage', async () => {
    await saveAuth('tok-abc', EMPLOYEE);

    expect(global.__secureStore.get(TOKEN_KEY)).toBe('tok-abc');
    expect(await AsyncStorage.getItem(TOKEN_KEY)).toBeNull();
  });

  it('keeps the employee profile in AsyncStorage', async () => {
    await saveAuth('tok-abc', EMPLOYEE);

    // Not a credential, and SecureStore caps values at 2048 bytes — the split
    // keeps the protected value small enough that the cap is never in doubt.
    expect(JSON.parse(await AsyncStorage.getItem(EMPLOYEE_KEY))).toEqual(EMPLOYEE);
  });

  it('reads back what it wrote', async () => {
    await saveAuth('tok-abc', EMPLOYEE);

    expect(await getToken()).toBe('tok-abc');
    expect(await loadAuth()).toEqual({ token: 'tok-abc', employee: EMPLOYEE });
  });

  it('replaces just the token, leaving the profile alone', async () => {
    await saveAuth('tok-old', EMPLOYEE);
    await saveToken('tok-new');

    expect(await loadAuth()).toEqual({ token: 'tok-new', employee: EMPLOYEE });
  });
});

describe('upgrading from a build that used AsyncStorage', () => {
  it('finds a token left in the old location', async () => {
    await AsyncStorage.setItem(TOKEN_KEY, 'legacy-tok');
    await AsyncStorage.setItem(EMPLOYEE_KEY, JSON.stringify(EMPLOYEE));

    // Without this the salesman is signed out on launch with no explanation.
    expect(await getToken()).toBe('legacy-tok');
  });

  it('moves it into the keystore and clears the plaintext copy', async () => {
    await AsyncStorage.setItem(TOKEN_KEY, 'legacy-tok');

    await getToken();

    expect(global.__secureStore.get(TOKEN_KEY)).toBe('legacy-tok');
    expect(await AsyncStorage.getItem(TOKEN_KEY)).toBeNull();
  });

  it('prefers the keystore once the move has happened', async () => {
    await saveAuth('current-tok', EMPLOYEE);
    // A stale copy that somehow survived must not win.
    await AsyncStorage.setItem(TOKEN_KEY, 'stale-tok');

    expect(await getToken()).toBe('current-tok');
  });
});

describe('signing out', () => {
  it('removes the token from both stores', async () => {
    await saveAuth('tok-abc', EMPLOYEE);
    await AsyncStorage.setItem(TOKEN_KEY, 'half-migrated');

    await clearAuth();

    // A token stranded in the old location by an interrupted migration would
    // otherwise outlive the one moment it must not.
    expect(global.__secureStore.has(TOKEN_KEY)).toBe(false);
    expect(await AsyncStorage.getItem(TOKEN_KEY)).toBeNull();
    expect(await AsyncStorage.getItem(EMPLOYEE_KEY)).toBeNull();
  });

  it('leaves nothing for loadAuth to find', async () => {
    await saveAuth('tok-abc', EMPLOYEE);
    await clearAuth();

    expect(await loadAuth()).toEqual({ token: null, employee: null });
  });
});

describe('a device with no keystore', () => {
  /**
   * authService caches its availability probe, so these tests need a fresh
   * copy of the module. AsyncStorage has to come from that same fresh registry:
   * its jest mock holds state per module instance, so the copy imported at the
   * top of this file is a different store from the one the reloaded service
   * writes to. (The SecureStore mock keeps its state on a global, which is why
   * only this half needs the care.)
   */
  /**
   * Reload authService with the keystore probe answering `probe`.
   *
   * resetModules hands the reloaded service brand-new copies of both mocks, so
   * the probe has to be configured on *that* copy — setting it on the instance
   * imported at the top of this file configures a module the service will
   * never see. AsyncStorage needs the same care, since its mock keeps state
   * per instance, and its export is CommonJS so `.default` is undefined (the
   * same trap the safe-area mock in jest.setup.js documents).
   */
  const reloadWithProbe = (probe) => {
    jest.resetModules();
    const secure = require('expo-secure-store');
    probe(secure.isAvailableAsync);
    const storage = require('@react-native-async-storage/async-storage');
    return {
      svc: require('../src/services/authService'),
      storage: storage.default || storage,
    };
  };

  it('falls back to AsyncStorage rather than losing the session', async () => {
    const { svc, storage } = reloadWithProbe((fn) => fn.mockResolvedValue(false));

    await svc.saveAuth('tok-abc', EMPLOYEE);

    expect(await storage.getItem(TOKEN_KEY)).toBe('tok-abc');
    expect(await svc.getToken()).toBe('tok-abc');
  });

  it('survives a keystore that throws on probe', async () => {
    const { svc, storage } = reloadWithProbe((fn) =>
      fn.mockRejectedValue(new Error('no keystore'))
    );

    await svc.saveAuth('tok-abc', EMPLOYEE);

    expect(await storage.getItem(TOKEN_KEY)).toBe('tok-abc');
    expect(await svc.getToken()).toBe('tok-abc');
  });
});

describe('the request interceptor', () => {
  it('sends the token from wherever authService keeps it', async () => {
    await saveAuth('tok-abc', EMPLOYEE);
    const { default: api } = require('../src/services/api');

    const handler = api.interceptors.request.handlers[0].fulfilled;
    const config = await handler({ headers: {} });

    // api.js used to read AsyncStorage directly. After the move that returned
    // nothing, and every authenticated request went out with no token.
    expect(config.headers.Authorization).toBe('Bearer tok-abc');
  });

  it('sends no header when signed out', async () => {
    await clearAuth();
    const { default: api } = require('../src/services/api');

    const handler = api.interceptors.request.handlers[0].fulfilled;
    const config = await handler({ headers: {} });

    expect(config.headers.Authorization).toBeUndefined();
  });
});
