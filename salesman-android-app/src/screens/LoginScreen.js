import React, { useState } from 'react';
import {
  View,
  Text,
  TextInput,
  TouchableOpacity,
  StyleSheet,
  Alert,
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
  ScrollView,
} from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { useTheme } from '../context/ThemeContext';
import { authAPI } from '../services/api';
import PhoneInput from '../components/PhoneInput';
import { DEFAULT_COUNTRY_CODE, toE164 } from '../constants/countries';
import { saveAuth } from '../services/authService';
import { requestLocationPermissions } from '../services/locationService';
import { startSession } from '../utils/trackingTime';
import {
  clearTrackingData,
  startBackgroundTracking,
} from '../location/backgroundLocationTracker';

const EMPLOYEE_ID_KEY = 'tracking_employee_id';

export default function LoginScreen({ navigation }) {
  const { colors } = useTheme();
  // National digits only — the dial code comes from the country picker, so no
  // "+91" is ever pre-filled into the field.
  const [phoneNumber, setPhoneNumber] = useState('');
  const [countryCode, setCountryCode] = useState(DEFAULT_COUNTRY_CODE);
  const [password, setPassword] = useState('');
  const [employeeCode, setEmployeeCode] = useState('');
  // Only revealed when the server says this number belongs to several merchants.
  const [needsEmployeeCode, setNeedsEmployeeCode] = useState(false);
  const [loading, setLoading] = useState(false);

  const handleLogin = async () => {
    if (!phoneNumber.trim() || !password.trim()) {
      Alert.alert('Error', 'Please enter phone number and password');
      return;
    }
    if (needsEmployeeCode && !employeeCode.trim()) {
      Alert.alert('Error', 'Please enter your employee code');
      return;
    }

    setLoading(true);
    try {
      const res = await authAPI.login(toE164(phoneNumber, countryCode), password, employeeCode.trim());

      const { token, employee } = res.data;
      const newEmployeeId = String(employee.id);

      // Check if the same employee is logging back in
      // Use EMPLOYEE_ID_KEY (not loadAuth) because auth data gets cleared
      // on forced logout (suspension/403), but EMPLOYEE_ID_KEY persists.
      const prevEmployeeId = await AsyncStorage.getItem(EMPLOYEE_ID_KEY);
      const isSameEmployee = prevEmployeeId === newEmployeeId;

      if (!isSameEmployee) {
        // Different employee — clear previous tracking data so it doesn't leak
        await clearTrackingData();
      }

      // Store which employee owns the current tracking data
      await AsyncStorage.setItem(EMPLOYEE_ID_KEY, newEmployeeId);

      await saveAuth(token, employee);

      try {
        await requestLocationPermissions();
      } catch (permErr) {
        Alert.alert(
          'Location Required',
          'Location permission is needed for tracking. Please enable it in Settings.'
        );
      }

      // Auto-start tracking. startSession settles any day boundary first,
      // so signing in the morning after an overnight shift starts today at
      // zero rather than inheriting yesterday's clock.
      await startSession();
      await startBackgroundTracking();

      navigation.reset({
        index: 0,
        routes: [{ name: 'MainTabs' }],
      });
    } catch (err) {
      const msg = err.response?.data?.error || err.message || 'Login failed. Check your credentials.';
      if (err.response?.data?.requiresEmployeeCode) {
        setNeedsEmployeeCode(true);
      }
      Alert.alert('Login Failed', msg);
    } finally {
      setLoading(false);
    }
  };

  return (
    <KeyboardAvoidingView
      style={[styles.container, { backgroundColor: colors.bg }]}
      behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
    >
      <ScrollView
        contentContainerStyle={styles.scrollContent}
        keyboardShouldPersistTaps="handled"
      >
        <View style={styles.header}>
          <Text style={styles.logo}>📍</Text>
          <Text style={[styles.title, { color: colors.text }]}>Salesman App</Text>
          <Text style={[styles.subtitle, { color: colors.textMuted }]}>Sign in to start tracking</Text>
        </View>

        <View style={[styles.form, { backgroundColor: colors.bgCard }]}>
          <Text style={[styles.label, { color: colors.textSecondary }]}>Phone Number</Text>
          <PhoneInput
            countryCode={countryCode}
            onCountryChange={setCountryCode}
            value={phoneNumber}
            onChangeText={setPhoneNumber}
            editableCountry
            editable={!loading}
          />

          <Text style={[styles.label, { color: colors.textSecondary }]}>Password</Text>
          <TextInput
            style={[styles.input, { backgroundColor: colors.bgSecondary, borderColor: colors.border, color: colors.text }]}
            value={password}
            onChangeText={setPassword}
            secureTextEntry
            editable={!loading}
          />

          {needsEmployeeCode && (
            <>
              <Text style={[styles.label, { color: colors.textSecondary }]}>Employee Code</Text>
              <TextInput
                style={[styles.input, { backgroundColor: colors.bgSecondary, borderColor: colors.border, color: colors.text }]}
                value={employeeCode}
                onChangeText={setEmployeeCode}
                autoCapitalize="characters"
                autoCorrect={false}
                editable={!loading}
              />
              <Text style={[styles.hint, { color: colors.textMuted }]}>
                This number is registered with more than one business — your
                employee code tells us which account to sign in to.
              </Text>
            </>
          )}

          <TouchableOpacity
            style={[styles.button, { backgroundColor: colors.primary }, loading && styles.buttonDisabled]}
            onPress={handleLogin}
            disabled={loading}
          >
            {loading ? (
              <ActivityIndicator color="#fff" />
            ) : (
              <Text style={styles.buttonText}>Sign In</Text>
            )}
          </TouchableOpacity>

          <TouchableOpacity
            style={styles.codeLink}
            onPress={() => navigation.navigate('EmployeeCode')}
          >
            <Text style={[styles.codeLinkText, { color: colors.primary }]}>Forgot your employee code? Look it up</Text>
          </TouchableOpacity>
        </View>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#f8fafc' },
  scrollContent: { flexGrow: 1, justifyContent: 'center', padding: 24, paddingTop: 60 },
  header: { alignItems: 'center', marginBottom: 32 },
  logo: { fontSize: 48, marginBottom: 12 },
  title: { fontSize: 28, fontWeight: '700', color: '#0f172a' },
  subtitle: { fontSize: 15, color: '#64748b', marginTop: 4 },
  form: {
    backgroundColor: '#fff', borderRadius: 12, padding: 24,
    shadowColor: '#000', shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.1, shadowRadius: 8, elevation: 4,
  },
  label: { fontSize: 14, fontWeight: '600', color: '#334155', marginBottom: 6, marginTop: 12 },
  input: {
    backgroundColor: '#f8fafc', borderWidth: 1, borderColor: '#e2e8f0', borderRadius: 8,
    paddingHorizontal: 14, paddingVertical: 12, fontSize: 16, color: '#0f172a',
  },
  hint: { fontSize: 12, marginTop: 6, lineHeight: 17 },
  button: { backgroundColor: '#6366f1', borderRadius: 8, paddingVertical: 14, alignItems: 'center', marginTop: 24 },
  buttonDisabled: { opacity: 0.6 },
  buttonText: { color: '#fff', fontSize: 16, fontWeight: '600' },
  codeLink: { marginTop: 16, alignItems: 'center' },
  codeLinkText: { color: '#6366f1', fontSize: 14 },
});
