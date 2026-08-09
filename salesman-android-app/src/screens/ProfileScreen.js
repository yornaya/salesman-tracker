import React, { useState, useEffect, useCallback } from 'react';
import {
  View,
  Text,
  TextInput,
  StyleSheet,
  ScrollView,
  TouchableOpacity,
  Switch,
  Alert,
  Modal,
  ActivityIndicator,
} from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { useFocusEffect } from '@react-navigation/native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTheme } from '../context/ThemeContext';
import { authAPI } from '../services/api';
import { saveToken } from '../services/authService';
import { endSession } from '../utils/trackingTime';
import PhoneInput from '../components/PhoneInput';
import { DEFAULT_COUNTRY_CODE, dialCodeFor, toNational } from '../constants/countries';

// Must match the server's validators.MIN_PASSWORD_LENGTH. The old copy of this
// form on the Home tab checked 6, so users hit a server 400 after passing
// client-side validation.
const MIN_PASSWORD_LENGTH = 12;

const EMPTY_PASSWORD_FORM = { currentPassword: '', newPassword: '', confirmPassword: '' };

export default function ProfileScreen() {
  const { isDark, colors, toggleTheme } = useTheme();
  const insets = useSafeAreaInsets();
  const [employee, setEmployee] = useState(null);
  const [editing, setEditing] = useState(false);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [form, setForm] = useState({ name: '', phoneNumber: '' });

  // Change password — this screen is the single home for account actions.
  const [showChangePassword, setShowChangePassword] = useState(false);
  const [passwordForm, setPasswordForm] = useState(EMPTY_PASSWORD_FORM);
  const [passwordLoading, setPasswordLoading] = useState(false);

  useFocusEffect(
    useCallback(() => {
      loadEmployee();
    }, [])
  );

  const loadEmployee = async () => {
    try {
      const empStr = await AsyncStorage.getItem('employee_data');
      if (empStr) {
        const emp = JSON.parse(empStr);
        setEmployee(emp);
        // Edit the national part only; the merchant's dial code is fixed.
        setForm({
          name: emp.name || '',
          phoneNumber: toNational(emp.phoneNumber, emp.countryCode),
        });
      }
    } catch {}
    setLoading(false);
  };

  const handleSave = async () => {
    if (!form.name.trim()) {
      Alert.alert('Error', 'Name cannot be empty.');
      return;
    }
    setSaving(true);
    try {
      const payload = {};
      if (form.name.trim() !== employee.name) payload.name = form.name.trim();
      const currentNational = toNational(employee.phoneNumber, employee.countryCode);
      if (form.phoneNumber.trim() !== currentNational) payload.phoneNumber = form.phoneNumber.trim();

      if (Object.keys(payload).length > 0) {
        await authAPI.updateProfile(payload);
      }

      // Update local storage
      const updated = { ...employee, ...payload };
      await AsyncStorage.setItem('employee_data', JSON.stringify(updated));
      setEmployee(updated);
      setEditing(false);
      Alert.alert('Success', 'Profile updated.');
    } catch (err) {
      const msg = err.response?.data?.error || 'Failed to save profile.';
      Alert.alert('Error', msg);
    } finally {
      setSaving(false);
    }
  };

  const handleChangePassword = async () => {
    if (!passwordForm.currentPassword || !passwordForm.newPassword) {
      Alert.alert('Error', 'Please fill in all fields.');
      return;
    }
    if (passwordForm.newPassword.length < MIN_PASSWORD_LENGTH) {
      Alert.alert('Error', `New password must be at least ${MIN_PASSWORD_LENGTH} characters.`);
      return;
    }
    if (passwordForm.newPassword !== passwordForm.confirmPassword) {
      Alert.alert('Error', 'New passwords do not match.');
      return;
    }
    setPasswordLoading(true);
    try {
      const res = await authAPI.changePassword({
        currentPassword: passwordForm.currentPassword,
        newPassword: passwordForm.newPassword,
      });

      // The change ends every session opened with the old password, this
      // phone's included. Storing the replacement the server sends back is
      // what keeps the next request from bouncing the salesman to the login
      // screen straight after a change that succeeded.
      if (res.data?.token) await saveToken(res.data.token);

      Alert.alert('Success', 'Password changed. Other devices have been signed out.');
      setShowChangePassword(false);
      setPasswordForm(EMPTY_PASSWORD_FORM);
    } catch (err) {
      Alert.alert('Error', err.response?.data?.error || 'Failed to change password.');
    } finally {
      setPasswordLoading(false);
    }
  };

  const handleLogout = () => {
    Alert.alert('Logout', 'Are you sure you want to logout?', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Logout',
        style: 'destructive',
        onPress: async () => {
          // Fold the in-progress session into today's total before stopping,
          // so the timer doesn't lose it.
          try {
            await endSession();
          } catch (err) {
            console.warn('Failed to save tracking data on logout:', err.message);
          }

          // logoutCallback stops tracking itself (while still authenticated, so
          // the server hears about it) before clearing auth — don't duplicate it.
          if (typeof global.logoutCallback === 'function') {
            await global.logoutCallback();
          }
        },
      },
    ]);
  };

  if (loading) {
    return (
      <View style={[s.container, { backgroundColor: colors.bg, justifyContent: 'center', alignItems: 'center' }]}>
        <ActivityIndicator size="large" color={colors.primary} />
      </View>
    );
  }

  return (
    <ScrollView
      style={[s.container, { backgroundColor: colors.bg }]}
      contentContainerStyle={[
        s.content,
        // Same treatment as the other tabs: clear the status bar above and the
        // tab bar plus gesture pill below, rather than guessing at 56px.
        { paddingTop: insets.top + 16, paddingBottom: insets.bottom + 40 },
      ]}
    >
      {/* Avatar / Initial */}
      <View style={[s.avatarSection, { backgroundColor: colors.bgCard }]}>
        <View style={[s.avatar, { backgroundColor: colors.bgPrimary }]}>
          <Text style={s.avatarText}>
            {(employee?.name || '?').charAt(0).toUpperCase()}
          </Text>
        </View>
        <Text style={[s.employeeName, { color: colors.text }]}>
          {employee?.name || 'Salesman'}
        </Text>
        <Text style={[s.employeeCode, { color: colors.textMuted }]}>
          {employee?.employeeCode ? `Code: ${employee.employeeCode}` : ''}
        </Text>
      </View>

      {/* Personal Details */}
      <View style={[s.card, { backgroundColor: colors.bgCard }]}>
        <View style={[s.cardHeader, { borderBottomColor: colors.border }]}>
          <Text style={[s.cardTitle, { color: colors.text }]}>Personal Details</Text>
          {!editing && (
            <TouchableOpacity onPress={() => setEditing(true)}>
              <Text style={[s.editBtn, { color: colors.primary }]}>✏️ Edit</Text>
            </TouchableOpacity>
          )}
          {editing && (
            <TouchableOpacity onPress={() => { setEditing(false); loadEmployee(); }}>
              <Text style={{ color: colors.danger, fontSize: 14, fontWeight: '500' }}>Cancel</Text>
            </TouchableOpacity>
          )}
        </View>

        <View style={s.fieldRow}>
          <Text style={[s.fieldLabel, { color: colors.textMuted }]}>Name</Text>
          {editing ? (
            <TextInput
              style={[s.fieldInput, { backgroundColor: colors.bgSecondary, borderColor: colors.border, color: colors.text }]}
              value={form.name}
              onChangeText={(v) => setForm({ ...form, name: v })}
            />
          ) : (
            <Text style={[s.fieldValue, { color: colors.text }]}>{employee?.name || '—'}</Text>
          )}
        </View>

        <View style={s.fieldRow}>
          <Text style={[s.fieldLabel, { color: colors.textMuted }]}>Phone</Text>
          {editing ? (
            <PhoneInput
              countryCode={employee?.countryCode || DEFAULT_COUNTRY_CODE}
              value={form.phoneNumber}
              onChangeText={(v) => setForm({ ...form, phoneNumber: v })}
            />
          ) : (
            <Text style={[s.fieldValue, { color: colors.text }]}>
              {employee?.phoneNumber
                || (employee ? `${dialCodeFor(employee.countryCode)} —` : '—')}
            </Text>
          )}
        </View>

        <View style={s.fieldRow}>
          <Text style={[s.fieldLabel, { color: colors.textMuted }]}>Employee Code</Text>
          <Text style={[s.fieldValue, { color: colors.primary, fontFamily: 'monospace', fontWeight: '700' }]}>
            {employee?.employeeCode || '—'}
          </Text>
        </View>

        <View style={s.fieldRow}>
          <Text style={[s.fieldLabel, { color: colors.textMuted }]}>Region</Text>
          <Text style={[s.fieldValue, { color: colors.text }]}>
            {employee?.assignedRegion || 'Not assigned'}
          </Text>
          {editing && (
            <Text style={[s.fieldHint, { color: colors.textLight }]}>
              Region is assigned by your merchant and cannot be changed.
            </Text>
          )}
        </View>

        {editing && (
          <TouchableOpacity
            style={[s.saveBtn, { backgroundColor: colors.primary, opacity: saving ? 0.6 : 1 }]}
            onPress={handleSave}
            disabled={saving}
          >
            {saving ? (
              <ActivityIndicator color="#fff" />
            ) : (
              <Text style={s.saveBtnText}>Save Changes</Text>
            )}
          </TouchableOpacity>
        )}
      </View>

      {/* Settings */}
      <View style={[s.card, { backgroundColor: colors.bgCard }]}>
        <Text style={[s.cardTitle, { color: colors.text, marginBottom: 16 }]}>Settings</Text>

        <View style={[s.settingRow, { borderBottomColor: colors.border }]}>
          <View style={{ flex: 1 }}>
            <Text style={[s.settingLabel, { color: colors.text }]}>Dark Mode</Text>
            <Text style={[s.settingDesc, { color: colors.textMuted }]}>
              Switch to dark theme
            </Text>
          </View>
          <Switch
            value={isDark}
            onValueChange={toggleTheme}
            trackColor={{ false: '#cbd5e1', true: '#818cf8' }}
            thumbColor={isDark ? '#6366f1' : '#f1f5f9'}
          />
        </View>
      </View>

      {/* Account actions */}
      <TouchableOpacity
        style={[s.actionBtn, { backgroundColor: colors.bgCard, borderColor: colors.borderPrimary }]}
        onPress={() => {
          setPasswordForm(EMPTY_PASSWORD_FORM);
          setShowChangePassword(true);
        }}
      >
        <Text style={[s.actionBtnText, { color: colors.primary }]}>🔑 Change Password</Text>
      </TouchableOpacity>

      <TouchableOpacity
        style={[s.actionBtn, { backgroundColor: colors.bgCard, borderColor: colors.bgDanger }]}
        onPress={handleLogout}
      >
        <Text style={[s.actionBtnText, { color: colors.danger }]}>🚪 Logout</Text>
      </TouchableOpacity>

      {/* App Info */}
      <View style={{ alignItems: 'center', marginTop: 24, marginBottom: 32 }}>
        <Text style={{ color: colors.textLight, fontSize: 12 }}>Salesman Tracker v1.0</Text>
      </View>

      {/* Change Password Modal */}
      <Modal visible={showChangePassword} animationType="slide" transparent>
        <View style={[s.modalOverlay, { backgroundColor: colors.modalOverlay }]}>
          <ScrollView style={{ flex: 1 }} contentContainerStyle={s.modalScrollContent}>
            <View style={[s.modalCard, { backgroundColor: colors.bgCard }]}>
              <Text style={[s.modalTitle, { color: colors.text }]}>🔑 Change Password</Text>
              <Text style={[s.modalSubtitle, { color: colors.textMuted }]}>
                Enter your current and new password
              </Text>

              <Text style={[s.modalLabel, { color: colors.textSecondary }]}>Current Password</Text>
              <TextInput
                style={[s.modalInput, { backgroundColor: colors.bgSecondary, borderColor: colors.border, color: colors.text }]}
                secureTextEntry
                value={passwordForm.currentPassword}
                onChangeText={(v) => setPasswordForm({ ...passwordForm, currentPassword: v })}
              />

              <Text style={[s.modalLabel, { color: colors.textSecondary }]}>New Password</Text>
              <TextInput
                style={[s.modalInput, { backgroundColor: colors.bgSecondary, borderColor: colors.border, color: colors.text }]}
                secureTextEntry
                value={passwordForm.newPassword}
                onChangeText={(v) => setPasswordForm({ ...passwordForm, newPassword: v })}
              />

              <Text style={[s.modalLabel, { color: colors.textSecondary }]}>Confirm New Password</Text>
              <TextInput
                style={[s.modalInput, { backgroundColor: colors.bgSecondary, borderColor: colors.border, color: colors.text }]}
                secureTextEntry
                value={passwordForm.confirmPassword}
                onChangeText={(v) => setPasswordForm({ ...passwordForm, confirmPassword: v })}
              />

              <TouchableOpacity
                style={[s.modalBtn, { backgroundColor: colors.primary }, passwordLoading && { opacity: 0.6 }]}
                onPress={handleChangePassword}
                disabled={passwordLoading}
              >
                {passwordLoading ? (
                  <ActivityIndicator color="#fff" />
                ) : (
                  <Text style={s.modalBtnText}>Update Password</Text>
                )}
              </TouchableOpacity>

              <TouchableOpacity
                style={s.modalCancel}
                onPress={() => setShowChangePassword(false)}
                disabled={passwordLoading}
              >
                <Text style={[s.modalCancelText, { color: colors.textMuted }]}>Cancel</Text>
              </TouchableOpacity>
            </View>
          </ScrollView>
        </View>
      </Modal>
    </ScrollView>
  );
}

