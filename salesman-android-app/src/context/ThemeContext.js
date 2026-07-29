import React, { createContext, useContext, useState, useEffect, useCallback } from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';

const THEME_KEY = 'app_theme_preference';

export const lightColors = {
  bg: '#f1f5f9',
  bgCard: '#ffffff',
  bgSecondary: '#f8fafc',
  bgMuted: '#f1f5f9',
  bgPrimary: '#6366f1',
  bgPrimaryLight: '#eef2ff',
  bgDanger: '#fee2e2',
  bgSuccess: '#dcfce7',
  bgWarning: '#fef3c7',
  bgInfo: '#dbeafe',

  text: '#0f172a',
  textSecondary: '#475569',
  textMuted: '#64748b',
  textLight: '#94a3b8',
  textWhite: '#ffffff',

  border: '#e2e8f0',
  borderLight: '#f1f5f9',
  borderPrimary: '#c7d2fe',

  primary: '#6366f1',
  success: '#22c55e',
  danger: '#ef4444',
  warning: '#f59e0b',
  info: '#0ea5e9',

  tabBarBg: '#ffffff',
  tabBarBorder: '#f1f5f9',
  tabActive: '#6366f1',
  tabInactive: '#94a3b8',

  modalOverlay: 'rgba(0,0,0,0.5)',
  shadow: '#000000',
  statusBar: 'dark',
  mapStyle: undefined,
};

export const darkColors = {
  bg: '#0f172a',
  bgCard: '#1e293b',
  bgSecondary: '#1e293b',
  bgMuted: '#334155',
  bgPrimary: '#818cf8',
  bgPrimaryLight: '#1e1b4b',
  bgDanger: '#450a0a',
  bgSuccess: '#052e16',
  bgWarning: '#451a03',
  bgInfo: '#172554',

  text: '#f1f5f9',
  textSecondary: '#cbd5e1',
  textMuted: '#94a3b8',
  textLight: '#64748b',
  textWhite: '#ffffff',

  border: '#334155',
  borderLight: '#1e293b',
  borderPrimary: '#3730a3',

  primary: '#818cf8',
  success: '#4ade80',
  danger: '#f87171',
  warning: '#fbbf24',
  info: '#38bdf8',

  tabBarBg: '#1e293b',
  tabBarBorder: '#334155',
  tabActive: '#818cf8',
  tabInactive: '#64748b',

  modalOverlay: 'rgba(0,0,0,0.7)',
  shadow: '#000000',
  statusBar: 'light',
  mapStyle: [
    { elementType: 'geometry', stylers: [{ color: '#242f3e' }] },
    { elementType: 'labels.text.fill', stylers: [{ color: '#746855' }] },
    { elementType: 'labels.text.stroke', stylers: [{ color: '#242f3e' }] },
    { featureType: 'administrative.locality', elementType: 'labels.text.fill', stylers: [{ color: '#d59563' }] },
    { featureType: 'poi', elementType: 'labels.text.fill', stylers: [{ color: '#d59563' }] },
    { featureType: 'poi.park', elementType: 'geometry', stylers: [{ color: '#263c3f' }] },
    { featureType: 'poi.park', elementType: 'labels.text.fill', stylers: [{ color: '#6b9a76' }] },
    { featureType: 'road', elementType: 'geometry', stylers: [{ color: '#38414e' }] },
    { featureType: 'road', elementType: 'geometry.stroke', stylers: [{ color: '#212a37' }] },
    { featureType: 'road', elementType: 'labels.text.fill', stylers: [{ color: '#9ca5b3' }] },
    { featureType: 'road.highway', elementType: 'geometry', stylers: [{ color: '#746855' }] },
    { featureType: 'road.highway', elementType: 'geometry.stroke', stylers: [{ color: '#1f2835' }] },
    { featureType: 'road.highway', elementType: 'labels.text.fill', stylers: [{ color: '#f3d19c' }] },
    { featureType: 'water', elementType: 'geometry', stylers: [{ color: '#17263c' }] },
    { featureType: 'water', elementType: 'labels.text.fill', stylers: [{ color: '#515c6d' }] },
    { featureType: 'water', elementType: 'labels.text.stroke', stylers: [{ color: '#17263c' }] },
  ],
};

const ThemeContext = createContext();

export function ThemeProvider({ children }) {
  const [isDark, setIsDark] = useState(false);

  useEffect(() => {
    (async () => {
      try {
        const stored = await AsyncStorage.getItem(THEME_KEY);
        if (stored !== null) {
          setIsDark(stored === 'dark');
        }
      } catch {}
    })();
  }, []);

  const toggleTheme = useCallback(async () => {
    setIsDark((prev) => {
      const next = !prev;
      AsyncStorage.setItem(THEME_KEY, next ? 'dark' : 'light').catch(() => {});
      return next;
    });
  }, []);

  const setTheme = useCallback(async (dark) => {
    setIsDark(dark);
    await AsyncStorage.setItem(THEME_KEY, dark ? 'dark' : 'light').catch(() => {});
  }, []);

  const colors = isDark ? darkColors : lightColors;

  return (
    <ThemeContext.Provider value={{ isDark, colors, toggleTheme, setTheme }}>
      {children}
    </ThemeContext.Provider>
  );
}

export function useTheme() {
  const ctx = useContext(ThemeContext);
  if (!ctx) throw new Error('useTheme must be used within ThemeProvider');
  return ctx;
}

export default ThemeContext;
