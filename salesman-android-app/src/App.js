import React, { useEffect, useState } from 'react';
import { StatusBar } from 'expo-status-bar';
import { ActivityIndicator, LogBox, View } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { endSession } from './utils/trackingTime';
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
      // Bank the running session BEFORE clearing anything, so the timer
      // doesn't reset to 0 on re-login.
      try {
        await endSession();
      } catch (err) {
        console.warn('Failed to save tracking data on logout:', err.message);
      }

      // Stop BEFORE clearing auth. stopBackgroundTracking tells the server the
      // salesman has gone offline so their pin leaves the merchant's map, and
      // that call needs the token — clearing auth first made it a 401, which
      // the interceptor would then bounce back into this same callback.
      //
      // Guarded regardless: signing out must always finish. When this threw
      // (Expo Go rejects stopLocationUpdatesAsync for a task it never
      // registered) clearAuth never ran, so the app stayed signed in against a
      // dead session and retried until the rate limiter cut it off.
      try {
        await stopBackgroundTracking();
      } catch (err) {
        console.warn('Could not stop tracking during logout:', err.message);
      }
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
    // Outermost: useSafeAreaInsets() reads from this, and without it every
    // inset in the app silently reports zero.
    <SafeAreaProvider>
      <ThemeProvider>
        <AppContent />
      </ThemeProvider>
    </SafeAreaProvider>
  );
}
