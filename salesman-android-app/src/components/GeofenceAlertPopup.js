import React, { useState } from 'react';
import { View, Text, StyleSheet, Dimensions, TouchableOpacity } from 'react-native';
import useGeofenceStatus from '../hooks/useGeofenceStatus';

const { height: SCREEN_HEIGHT } = Dimensions.get('window');

const formatDistance = (m) =>
  m >= 1000 ? `${(m / 1000).toFixed(1)} km` : `${Math.round(m)} m`;

/**
 * The attention-grabbing half of the out-of-area warning.
 *
 * Floats over the middle of the viewport so it cannot be missed or scrolled
 * past, and can be dismissed once read — the pinned banner underneath keeps
 * the fact on screen after that, so dismissing loses nothing.
 *
 * MUST be mounted outside any ScrollView. An absolutely positioned child of a
 * scroll view is placed against its *content*, so inside one this would drift
 * off with the scroll instead of holding its place on the screen.
 */
export default function GeofenceAlertPopup() {
  const state = useGeofenceStatus();
  // Records which reading was dismissed, not "dismissed forever" — a newer
  // verdict brings the popup back, so a salesman who keeps going gets told
  // again rather than being silently ignored.
  const [dismissedAt, setDismissedAt] = useState(0);

  if (!state?.outside) return null;
  if (dismissedAt >= (state.at || 0)) return null;

  return (
    <View style={styles.overlay} pointerEvents="box-none">
      <View style={styles.card} accessibilityRole="alert">
        <Text style={styles.icon}>📍</Text>
        <Text style={styles.title}>Outside your working area</Text>
        <Text style={styles.body}>
          You are {formatDistance(state.overshootM)} beyond the{' '}
          {formatDistance(state.radiusM)} area you were assigned.
        </Text>
        <Text style={styles.note}>Your merchant has been notified.</Text>

        <TouchableOpacity
          style={styles.dismiss}
          onPress={() => setDismissedAt(state.at || Date.now())}
          accessibilityLabel="Dismiss working area warning"
        >
          <Text style={styles.dismissText}>Dismiss</Text>
        </TouchableOpacity>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  // box-none lets touches through everywhere except the card itself, so the
  // screen underneath stays usable while this is up.
  overlay: {
    position: 'absolute',
    top: SCREEN_HEIGHT * 0.3,
    left: 0,
    right: 0,
    alignItems: 'center',
    zIndex: 100,
    elevation: 100,
  },
  card: {
    width: '86%',
    backgroundColor: '#fef2f2',
    borderWidth: 1,
    borderColor: '#fecaca',
    borderLeftWidth: 5,
    borderLeftColor: '#dc2626',
    borderRadius: 14,
    paddingVertical: 18,
    paddingHorizontal: 20,
    alignItems: 'center',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 6 },
    shadowOpacity: 0.22,
    shadowRadius: 16,
    elevation: 12,
  },
  icon: { fontSize: 26, marginBottom: 6 },
  title: {
    fontSize: 16, fontWeight: '700', color: '#b91c1c',
    marginBottom: 6, textAlign: 'center',
  },
  body: { fontSize: 13, color: '#7f1d1d', lineHeight: 19, textAlign: 'center' },
  note: {
    fontSize: 12, color: '#9f1239', marginTop: 6, textAlign: 'center',
    fontStyle: 'italic',
  },
  dismiss: {
    marginTop: 14,
    backgroundColor: '#dc2626',
    borderRadius: 8,
    paddingVertical: 8,
    paddingHorizontal: 22,
  },
  dismissText: { color: '#fff', fontSize: 13, fontWeight: '600' },
});
