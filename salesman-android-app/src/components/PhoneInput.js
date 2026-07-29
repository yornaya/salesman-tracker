import React, { useState } from 'react';
import {
  View,
  Text,
  TextInput,
  TouchableOpacity,
  Modal,
  FlatList,
  StyleSheet,
} from 'react-native';
import { useTheme } from '../context/ThemeContext';
import { COUNTRIES, dialCodeFor, maxNationalDigits, sanitiseNational } from '../constants/countries';

/**
 * Phone field that keeps the dial code out of the editable text.
 *
 * Two modes:
 *  - `editableCountry` (login, code lookup): the dial code is a button that
 *    opens a country picker, because the app doesn't yet know which merchant
 *    the user belongs to.
 *  - fixed (profile, new order): the dial code comes from the signed-in
 *    employee's merchant and is display-only.
 *
 * `value` is always the national number — never prefixed. That is what stops
 * "+91" appearing in the input for merchants outside India.
 */
export default function PhoneInput({
  countryCode,
  onCountryChange,
  value,
  onChangeText,
  editableCountry = false,
  editable = true,
  placeholder,
  autoFocus = false,
}) {
  const { colors } = useTheme();
  const [pickerOpen, setPickerOpen] = useState(false);

  const dialCode = dialCodeFor(countryCode);
  const maxDigits = maxNationalDigits(countryCode);

  const selectCountry = (code) => {
    setPickerOpen(false);
    onCountryChange?.(code);
    // Re-clip: switching to a shorter format must not leave extra digits.
    onChangeText(sanitiseNational(value, code));
  };

  return (
    <>
      <View style={styles.row}>
        <TouchableOpacity
          style={[
            styles.prefix,
            { backgroundColor: colors.bgMuted, borderColor: colors.border },
            !editableCountry && styles.prefixStatic,
          ]}
          onPress={() => editableCountry && setPickerOpen(true)}
          disabled={!editableCountry || !editable}
          accessibilityRole={editableCountry ? 'button' : 'text'}
          accessibilityLabel={
            editableCountry ? `Country code ${dialCode}, tap to change` : `Country code ${dialCode}`
          }
        >
          <Text style={[styles.prefixText, { color: colors.text }]}>{dialCode}</Text>
          {editableCountry && (
            <Text style={[styles.chevron, { color: colors.textMuted }]}>▾</Text>
          )}
        </TouchableOpacity>

        <TextInput
          style={[
            styles.input,
            { backgroundColor: colors.bgSecondary, borderColor: colors.border, color: colors.text },
          ]}
          value={value}
          onChangeText={(v) => onChangeText(sanitiseNational(v, countryCode))}
          keyboardType="number-pad"
          maxLength={maxDigits}
          editable={editable}
          autoFocus={autoFocus}
          accessibilityLabel={`Phone number, ${dialCode}`}
        />
      </View>

      <Modal visible={pickerOpen} animationType="slide" transparent onRequestClose={() => setPickerOpen(false)}>
        <View style={[styles.modalOverlay, { backgroundColor: colors.modalOverlay }]}>
          <View style={[styles.modalCard, { backgroundColor: colors.bgCard }]}>
            <Text style={[styles.modalTitle, { color: colors.text }]}>Select Country</Text>
            <FlatList
              data={COUNTRIES}
              keyExtractor={(item) => item.code}
              renderItem={({ item }) => {
                const selected = item.code === countryCode;
                return (
                  <TouchableOpacity
                    style={[styles.countryRow, { borderBottomColor: colors.border }]}
                    onPress={() => selectCountry(item.code)}
                  >
                    <Text style={[styles.countryName, { color: colors.text }]}>{item.name}</Text>
                    <Text style={[styles.countryDial, { color: selected ? colors.primary : colors.textMuted }]}>
                      {item.dialCode}
                      {selected ? '  ✓' : ''}
                    </Text>
                  </TouchableOpacity>
                );
              }}
            />
            <TouchableOpacity style={styles.cancel} onPress={() => setPickerOpen(false)}>
              <Text style={[styles.cancelText, { color: colors.textMuted }]}>Cancel</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>
    </>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'stretch' },
  prefix: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 12,
    borderWidth: 1,
    borderRightWidth: 0,
    borderTopLeftRadius: 8,
    borderBottomLeftRadius: 8,
  },
  prefixStatic: { opacity: 0.9 },
  prefixText: { fontSize: 16, fontWeight: '600' },
  chevron: { fontSize: 12, marginLeft: 4 },
  input: {
    flex: 1,
    borderWidth: 1,
    borderTopRightRadius: 8,
    borderBottomRightRadius: 8,
    paddingHorizontal: 14,
    paddingVertical: 12,
    fontSize: 16,
  },

  modalOverlay: { flex: 1, justifyContent: 'flex-end' },
  modalCard: {
    maxHeight: '70%',
    borderTopLeftRadius: 20,
    borderTopRightRadius: 20,
    padding: 20,
  },
  modalTitle: { fontSize: 18, fontWeight: '700', marginBottom: 12 },
  countryRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: 14,
    borderBottomWidth: 1,
  },
  countryName: { fontSize: 16, flex: 1 },
  countryDial: { fontSize: 15, fontWeight: '600' },
  cancel: { alignItems: 'center', paddingVertical: 14 },
  cancelText: { fontSize: 15, fontWeight: '500' },
});
