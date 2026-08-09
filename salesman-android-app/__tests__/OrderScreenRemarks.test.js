/**
 * The optional Remarks field on the New Order screen.
 *
 * A salesman often knows something the order itself cannot express — the shop
 * was shut, delivery is wanted after six, the price was queried. These cover
 * that the field is genuinely optional and that what is typed reaches the API
 * and comes back on the order.
 */

import React from 'react';
import { render, fireEvent, waitFor, screen } from '@testing-library/react-native';
import { ThemeProvider } from '../src/context/ThemeContext';
import OrderScreen from '../src/screens/OrderScreen';
import { clientAPI, catalogAPI, orderAPI } from '../src/services/api';

// The first render in a React Native suite pays a one-off cost detecting host
// component names and warming the transform cache.
jest.setTimeout(30000);

jest.mock('../src/services/api', () => ({
  clientAPI: { list: jest.fn() },
  catalogAPI: { list: jest.fn() },
  orderAPI: { placeOrder: jest.fn() },
}));

const CLIENT = {
  client_id: 'client-1',
  business_name: 'Ramesh General Store',
  phone_number: '+919811223344',
  address: '12 MG Road',
  latitude: 28.6139,
  longitude: 77.209,
  imageUrl: null,
  is_active: true,
};

// A catalogue entry, not an inventory row: the order screen now builds from
// products, services and bundles through one endpoint.
const PRODUCT = {
  kind: 'product',
  id: 'prod-1',
  name: 'Anchor Bolt',
  category: 'Hardware',
  price: '12.50',
  list_total: '12.50',
  savings: '0.00',
  stock: 40,
  duration_minutes: null,
  components: null,
};

const renderScreen = () =>
  render(
    <ThemeProvider>
      <OrderScreen navigation={{ navigate: jest.fn() }} />
    </ThemeProvider>
  );

/** Get an order to the point where it can be placed. */
async function buildOrder() {
  await waitFor(() => expect(screen.getByText('Select a client *')).toBeTruthy());
  fireEvent.press(screen.getByText('Select a client *'));
  await waitFor(() => expect(screen.getAllByText(CLIENT.business_name).length).toBeGreaterThan(0));
  fireEvent.press(screen.getAllByText(CLIENT.business_name)[0]);

  fireEvent.press(screen.getByText('Browse & Add Products'));
  // The name is rendered with a kind icon in front of it, so match loosely.
  await waitFor(() => expect(screen.getAllByText(new RegExp(PRODUCT.name)).length).toBeGreaterThan(0));
  fireEvent.press(screen.getAllByText(new RegExp(PRODUCT.name))[0]);
}

