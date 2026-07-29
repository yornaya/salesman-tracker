import React, { useState } from 'react';
import {
  View,
  Text,
  TextInput,
  TouchableOpacity,
  StyleSheet,
  Alert,
  ActivityIndicator,
  Platform,
} from 'react-native';
import * as Clipboard from 'expo-clipboard';
import { authAPI } from '../services/api';
import PhoneInput from '../components/PhoneInput';
import { DEFAULT_COUNTRY_CODE, toE164 } from '../constants/countries';

export default function EmployeeCodeTab() {
  // National digits only; the picker supplies the dial code.
  const [phoneNumber, setPhoneNumber] = useState('');
  const [countryCode, setCountryCode] = useState(DEFAULT_COUNTRY_CODE);
  const [password, setPassword] = useState('');
  const [employeeCode, setEmployeeCode] = useState(null);
  const [loading, setLoading] = useState(false);

  // The lookup requires the account password — without it, the endpoint told
  // anyone which phone numbers had accounts.
  const lookupCode = async () => {
    if (!phoneNumber.trim() || !password.trim()) {
      Alert.alert('Error', 'Please enter your phone number and password');
      return;
    }

    setLoading(true);
    setEmployeeCode(null);

    try {
      const res = await authAPI.getEmployeeCode(toE164(phoneNumber, countryCode), password);
      setEmployeeCode(res.data.employeeCode);
    } catch (err) {
      const msg = err.response?.data?.error
        || 'Failed to look up employee code. Check your connection.';
      Alert.alert('Error', msg);
    } finally {
      setLoading(false);
    }
  };

  return (
    <View style={styles.container}>
      <View style={styles.card}>
        <Text style={styles.title}>🔑 Employee Code</Text>
        <Text style={styles.subtitle}>
          Enter your phone number and password to retrieve your employee code
        </Text>

        <View style={styles.phoneRow}>
          <PhoneInput
            countryCode={countryCode}
            onCountryChange={setCountryCode}
            value={phoneNumber}
            onChangeText={setPhoneNumber}
            editableCountry
            editable={!loading}
          />
        </View>

        <TextInput
          style={styles.input}
          accessibilityLabel="Your password"
          value={password}
          onChangeText={setPassword}
          secureTextEntry
          editable={!loading}
        />

        <TouchableOpacity
          style={[styles.button, loading && styles.buttonDisabled]}
          onPress={lookupCode}
          disabled={loading}
        >
          {loading ? (
            <ActivityIndicator color="#fff" />
          ) : (
            <Text style={styles.buttonText}>Look Up Code</Text>
          )}
        </TouchableOpacity>

        {employeeCode && (
          <TouchableOpacity style={styles.codeDisplay} onPress={() => {
            Clipboard.setString(employeeCode);
            Alert.alert('Copied', 'Employee code copied to clipboard');
          }}>
            <Text style={styles.codeLabel}>Your Employee Code:</Text>
            <Text style={styles.codeValue}>{employeeCode}</Text>
            <Text style={styles.tapHint}>Tap to copy</Text>
          </TouchableOpacity>
        )}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#f8fafc', justifyContent: 'center', padding: 24 },
  card: {
    backgroundColor: '#fff', borderRadius: 16, padding: 24, alignItems: 'center',
    shadowColor: '#000', shadowOffset: { width: 0, height: 2 }, shadowOpacity: 0.1, shadowRadius: 8, elevation: 4,
  },
  title: { fontSize: 24, fontWeight: '700', color: '#0f172a', marginBottom: 8 },
  subtitle: { fontSize: 14, color: '#64748b', textAlign: 'center', marginBottom: 24 },
  phoneRow: { width: '100%', marginBottom: 16 },
  input: {
    width: '100%', backgroundColor: '#f8fafc', borderWidth: 1, borderColor: '#e2e8f0',
    borderRadius: 10, paddingHorizontal: 16, paddingVertical: 14, fontSize: 16, marginBottom: 16,
  },
  button: { width: '100%', backgroundColor: '#6366f1', borderRadius: 10, paddingVertical: 14, alignItems: 'center' },
  buttonDisabled: { opacity: 0.6 },
  buttonText: { color: '#fff', fontSize: 16, fontWeight: '600' },
  codeDisplay: {
    marginTop: 20, backgroundColor: '#eef2ff', borderRadius: 12, padding: 20, width: '100%', alignItems: 'center',
  },
  codeLabel: { fontSize: 14, color: '#64748b', marginBottom: 8 },
  codeValue: { fontSize: 28, fontWeight: '700', color: '#6366f1', fontFamily: Platform?.OS === 'ios' ? 'Menlo' : 'monospace', letterSpacing: 2 },
  tapHint: { fontSize: 12, color: '#94a3b8', marginTop: 8 },
});