const s = StyleSheet.create({
  container: { flex: 1 },
  content: {},
  avatarSection: {
    alignItems: 'center',
    paddingBottom: 24,
    marginBottom: 16,
    borderBottomLeftRadius: 24,
    borderBottomRightRadius: 24,
  },
  avatar: {
    width: 80,
    height: 80,
    borderRadius: 40,
    justifyContent: 'center',
    alignItems: 'center',
    marginBottom: 12,
  },
  avatarText: { fontSize: 32, fontWeight: '700', color: '#fff' },
  employeeName: { fontSize: 22, fontWeight: '700' },
  employeeCode: { fontSize: 14, marginTop: 4, fontFamily: 'monospace' },

  card: {
    marginHorizontal: 16,
    borderRadius: 16,
    padding: 18,
    marginBottom: 16,
  },
  cardHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingBottom: 12,
    borderBottomWidth: 1,
    marginBottom: 12,
  },
  cardTitle: { fontSize: 17, fontWeight: '700' },
  editBtn: { fontSize: 14, fontWeight: '600' },

  fieldRow: { marginBottom: 14 },
  fieldLabel: { fontSize: 13, fontWeight: '500', marginBottom: 4 },
  fieldValue: { fontSize: 16, fontWeight: '500' },
  fieldHint: { fontSize: 12, marginTop: 4, fontStyle: 'italic' },
  fieldInput: {
    borderWidth: 1,
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 15,
  },

  saveBtn: {
    borderRadius: 10,
    paddingVertical: 12,
    alignItems: 'center',
    marginTop: 8,
  },
  saveBtnText: { color: '#fff', fontSize: 16, fontWeight: '600' },

  settingRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 8,
    borderBottomWidth: 1,
  },
  settingLabel: { fontSize: 16, fontWeight: '500' },
  settingDesc: { fontSize: 13, marginTop: 2 },

  actionBtn: {
    marginHorizontal: 16,
    marginBottom: 12,
    borderRadius: 14,
    paddingVertical: 14,
    alignItems: 'center',
    borderWidth: 1,
  },
  actionBtnText: { fontSize: 16, fontWeight: '600' },

  modalOverlay: { flex: 1, backgroundColor: 'rgba(0,0,0,0.5)', justifyContent: 'center' },
  modalScrollContent: { padding: 24, justifyContent: 'center', flexGrow: 1 },
  modalCard: {
    backgroundColor: '#fff', borderRadius: 20, padding: 24,
    shadowColor: '#000', shadowOffset: { width: 0, height: 4 }, shadowOpacity: 0.15, shadowRadius: 12, elevation: 8,
  },
  modalTitle: { fontSize: 22, fontWeight: '700', marginBottom: 4 },
  modalSubtitle: { fontSize: 14, marginBottom: 20 },
  modalLabel: { fontSize: 14, fontWeight: '600', marginBottom: 6, marginTop: 8 },
  modalInput: {
    borderWidth: 1, borderRadius: 8,
    paddingHorizontal: 14, paddingVertical: 12, fontSize: 15,
  },
  modalBtn: { borderRadius: 10, paddingVertical: 14, alignItems: 'center', marginTop: 20 },
  modalBtnText: { color: '#fff', fontSize: 16, fontWeight: '600' },
  modalCancel: { alignItems: 'center', marginTop: 12, paddingVertical: 8 },
  modalCancelText: { fontSize: 15, fontWeight: '500' },
});
