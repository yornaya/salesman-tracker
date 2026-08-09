/**
 * Ordering across the whole catalogue.
 *
 * A computer shop sells parts, labour and bundles of both. The picker shows
 * one kind at a time, grouped by category — there is no "All", because a
 * salesman is either pricing hardware or quoting a job, and a merged list gets
 * in the way of both.
 */

import React from 'react';
import { render, fireEvent, waitFor, screen } from '@testing-library/react-native';
import { ThemeProvider } from '../src/context/ThemeContext';
import OrderScreen from '../src/screens/OrderScreen';
import { clientAPI, catalogAPI, orderAPI } from '../src/services/api';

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

const BOLT = {
  kind: 'product', id: 'p1', name: 'Anchor Bolt', category: 'Hardware',
  price: '12.50', list_total: '12.50', savings: '0.00',
  stock: 40, duration_minutes: null, components: null,
};

const HINGE = {
  kind: 'product', id: 'p3', name: 'Brass Hinge', category: 'Hardware',
  price: '8.75', list_total: '8.75', savings: '0.00',
  stock: 55, duration_minutes: null, components: null,
};

const SOLD_OUT = {
  kind: 'product', id: 'p2', name: 'Zinc Sheet', category: 'Metals',
  price: '99.00', list_total: '99.00', savings: '0.00',
  stock: 0, duration_minutes: null, components: null,
};

const ODDMENT = {
  kind: 'product', id: 'p4', name: 'Spare Washer', category: null,
  price: '1.00', list_total: '1.00', savings: '0.00',
  stock: 500, duration_minutes: null, components: null,
};

const LABOUR = {
  kind: 'service', id: 's1', name: 'Assembly', category: 'Labour',
  price: '1500.00', list_total: '1500.00', savings: '0.00',
  // null, not 0 — labour is not stock-tracked.
  stock: null, duration_minutes: 90, components: null,
};

const COMBO = {
  kind: 'bundle', id: 'b1', name: 'Gaming Build', category: 'Builds',
  price: '46350.00', list_total: '51500.00', savings: '5150.00',
  stock: 4, duration_minutes: null,
  components: [
    { kind: 'product', id: 'p1', name: 'CPU i5', quantity: 1, unit_price: '18000.00' },
    { kind: 'service', id: 's1', name: 'Assembly', quantity: 1, unit_price: '1500.00' },
  ],
};

// In the order the server sends it: category, then name, uncategorised last.
const CATALOGUE = [COMBO, BOLT, HINGE, LABOUR, SOLD_OUT, ODDMENT];

const renderScreen = () =>
  render(
    <ThemeProvider>
      <OrderScreen navigation={{ navigate: jest.fn() }} />
    </ThemeProvider>
  );

async function selectClient() {
  await waitFor(() => expect(screen.getByText('Select a client *')).toBeTruthy());
  fireEvent.press(screen.getByText('Select a client *'));
  await waitFor(() => expect(screen.getAllByText(CLIENT.business_name).length).toBeGreaterThan(0));
  fireEvent.press(screen.getAllByText(CLIENT.business_name)[0]);
}

async function openPicker() {
  fireEvent.press(screen.getByText('Browse & Add Products'));
  await waitFor(() => expect(catalogAPI.list).toHaveBeenCalled());
}

const showKind = (label) => fireEvent.press(screen.getByLabelText(`Show ${label}`));

/** Names render with a kind icon in front, so match loosely. */
const pick = (name) => fireEvent.press(screen.getAllByText(new RegExp(name))[0]);

const payload = () => orderAPI.placeOrder.mock.calls[0][0];

beforeEach(() => {
  jest.clearAllMocks();
  clientAPI.list.mockResolvedValue({ data: { clients: [CLIENT] } });
  catalogAPI.list.mockResolvedValue({ data: { items: CATALOGUE } });
  orderAPI.placeOrder.mockResolvedValue({
    data: { order: { order_id: 'o1', created_at: new Date().toISOString(), items: [] } },
  });
});

