import AsyncStorage from '@react-native-async-storage/async-storage';
import * as SecureStore from 'expo-secure-store';

/**
 * Where the salesman's credentials live.
 *
 * The token is a bearer credential good for seven days, so it goes in
 * SecureStore, which on Android is backed by the Keystore. AsyncStorage is
 * plain SQLite in the app's data directory — protected by the app sandbox on
 * an ordinary phone, and readable on a rooted or compromised one.
 *
 * The employee profile stays in AsyncStorage: it is a name, a phone number and
 * a code the salesman can read off their own login screen, and SecureStore
 * caps values at 2048 bytes. Splitting them keeps the thing worth protecting
 * small enough that the cap is never in question.
 */
const KEYS = {
  TOKEN: 'employee_token',
  EMPLOYEE: 'employee_data',
};

/** Whether SecureStore can be used on this device. */
let secureAvailable = null;

/**
 * SecureStore throws rather than returning false when the platform has no
 * keystore. Probing once and caching keeps every later call cheap, and lets
 * the fallback be a deliberate choice rather than an exception in a hot path.
 */
async function canUseSecureStore() {
  if (secureAvailable === null) {
    try {
      secureAvailable = await SecureStore.isAvailableAsync();
    } catch {
      secureAvailable = false;
    }
  }
  return secureAvailable;
}

async function writeToken(token) {
  if (await canUseSecureStore()) {
    await SecureStore.setItemAsync(KEYS.TOKEN, token);
    // Make sure the plaintext copy cannot linger behind the secure one.
    await AsyncStorage.removeItem(KEYS.TOKEN).catch(() => {});
    return;
  }
  await AsyncStorage.setItem(KEYS.TOKEN, token);
}

/**
 * Read the token, moving it out of AsyncStorage if it is still there.
 *
 * Salesmen upgrading from a build that stored the token in AsyncStorage would
 * otherwise be signed out on launch, with no way to know why. This reads the
 * old location once, rewrites it to the secure one, and clears it.
 */
async function readToken() {
  if (await canUseSecureStore()) {
    const secure = await SecureStore.getItemAsync(KEYS.TOKEN).catch(() => null);
    if (secure) return secure;

    const legacy = await AsyncStorage.getItem(KEYS.TOKEN).catch(() => null);
    if (legacy) {
      await SecureStore.setItemAsync(KEYS.TOKEN, legacy).catch(() => {});
      await AsyncStorage.removeItem(KEYS.TOKEN).catch(() => {});
      return legacy;
    }
    return null;
  }
  return AsyncStorage.getItem(KEYS.TOKEN).catch(() => null);
}

/**
 * Save authentication data to local storage.
 */
export async function saveAuth(token, employee) {
  await Promise.all([
    writeToken(token),
    AsyncStorage.setItem(KEYS.EMPLOYEE, JSON.stringify(employee)),
  ]);
}

/**
 * Replace just the token, keeping the stored profile.
 *
 * Changing a password ends every session opened with the old one, including
 * this phone's. The server hands back a replacement token; storing it here is
 * what stops the next request 401ing the salesman straight back to the login
 * screen right after a successful change.
 */
export async function saveToken(token) {
  await writeToken(token);
}

/**
 * Load stored authentication data.
 */
export async function loadAuth() {
  try {
    const [token, employeeStr] = await Promise.all([
      readToken(),
      AsyncStorage.getItem(KEYS.EMPLOYEE),
    ]);
    return {
      token,
      employee: employeeStr ? JSON.parse(employeeStr) : null,
    };
  } catch {
    return { token: null, employee: null };
  }
}

/**
 * Get stored token.
 */
export async function getToken() {
  return readToken();
}

/**
 * Clear auth data (logout).
 *
 * Deletes from both stores regardless of which one is in use: a token left in
 * the legacy location by a half-finished migration would otherwise survive a
 * logout, which is the one moment it must not.
 */
export async function clearAuth() {
  await Promise.all([
    SecureStore.deleteItemAsync(KEYS.TOKEN).catch(() => {}),
    AsyncStorage.multiRemove([KEYS.TOKEN, KEYS.EMPLOYEE]).catch(() => {}),
  ]);
}

export default {
  saveAuth,
  saveToken,
  loadAuth,
  getToken,
  clearAuth,
};