const placeOrder = () =>
  fireEvent.press(screen.getByText(/Place Order \(/));

const payload = () => orderAPI.placeOrder.mock.calls[0][0];

beforeEach(() => {
  jest.clearAllMocks();
  clientAPI.list.mockResolvedValue({ data: { clients: [CLIENT] } });
  catalogAPI.list.mockResolvedValue({ data: { items: [PRODUCT] } });
  orderAPI.placeOrder.mockResolvedValue({
    data: {
      order: {
        order_id: 'order-1',
        created_at: new Date().toISOString(),
        items: [{ item_kind: 'product', product_id: PRODUCT.id, quantity: 1, unit_price: '12.50' }],
      },
    },
  });
});

describe('the remarks field', () => {
  test('is on the screen and marked optional', async () => {
    renderScreen();
    await waitFor(() => expect(screen.getByText('Remarks (optional)')).toBeTruthy());
    expect(screen.getByLabelText('Remarks')).toBeTruthy();
  });

  test('starts empty', async () => {
    renderScreen();
    await waitFor(() => expect(screen.getByLabelText('Remarks')).toBeTruthy());
    expect(screen.getByLabelText('Remarks').props.value).toBe('');
  });

  test('is multiline, since a note is rarely one short phrase', async () => {
    renderScreen();
    await waitFor(() => expect(screen.getByLabelText('Remarks')).toBeTruthy());
    expect(screen.getByLabelText('Remarks').props.multiline).toBe(true);
  });

  test('stops at the length the server accepts', async () => {
    renderScreen();
    await waitFor(() => expect(screen.getByLabelText('Remarks')).toBeTruthy());
    // Matching the validator means the field stops before a 400 does.
    expect(screen.getByLabelText('Remarks').props.maxLength).toBe(500);
  });

  test('shows how much room is left', async () => {
    renderScreen();
    await waitFor(() => expect(screen.getByLabelText('Remarks')).toBeTruthy());
    expect(screen.getByText('0/500')).toBeTruthy();

    fireEvent.changeText(screen.getByLabelText('Remarks'), 'Shop shut');
    await waitFor(() => expect(screen.getByText('9/500')).toBeTruthy());
  });
});

describe('placing an order', () => {
  test('sends the remarks when written', async () => {
    renderScreen();
    await buildOrder();

    fireEvent.changeText(screen.getByLabelText('Remarks'), 'Shop shut, left with the neighbour');
    placeOrder();

    await waitFor(() => expect(orderAPI.placeOrder).toHaveBeenCalled());
    expect(payload().remarks).toBe('Shop shut, left with the neighbour');
  });

  test('omits the field entirely when left blank', async () => {
    renderScreen();
    await buildOrder();

    placeOrder();

    await waitFor(() => expect(orderAPI.placeOrder).toHaveBeenCalled());
    // Absent rather than '', so the column stays NULL.
    expect(payload()).not.toHaveProperty('remarks');
  });

  test('whitespace alone counts as blank', async () => {
    renderScreen();
    await buildOrder();

    fireEvent.changeText(screen.getByLabelText('Remarks'), '    ');
    placeOrder();

    await waitFor(() => expect(orderAPI.placeOrder).toHaveBeenCalled());
    expect(payload()).not.toHaveProperty('remarks');
  });

  test('trims what is sent', async () => {
    renderScreen();
    await buildOrder();

    fireEvent.changeText(screen.getByLabelText('Remarks'), '   call before 6pm   ');
    placeOrder();

    await waitFor(() => expect(orderAPI.placeOrder).toHaveBeenCalled());
    expect(payload().remarks).toBe('call before 6pm');
  });

  test('the order still carries its client and items', async () => {
    renderScreen();
    await buildOrder();

    fireEvent.changeText(screen.getByLabelText('Remarks'), 'note');
    placeOrder();

    await waitFor(() => expect(orderAPI.placeOrder).toHaveBeenCalled());
    expect(payload().clientId).toBe(CLIENT.client_id);
    // Lines name their kind now, so one order can mix parts, labour and bundles.
    expect(payload().items).toEqual([{ kind: 'product', id: PRODUCT.id, quantity: 1 }]);
  });
});

describe('the confirmation summary', () => {
  test('shows the remarks the server stored', async () => {
    orderAPI.placeOrder.mockResolvedValue({
      data: {
        order: {
          order_id: 'order-1',
          created_at: new Date().toISOString(),
          remarks: 'Shop shut, left with the neighbour',
          items: [{ item_kind: 'product', product_id: PRODUCT.id, quantity: 1, unit_price: '12.50' }],
        },
      },
    });

    renderScreen();
    await buildOrder();
    fireEvent.changeText(screen.getByLabelText('Remarks'), 'Shop shut, left with the neighbour');
    placeOrder();

    await waitFor(() => expect(screen.getByText('Remarks')).toBeTruthy());
    expect(screen.getByText('Shop shut, left with the neighbour')).toBeTruthy();
  });

  test('leaves the row out when there is no note', async () => {
    renderScreen();
    await buildOrder();
    placeOrder();

    await waitFor(() => expect(screen.getByText('Order Placed!')).toBeTruthy());
    // 'Remarks (optional)' is the input label on the form behind the modal —
    // an exact match is what distinguishes the summary row.
    expect(screen.queryByText('Remarks')).toBeNull();
  });
});