describe('the catalogue picker', () => {
  test('reads everything sellable in one call', async () => {
    renderScreen();
    await selectClient();
    await openPicker();

    // One request, not three the screen would have to merge itself.
    expect(catalogAPI.list).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(screen.getByText(/Anchor Bolt/)).toBeTruthy());
  });

  test('opens on parts, with no All option', async () => {
    renderScreen();
    await selectClient();
    await openPicker();

    await waitFor(() => expect(screen.getByText(/Anchor Bolt/)).toBeTruthy());
    // One kind at a time, on purpose.
    expect(screen.queryByLabelText('Show All')).toBeNull();
    expect(screen.queryByText(/Assembly/)).toBeNull();
    expect(screen.queryByText(/Gaming Build/)).toBeNull();
  });

  test('groups by category, uncategorised last', async () => {
    renderScreen();
    await selectClient();
    await openPicker();

    await waitFor(() => expect(screen.getByText('Hardware')).toBeTruthy());
    expect(screen.getByText('Metals')).toBeTruthy();
    // A part with no category still needs a home, at the bottom.
    expect(screen.getByText('Uncategorised')).toBeTruthy();
  });

  test('shows stock for parts', async () => {
    renderScreen();
    await selectClient();
    await openPicker();

    await waitFor(() => expect(screen.getByText(/40 available/)).toBeTruthy());
  });

  test('gives labour no stock clause at all', async () => {
    renderScreen();
    await selectClient();
    await openPicker();
    showKind('Services');

    // Price and duration only: stock null must never read as "0 available".
    await waitFor(() => expect(screen.getByText(/₹1500\.00 · ~90 min$/)).toBeTruthy());
  });

  test('marks a part with no stock as out of stock', async () => {
    renderScreen();
    await selectClient();
    await openPicker();

    await waitFor(() => expect(screen.getByText(/Out of stock/)).toBeTruthy());
  });

  test('a sold-out part cannot be added', async () => {
    renderScreen();
    await selectClient();
    await openPicker();
    await waitFor(() => expect(screen.getByText(/Out of stock/)).toBeTruthy());

    pick('Zinc Sheet');

    expect(screen.queryByText(/Place Order \(1 item/)).toBeNull();
  });

  test('shows a bundle saving and what is inside it', async () => {
    renderScreen();
    await selectClient();
    await openPicker();
    showKind('Bundles');

    await waitFor(() => expect(screen.getByText(/saves ₹5150\.00/)).toBeTruthy());
    expect(screen.getByText(/CPU i5 ×1, Assembly ×1/)).toBeTruthy();
  });

  test('switches between kinds', async () => {
    renderScreen();
    await selectClient();
    await openPicker();
    await waitFor(() => expect(screen.getByText(/Anchor Bolt/)).toBeTruthy());

    showKind('Services');
    await waitFor(() => expect(screen.queryByText(/Anchor Bolt/)).toBeNull());
    expect(screen.getByText(/Assembly/)).toBeTruthy();

    showKind('Parts');
    await waitFor(() => expect(screen.getByText(/Anchor Bolt/)).toBeTruthy());
  });

  // The picker used to fetch only when its list was empty, so a product added
  // or repriced on the website stayed invisible until the app was restarted.
  test('re-reads the catalogue every time it opens', async () => {
    renderScreen();
    await selectClient();
    await openPicker();
    expect(catalogAPI.list).toHaveBeenCalledTimes(1);

    fireEvent.press(screen.getByText('✕'));
    await waitFor(() => expect(screen.queryByText(/Anchor Bolt/)).toBeNull());

    // Empty cart, so the screen still offers the browse button rather than
    // "+ Add Items".
    fireEvent.press(screen.getByText('Browse & Add Products'));

    await waitFor(() => expect(catalogAPI.list).toHaveBeenCalledTimes(2));
  });

  test('a reopen picks up something added since', async () => {
    renderScreen();
    await selectClient();
    await openPicker();
    await waitFor(() => expect(screen.getByText(/Anchor Bolt/)).toBeTruthy());

    fireEvent.press(screen.getByText('✕'));
    // Wait for the sheet to actually close before reopening it, or the second
    // press lands while it is still on screen and does nothing.
    await waitFor(() => expect(screen.queryByText(/Anchor Bolt/)).toBeNull());

    // Placed inside the Hardware run, which is where the server — sorting by
    // category then name — would actually put it. Appending it to the end
    // instead lands it past the Uncategorised section and outside the
    // SectionList's render window, so the test would fail on virtualisation
    // rather than on the behaviour it is checking.
    catalogAPI.list.mockResolvedValue({
      data: {
        items: [
          COMBO,
          BOLT,
          {
            kind: 'product', id: 'p9', name: 'Brand New Part', category: 'Hardware',
            price: '5.00', list_total: '5.00', savings: '0.00',
            stock: 10, duration_minutes: null, components: null,
          },
          HINGE, LABOUR, SOLD_OUT, ODDMENT,
        ],
      },
    });

    fireEvent.press(screen.getByText('Browse & Add Products'));

    await waitFor(() => expect(screen.getByText(/Brand New Part/)).toBeTruthy());
  });
});

describe('placing a mixed order', () => {
  test('sends each line with its kind', async () => {
    renderScreen();
    await selectClient();
    await openPicker();
    await waitFor(() => expect(screen.getByText(/Anchor Bolt/)).toBeTruthy());

    pick('Anchor Bolt');
    showKind('Services');
    await waitFor(() => expect(screen.getByText(/Assembly/)).toBeTruthy());
    pick('Assembly');
    showKind('Bundles');
    await waitFor(() => expect(screen.getByText(/Gaming Build/)).toBeTruthy());
    pick('Gaming Build');

    fireEvent.press(screen.getByText(/Place Order \(/));

    await waitFor(() => expect(orderAPI.placeOrder).toHaveBeenCalled());
    expect(payload().items).toEqual([
      { kind: 'product', id: 'p1', quantity: 1 },
      { kind: 'service', id: 's1', quantity: 1 },
      { kind: 'bundle', id: 'b1', quantity: 1 },
    ]);
  });

  test('a bundle and a loose part are separate lines', async () => {
    // The bundle contains a part with the same id as one sold loose; they must
    // not collapse into one line.
    renderScreen();
    await selectClient();
    await openPicker();
    await waitFor(() => expect(screen.getByText(/Anchor Bolt/)).toBeTruthy());

    pick('Anchor Bolt');
    showKind('Bundles');
    await waitFor(() => expect(screen.getByText(/Gaming Build/)).toBeTruthy());
    pick('Gaming Build');

    fireEvent.press(screen.getByText(/Place Order \(/));

    await waitFor(() => expect(orderAPI.placeOrder).toHaveBeenCalled());
    expect(payload().items).toHaveLength(2);
  });

  test('adding the same thing twice raises its quantity', async () => {
    renderScreen();
    await selectClient();
    await openPicker();
    await waitFor(() => expect(screen.getByText(/Anchor Bolt/)).toBeTruthy());

    // Pressed via the stock line, which only the picker renders — once the part
    // is in the cart its name appears twice, and picking by name would hit the
    // cart row instead of adding again.
    fireEvent.press(screen.getByText(/40 available/));
    fireEvent.press(screen.getByText(/40 available/));

    fireEvent.press(screen.getByText(/Place Order \(/));

    await waitFor(() => expect(orderAPI.placeOrder).toHaveBeenCalled());
    expect(payload().items).toEqual([{ kind: 'product', id: 'p1', quantity: 2 }]);
  });
});
