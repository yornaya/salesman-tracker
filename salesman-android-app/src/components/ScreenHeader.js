import React from 'react';
import { View, Text, StyleSheet } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTheme } from '../context/ThemeContext';

/**
 * The title block every tab screen starts with.
 *
 * The tab navigator runs with headerShown: false, so each screen draws its own
 * title — and every one of them started at y=0, which on a phone is behind the
 * clock and the signal icons. This adds the status bar's height once, in one
 * place, so the four screens cannot drift apart on it again.
 *
 * A small extra gap goes on top of the inset: sitting text flush against the
 * status bar is technically clear of it but still reads as cramped.
 */
const GAP_BELOW_STATUS_BAR = 8;

export default function ScreenHeader({ title, subtitle, children }) {
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();

  return (
    <View style={[styles.header, { paddingTop: insets.top + GAP_BELOW_STATUS_BAR }]}>
      {children}
      <Text style={[styles.title, { color: colors.text }]}>{title}</Text>
      {subtitle ? (
        <Text style={[styles.subtitle, { color: colors.textMuted }]}>{subtitle}</Text>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  header: { paddingHorizontal: 20, paddingBottom: 4 },
  title: { fontSize: 22, fontWeight: '700' },
  subtitle: { fontSize: 14, marginTop: 2 },
});
