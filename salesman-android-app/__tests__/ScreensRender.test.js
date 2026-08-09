/**
 * Every tab screen renders.
 *
 * Written after MapScreen shipped using `insets` without declaring it, which
 * crashed the app on launch with "Property 'insets' doesn't exist". Nothing
 * caught it: the other suites each drive one screen deeply, and the home
 * screen had no test at all, so a plain reference error reached a device.
 *
 * These assert almost nothing about behaviour on purpose. They exist to catch
 * the class of mistake that stops a screen mounting — an undeclared variable,
 * a hook that was imported but never called, a missing provider.
 */

import React from 'react';
import { render, screen, waitFor } from '@testing-library/react-native';
import { ThemeProvider } from '../src/context/ThemeContext';

import MapScreen from '../src/screens/MapScreen';
import InventoryScreen from '../src/screens/InventoryScreen';
import OrderScreen from '../src/screens/OrderScreen';
import MyOrdersScreen from '../src/screens/MyOrdersScreen';
import ProfileScreen from '../src/screens/ProfileScreen';

import AsyncStorage from '@react-native-async-storage/async-storage';
import { catalogAPI, clientAPI, orderAPI, locationAPI } from '../src/services/api';

jest.setTimeout(30000);

jest.mock('../src/services/api', () => ({
  catalogAPI: { list: jest.fn() },
  clientAPI: { list: jest.fn() },
  orderAPI: { placeOrder: jest.fn(), myOrders: jest.fn(), myStats: jest.fn(), getById: jest.fn() },
  // ProfileScreen reads its own details from storage and only calls the API
  // to save, so authAPI is what it imports.
  authAPI: { updateProfile: jest.fn(), changePassword: jest.fn() },
  locationAPI: { report: jest.fn(), setTracking: jest.fn(), batchReport: jest.fn() },
  isNetworkError: () => false,
}));

jest.mock('react-native-maps', () => {
  const React = require('react');
  const { View } = require('react-native');
  const Mock = (props) => React.createElement(View, props, props.children);
  return { __esModule: true, default: Mock, Marker: Mock, PROVIDER_GOOGLE: 'google' };
});

jest.mock('@react-navigation/native', () => {
  const React = require('react');
  return {
    // Runs the callback, the way focusing the screen does. A no-op mock means
    // any screen that loads inside useFocusEffect never loads at all, and sits
    // on its spinner forever — which looks like a passing render test but
    // exercises nothing.
    useFocusEffect: (cb) => React.useEffect(cb, [cb]),
    useNavigation: () => ({ navigate: jest.fn() }),
  };
});

const navigation = { navigate: jest.fn(), reset: jest.fn() };

// Each screen pairs with something only its *main* render produces.
//
// Four of the five show a spinner while they load, and asserting merely that
// the tree is non-empty passes on that spinner — which is how the first
// version of this file passed against the very bug it was written for. The
// marker forces the render that actually uses the hooks.
const SCREENS = [
  ['Home', MapScreen, /Hi,/],
  ['Inventory', InventoryScreen, /Catalogue/],
  ['New Order', OrderScreen, /New Order/],
  ['My Orders', MyOrdersScreen, /My Orders/],
  ['Profile', ProfileScreen, /Employee Code/],
];

beforeEach(() => {
  jest.clearAllMocks();
  catalogAPI.list.mockResolvedValue({ data: { items: [], counts: { products: 0, services: 0, bundles: 0 } } });
  clientAPI.list.mockResolvedValue({ data: { clients: [] } });
  orderAPI.myOrders.mockResolvedValue({ data: { orders: [] } });
  orderAPI.myStats.mockResolvedValue({ data: { total: 0, pending: 0 } });
  locationAPI.setTracking.mockResolvedValue({ data: {} });

  // Profile renders from storage, not from a fetch.
  AsyncStorage.getItem.mockImplementation(async (key) =>
    key === 'employee_data'
      ? JSON.stringify({
          name: 'Asha',
          phoneNumber: '+919811223344',
          countryCode: 'IN',
          employee_code: 'EMP-001',
          employeeCode: 'EMP-001',
        })
      : null
  );
});

describe.each(SCREENS)('%s', (name, Screen, marker) => {
  test('renders its content without throwing', async () => {
    render(
      <ThemeProvider>
        <Screen navigation={navigation} />
      </ThemeProvider>
    );

    // Waiting for the marker is what makes this meaningful: a reference error
    // in the main render surfaces here rather than being hidden behind a
    // spinner that never clears.
    await waitFor(() => expect(screen.getByText(marker)).toBeTruthy());
  });
});
