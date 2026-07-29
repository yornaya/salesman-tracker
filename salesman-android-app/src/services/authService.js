import AsyncStorage from '@react-native-async-storage/async-storage';

const KEYS = {
  TOKEN: 'employee_token',
  EMPLOYEE: 'employee_data',
};

/**
 * Save authentication data to local storage.
 */
export async function saveAuth(token, employee) {
  await AsyncStorage.multiSet([
    [KEYS.TOKEN, token],
    [KEYS.EMPLOYEE, JSON.stringify(employee)],
  ]);
}

/**
 * Load stored authentication data.
 */
export async function loadAuth() {
  try {
    const [[, token], [, employeeStr]] = await AsyncStorage.multiGet([
      KEYS.TOKEN,
      KEYS.EMPLOYEE,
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
  return AsyncStorage.getItem(KEYS.TOKEN);
}

/**
 * Clear auth data (logout).
 */
export async function clearAuth() {
  await AsyncStorage.multiRemove([KEYS.TOKEN, KEYS.EMPLOYEE]);
}

export default {
  saveAuth,
  loadAuth,
  getToken,
  clearAuth,
};
