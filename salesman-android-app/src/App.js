import React, { useEffect, useState } from 'react';
import { StatusBar } from 'expo-status-bar';
import { ActivityIndicator, LogBox, View } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { ThemeProvider, useTheme } from './context/ThemeContext';
import AppNavigator, { navigationRef } from './navigation/AppNavigator';
import { loadAuth, clearAuth } from './services/authService';
import {
  flushLocationQueue,
  stopBackgroundTracking,
} from './location/backgroundLocationTracker';

// Suppress some common warnings in Expo
LogBox.ignoreLogs([
  'AsyncStorage has been extracted from react-native core',
  'Remote debugger',
]);

function AppContent() {
  const { colors } = useTheme();
  // null = still checking storage; the navigator waits so it can pick the right
  // initial route instead of always dumping a signed-in user on Login.
  const [isSignedIn, setIsSignedIn] = useState(null);

  useEffect(() => {
    const init = async () => {
      try {
        const { token } = await loadAuth();
        setIsSignedIn(Boolean(token));
        if (token) {
          // Try to flush any offline location queue
          await flushLocationQueue();
        }
      } catch (err) {
        console.warn('App init warning:', err.message);
        setIsSignedIn(false);
      }
    };
    init();

    // Set global logout callback so API interceptor can force logout on 403.
    global.logoutCallback = async () => {
      // Save the current tracking session's elapsed time to cumulative BEFORE
      // clearing anything, so the timer doesn't reset to 0 on re-login.
      try {
        const sessionStartStr = await AsyncStorage.getItem('tracking_session_start');
        if (sessionStartStr) {
          const sessionStart = parseInt(sessionStartStr, 10);
          const elapsed = Math.floor((Date.now() - sessionStart) / 1000);
          const cumulativeStr = await AsyncStorage.getItem('tracking_cumulative_seconds');
          const cumulative = parseInt(cumulativeStr, 10) || 0;
          const newTotal = Math.min(cumulative + elapsed, 86400);
          await AsyncStorage.setItem('tracking_cumulative_seconds', String(newTotal));
          await AsyncStorage.removeItem('tracking_session_start');
        }
      } catch (err) {
        console.warn('Failed to save tracking data on logout:', err.message);
      }

      // Stop BEFORE clearing auth. stopBackgroundTracking tells the server the
      // salesman has gone offline so their pin leaves the merchant's map, and
      // that call needs the token — clearing auth first made it a 401, which
      // the interceptor would then bounce back into this same callback.
      await stopBackgroundTracking();
      await clearAuth();

      if (navigationRef.current) {
        navigationRef.current.reset({
          index: 0,
          routes: [{ name: 'Login' }],
        });
      }
    };

    return () => {
      global.logoutCallback = null;
    };
  }, []);

  if (isSignedIn === null) {
    return (
      <View style={{ flex: 1, justifyContent: 'center', alignItems: 'center', backgroundColor: colors.bg }}>
        <StatusBar style={colors.statusBar} />
        <ActivityIndicator size="large" color={colors.primary} />
      </View>
    );
  }

  return (
    <>
      <StatusBar style={colors.statusBar} />
      <AppNavigator isSignedIn={isSignedIn} />
    </>
  );
}

export default function App() {
  return (
    <ThemeProvider>
      <AppContent />
    </ThemeProvider>
  );
}
