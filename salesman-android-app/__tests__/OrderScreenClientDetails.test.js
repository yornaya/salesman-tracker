/**
 * The New Order screen's client details popup.
 *
 * A salesman can only order for clients the merchant added, so the storefront
 * photo is often the only way to confirm they are at the right shop. These
 * cover the Details button and what the popup shows.
 */

import React from 'react';
import { render, fireEvent, waitFor, screen } from '@testing-library/react-native';
import { ThemeProvider } from '../src/context/ThemeContext';
import OrderScreen from '../src/screens/OrderScreen';
import { clientAPI, inventoryAPI, orderAPI } from '../src/services/api';

// The first render in a React Native suite pays a one-off cost detecting host
// component names and warming the transform cache — well past Jest's 5s default.
jest.setTimeout(30000);

jest.mock('../src/services/api', () => ({
  clientAPI: { list: jest.fn() },
  inventoryAPI: { list: jest.fn() },
  orderAPI: { placeOrder: jest.fn() },
}));

const CLIENT = {
  client_id: 'client-1',
  business_name: 'Ramesh General Store',
  phone_number: '+919811223344',
  address: '12 MG Road',
  latitude: 28.6139,
  longitude: 77.209,
  imageUrl: '/uploads/clients/abc123.jpg',
  is_active: true,
};

const renderScreen = () =>
  render(
    <ThemeProvider>
      <OrderScreen navigation={{ navigate: jest.fn() }} />
    </ThemeProvider>
  );

/** Pick a client through the picker, the way a salesman would. */
async function selectClient(name = CLIENT.business_name) {
  await waitFor(() => expect(screen.getByText('Select a client *')).toBeTruthy());
  fireEvent.press(screen.getByText('Select a client *'));
  await waitFor(() => expect(screen.getAllByText(name).length).toBeGreaterThan(0));
  fireEvent.press(screen.getAllByText(name)[0]);
}

beforeEach(() => {
  jest.clearAllMocks();
  clientAPI.list.mockResolvedValue({ data: { clients: [CLIENT] } });
  inventoryAPI.list.mockResolvedValue({ data: { products: [] } });
});

describe('client details popup', () => {
  test('the Details button only appears once a client is selected', async () => {
    renderScreen();

    await waitFor(() => expect(screen.getByText('Select a client *')).toBeTruthy());
    expect(screen.queryByText('Details')).toBeNull();

    await selectClient();
    expect(screen.getByText('Details')).toBeTruthy();
  });

  test('opens the popup showing the storefront photo', async () => {
    renderScreen();
    await selectClient();

    fireEvent.press(screen.getByText('Details'));

    const photo = await screen.findByLabelText(`Storefront of ${CLIENT.business_name}`);
    expect(photo.props.source.uri).toContain('/uploads/clients/abc123.jpg');
  });

  test('renders the photo as a square, per the 1:1 requirement', async () => {
    renderScreen();
    await selectClient();
    fireEvent.press(screen.getByText('Details'));

    const photo = await screen.findByLabelText(`Storefront of ${CLIENT.business_name}`);
    const style = Array.isArray(photo.props.style)
      ? Object.assign({}, ...photo.props.style.filter(Boolean))
      : photo.props.style;

    expect(style.width).toBe(style.height);
    expect(style.width).toBeGreaterThan(0);
    expect(photo.props.resizeMode).toBe('cover');
  });

  test('shows the client details below the photo', async () => {
    renderScreen();
    await selectClient();
    fireEvent.press(screen.getByText('Details'));

    await waitFor(() => expect(screen.getByText('Phone')).toBeTruthy());
    expect(screen.getByText(CLIENT.phone_number)).toBeTruthy();
    expect(screen.getByText('Address')).toBeTruthy();
    expect(screen.getByText(CLIENT.address)).toBeTruthy();
    expect(screen.getByText('Location')).toBeTruthy();
    expect(screen.getByText('28.613900, 77.209000')).toBeTruthy();
  });

  test('falls back to a placeholder when the client has no photo', async () => {
    clientAPI.list.mockResolvedValue({
      data: { clients: [{ ...CLIENT, imageUrl: null }] },
    });

    renderScreen();
    await selectClient();
    fireEvent.press(screen.getByText('Details'));

    await waitFor(() => expect(screen.getByText('No storefront photo')).toBeTruthy());
    expect(screen.queryByLabelText(`Storefront of ${CLIENT.business_name}`)).toBeNull();
  });

  test('closes again', async () => {
    renderScreen();
    await selectClient();
    fireEvent.press(screen.getByText('Details'));

    await waitFor(() => expect(screen.getByText('Close')).toBeTruthy());
    fireEvent.press(screen.getByText('Close'));

    await waitFor(() => expect(screen.queryByText('No storefront photo')).toBeNull());
    // The row underneath is still intact, with the client still selected.
    expect(screen.getByText('Details')).toBeTruthy();
  });

  // The row holds two targets; tapping Details must not also reopen the picker.
  test('Details does not reopen the client picker', async () => {
    renderScreen();
    await selectClient();

    fireEvent.press(screen.getByText('Details'));

    await waitFor(() => expect(screen.getByText('Close')).toBeTruthy());
    expect(screen.queryByText('Select Client')).toBeNull();
  });
});
