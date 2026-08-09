import React from 'react';
import { NavigationContainer, createNavigationContainerRef } from '@react-navigation/native';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import { createBottomTabNavigator } from '@react-navigation/bottom-tabs';
import { Text } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTheme } from '../context/ThemeContext';

export const navigationRef = createNavigationContainerRef();

import LoginScreen from '../screens/LoginScreen';
import EmployeeCodeTab from '../screens/EmployeeCodeTab';
import InventoryScreen from '../screens/InventoryScreen';
import OrderScreen from '../screens/OrderScreen';
import MyOrdersScreen from '../screens/MyOrdersScreen';
import MapScreen from '../screens/MapScreen';
import ProfileScreen from '../screens/ProfileScreen';

const Stack = createNativeStackNavigator();
const Tab = createBottomTabNavigator();

function TabIcon({ label, focused }) {
  const icons = {
    Home: '🏠',
    Inventory: '📦',
    'New Order': '🛒',
    'My Orders': '📋',
    Profile: '👤',
  };
  return (
    <Text style={{ fontSize: focused ? 22 : 20, opacity: focused ? 1 : 0.5 }}>
      {icons[label] || '📄'}
    </Text>
  );
}

// The bar itself, before anything the system reserves underneath it.
const TAB_BAR_HEIGHT = 60;

function MainTabs() {
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();

  return (
    <Tab.Navigator
      screenOptions={({ route }) => ({
        tabBarIcon: ({ focused }) => <TabIcon label={route.name} focused={focused} />,
        tabBarActiveTintColor: colors.primary,
        tabBarInactiveTintColor: colors.tabInactive,
        tabBarStyle: {
          backgroundColor: colors.tabBarBg,
          borderTopWidth: 1,
          borderTopColor: colors.tabBarBorder,
          // Grow by whatever the system reserves at the bottom — the gesture
          // pill on a gesture-nav phone, nothing on a button-nav one. A fixed
          // height put the labels underneath the pill.
          paddingBottom: 8 + insets.bottom,
          paddingTop: 8,
          height: TAB_BAR_HEIGHT + insets.bottom,
        },
        tabBarLabelStyle: {
          fontSize: 11,
          fontWeight: '600',
        },
        headerShown: false,
      })}
    >
      <Tab.Screen name="Home" component={MapScreen} />
      <Tab.Screen name="Inventory" component={InventoryScreen} />
      <Tab.Screen name="New Order" component={OrderScreen} />
      <Tab.Screen name="My Orders" component={MyOrdersScreen} />
      <Tab.Screen name="Profile" component={ProfileScreen} />
    </Tab.Navigator>
  );
}

/**
 * @param {object}  props
 * @param {boolean} props.isSignedIn - a stored token was found at startup, so
 *   skip the login screen instead of making the salesman sign in every launch.
 */
export default function AppNavigator({ isSignedIn = false }) {
  return (
    <NavigationContainer ref={navigationRef}>
      <Stack.Navigator
        screenOptions={{
          headerShown: false,
        }}
        initialRouteName={isSignedIn ? 'MainTabs' : 'Login'}
      >
        <Stack.Screen name="Login" component={LoginScreen} />
        <Stack.Screen name="EmployeeCode" component={EmployeeCodeTab} />
        <Stack.Screen name="MainTabs" component={MainTabs} />
      </Stack.Navigator>
    </NavigationContainer>
  );
}
