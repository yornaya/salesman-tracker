import React from 'react';
import { View, Text, StyleSheet } from 'react-native';
import useGeofenceStatus from '../hooks/useGeofenceStatus';

const formatDistance = (m) =>
  m >= 1000 ? `${(m / 1000).toFixed(1)} km` : `${Math.round(m)} m`;

/**
 * The persistent half of the out-of-area warning.
 *
 * Deliberately not dismissible and deliberately plain: this is the one that
 * stays for as long as the salesman is outside their working area, so it has
 * to be quiet enough to live with. The popup carries the urgency; this
 * carries the fact.
 *
 * Renders nothing when they are inside, unfenced, or not tracking.
 */
export default function GeofenceBanner() {
  const state = useGeofenceStatus();

  if (!state?.outside) return null;

  return (
    <View style={styles.banner} accessibilityRole="alert">
      <Text style={styles.title}>📍 Outside your working area</Text>
      <Text style={styles.body}>
        {formatDistance(state.overshootM)} beyond the {formatDistance(state.radiusM)} area
        you were assigned. Your merchant has been notified.
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  banner: {
    backgroundColor: '#fef2f2',
    borderLeftWidth: 4,
    borderLeftColor: '#ef4444',
    borderRadius: 8,
    padding: 12,
    marginHorizontal: 16,
    // Close to the greeting card below it. The screen's scroll content already
    // carries the status bar inset, so this is a visual gap, not a safety one.
    marginBottom: 8,
  },
  title: { fontSize: 14, fontWeight: '700', color: '#b91c1c', marginBottom: 2 },
  body: { fontSize: 12, color: '#7f1d1d', lineHeight: 17 },
});
