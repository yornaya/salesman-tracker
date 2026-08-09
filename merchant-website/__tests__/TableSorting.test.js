/**
 * Sortable column headers on the list pages.
 *
 * The lists are server-paginated, so the pages must ask the API to reorder the
 * whole set — reordering the ten rows already on screen would sort one page
 * and present it as the whole table. These assert the request, not the row
 * order, because the row order is the database's job.
 */

import '@testing-library/jest-dom';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { useRouter } from 'next/router';
import Cookies from 'js-cookie';
import InventoryPage from '../pages/inventory';
import OrdersPage from '../pages/orders';
import ClientsPage from '../pages/clients';
import { inventoryAPI, orderAPI, clientAPI } from '../services/api';

const PRODUCTS = [
  { product_id: 'p1', product_name: 'Anchor Bolt', category: 'Hardware', quantity_available: 40, price: '12.50', last_updated: '2026-03-08T09:05:00Z' },
  { product_id: 'p2', product_name: 'Zinc Sheet', category: 'Metals', quantity_available: 4, price: '99.00', last_updated: '2026-03-09T18:40:00Z' },
];

const ORDERS = [
  {
    order_id: 'o1', client_name: 'Ramesh General Store', employee_name: 'Asha',
    status: 'pending', created_at: '2026-03-08T09:05:00Z', updated_at: '2026-03-08T09:05:00Z',
    items: [{ order_item_id: 'i1', product_name: 'Anchor Bolt', quantity: 2, unit_price: '12.50' }],
  },
];

const CLIENTS = [
  { client_id: 'c1', business_name: 'Ramesh General Store', phone_number: '+919811223344', address: '12 MG Road', latitude: 28.6, longitude: 77.2, imageUrl: null, is_active: true },
];

/** The query params of the most recent list call. */
const lastParams = (api) => api.list.mock.calls[api.list.mock.calls.length - 1][0];

/** Click a column header by its visible label. */
const clickHeader = (name) =>
  fireEvent.click(screen.getByRole('button', { name: new RegExp(`^${name}`, 'i') }));

beforeEach(() => {
  jest.clearAllMocks();
  useRouter.mockReturnValue({ pathname: '/', push: jest.fn() });
  Cookies.get.mockReturnValue('a-token');

  inventoryAPI.list.mockResolvedValue({ data: { products: PRODUCTS, total: 42 } });
  orderAPI.list.mockResolvedValue({ data: { orders: ORDERS, total: 42 } });
  clientAPI.list.mockResolvedValue({ data: { clients: CLIENTS, total: 42 } });
});

// =========================================================================
//  INVENTORY
// =========================================================================
describe('Inventory sorting', () => {
  test('asks for products by name on first load', async () => {
    render(<InventoryPage />);
    await waitFor(() => expect(inventoryAPI.list).toHaveBeenCalled());

    // Category is not part of the sort state: sections are always on, and the
    // server keeps them contiguous. This orders rows *inside* each section.
    expect(lastParams(inventoryAPI)).toMatchObject({ sortBy: 'product_name', sortDir: 'asc' });
  });

  test('clicking a column refetches instead of reordering locally', async () => {
    render(<InventoryPage />);
    await waitFor(() => expect(inventoryAPI.list).toHaveBeenCalledTimes(1));

    clickHeader('Price');

    await waitFor(() => expect(inventoryAPI.list).toHaveBeenCalledTimes(2));
    expect(lastParams(inventoryAPI)).toMatchObject({ sortBy: 'price', sortDir: 'asc' });
  });

  test('clicking the active column reverses it', async () => {
    render(<InventoryPage />);
    await waitFor(() => expect(inventoryAPI.list).toHaveBeenCalled());

    clickHeader('Stock');
    await waitFor(() => expect(lastParams(inventoryAPI).sortDir).toBe('asc'));
    clickHeader('Stock');
    await waitFor(() => expect(lastParams(inventoryAPI).sortDir).toBe('desc'));
    clickHeader('Stock');
    await waitFor(() => expect(lastParams(inventoryAPI).sortDir).toBe('asc'));
  });

  test('switching column starts ascending again', async () => {
    render(<InventoryPage />);
    await waitFor(() => expect(inventoryAPI.list).toHaveBeenCalled());

    clickHeader('Stock');
    await waitFor(() => expect(lastParams(inventoryAPI).sortBy).toBe('stock'));
    clickHeader('Stock');
    await waitFor(() => expect(lastParams(inventoryAPI).sortDir).toBe('desc'));

    clickHeader('Price');
    await waitFor(() => expect(lastParams(inventoryAPI).sortBy).toBe('price'));
    expect(lastParams(inventoryAPI).sortDir).toBe('asc');
  });

  test('sorting returns to page 1', async () => {
    // Page 4 of the old order describes nothing in the new one.
    render(<InventoryPage />);
    await waitFor(() => expect(inventoryAPI.list).toHaveBeenCalled());

    clickHeader('Price');

    await waitFor(() => expect(lastParams(inventoryAPI).page).toBe(1));
  });

  // The group headings are separate rows, so they are matched by their own
  // class — the category name also appears in each product's category cell.
  // The name is the cell's first text node; the count lives in a nested span.
  const headings = (container) =>
    Array.from(container.querySelectorAll('.category-header-cell')).map((el) =>
      el.firstChild.textContent.trim()
    );

  test('keeps category sections under every sort', async () => {
    const { container } = render(<InventoryPage />);

    await waitFor(() => expect(headings(container)).toEqual(['Hardware', 'Metals']));

    // Sorting by something else orders rows within each section; the sections
    // themselves never go away.
    clickHeader('Price');
    await waitFor(() => expect(lastParams(inventoryAPI).sortBy).toBe('price'));
    expect(headings(container)).toEqual(['Hardware', 'Metals']);

    clickHeader('Stock');
    await waitFor(() => expect(lastParams(inventoryAPI).sortBy).toBe('stock'));
    expect(headings(container)).toEqual(['Hardware', 'Metals']);
  });

  // Regression: grouping used to key off sort.key, which changes the instant a
  // header is clicked while `products` still holds the previous response. That
  // rendered fragmented sections whose repeated category names collided as
  // React keys, corrupting the table.
  test('never renders the same category twice', async () => {
    inventoryAPI.list.mockResolvedValue({
      data: {
        products: [
          { ...PRODUCTS[0], product_id: 'a', category: 'CPU' },
          { ...PRODUCTS[0], product_id: 'b', category: 'GPU' },
          { ...PRODUCTS[0], product_id: 'c', category: 'CPU' },
        ],
        total: 3,
      },
    });
    const { container } = render(<InventoryPage />);
    await waitFor(() => expect(inventoryAPI.list).toHaveBeenCalled());

    clickHeader('Price');
    await waitFor(() => expect(lastParams(inventoryAPI).sortBy).toBe('price'));

    // Every row is still rendered exactly once, whatever order arrived.
    const rows = container.querySelectorAll('tbody tr:not(.category-header-row)');
    expect(rows).toHaveLength(3);
  });

  test('a product with no category is grouped as Uncategorized', async () => {
    inventoryAPI.list.mockResolvedValue({
      data: { products: [{ ...PRODUCTS[0], category: null }], total: 1 },
    });
    const { container } = render(<InventoryPage />);

    await waitFor(() => expect(headings(container)).toEqual(['Uncategorized']));
  });

  // Rows arrive in category order from SQL, so a heading starts a new run.
  // Grouping must follow that order and not re-bucket by key.
  test('numeric-looking categories keep the order the server sent', async () => {
    inventoryAPI.list.mockResolvedValue({
      data: {
        products: [
          { ...PRODUCTS[0], product_id: 'a', category: '2024' },
          { ...PRODUCTS[0], product_id: 'b', category: 'Alloys' },
          { ...PRODUCTS[0], product_id: 'c', category: '1990' },
        ],
        total: 3,
      },
    });
    const { container } = render(<InventoryPage />);

    await waitFor(() => expect(headings(container)).toEqual(['2024', 'Alloys', '1990']));
  });

  test('Category is not a column at all', async () => {
    render(<InventoryPage />);
    await waitFor(() => expect(inventoryAPI.list).toHaveBeenCalled());

    // The banner above each section already names it; a column repeating it
    // says the same thing twice, and there is no ordering of the table that
    // clicking it could express.
    expect(screen.queryByRole('columnheader', { name: /Category/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Category/i })).not.toBeInTheDocument();
  });

  test('headers, cells and the section banner all line up', async () => {
    const { container } = render(<InventoryPage />);
    await waitFor(() =>
      expect(container.querySelectorAll('.category-header-cell').length).toBeGreaterThan(0)
    );

    const headers = container.querySelectorAll('thead th').length;
    const cells = container
      .querySelector('tbody tr:not(.category-header-row)')
      .querySelectorAll('td').length;
    const colSpan = Number(
      container.querySelector('.category-header-cell').getAttribute('colspan')
    );

    expect(cells).toBe(headers);
    expect(colSpan).toBe(headers);
  });

  test('shows the time alongside the date on a 24-hour clock', async () => {
    render(<InventoryPage />);
    // 18:40 UTC — asserted as a 24h pattern rather than a fixed string so the
    // test does not depend on the runner's timezone.
    await waitFor(() => expect(screen.getAllByText(/\d{1,2} \w{3} 2026 \d{2}:\d{2}/).length).toBe(2));
    expect(screen.queryByText(/\b(am|pm|AM|PM)\b/)).not.toBeInTheDocument();
  });
});

// =========================================================================
//  ORDERS
// =========================================================================
describe('Orders sorting', () => {
  test('asks for newest first on load', async () => {
    render(<OrdersPage />);
    await waitFor(() => expect(orderAPI.list).toHaveBeenCalled());

    expect(lastParams(orderAPI)).toMatchObject({ sortBy: 'created_at', sortDir: 'desc' });
  });

  // Regression: sortedOrders was a useMemo that called totalValue, a const
  // declared 65 lines below it. Clicking Total re-ran the memo during render
  // and hit the temporal dead zone, taking the page down.
  test('clicking Total does not crash the page', async () => {
    render(<OrdersPage />);
    await waitFor(() => expect(orderAPI.list).toHaveBeenCalled());

    expect(() => clickHeader('Total')).not.toThrow();

    await waitFor(() => expect(lastParams(orderAPI).sortBy).toBe('total'));
    expect(screen.getByText('Ramesh General Store')).toBeInTheDocument();
  });

  test.each([
    ['Client', 'client'],
    ['Salesman', 'salesman'],
    ['Items', 'items'],
    ['Total', 'total'],
    ['Status', 'status'],
    ['Date', 'created_at'],
  ])('%s sorts by %s', async (label, key) => {
    render(<OrdersPage />);
    await waitFor(() => expect(orderAPI.list).toHaveBeenCalled());

    clickHeader(label);
    await waitFor(() => expect(lastParams(orderAPI).sortBy).toBe(key));
  });

  test('Order ID is not sortable', async () => {
    render(<OrdersPage />);
    await waitFor(() => expect(orderAPI.list).toHaveBeenCalled());

    expect(screen.getByText('Order ID')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Order ID/i })).not.toBeInTheDocument();
  });

  test('sorting preserves the status filter', async () => {
    render(<OrdersPage />);
    await waitFor(() => expect(orderAPI.list).toHaveBeenCalled());

    fireEvent.click(screen.getByRole('button', { name: /^pending$/i }));
    await waitFor(() => expect(lastParams(orderAPI).status).toBe('pending'));

    clickHeader('Total');
    await waitFor(() => expect(lastParams(orderAPI).sortBy).toBe('total'));
    expect(lastParams(orderAPI).status).toBe('pending');
  });

  test('shows the order time on a 24-hour clock', async () => {
    render(<OrdersPage />);
    await waitFor(() => expect(orderAPI.list).toHaveBeenCalled());

    expect(screen.getAllByText(/\d{1,2} \w{3} 2026 \d{2}:\d{2}/).length).toBeGreaterThan(0);
  });
});

// =========================================================================
//  CLIENTS
// =========================================================================
describe('Clients sorting', () => {
  test('asks for business name ascending on load', async () => {
    render(<ClientsPage />);
    await waitFor(() => expect(clientAPI.list).toHaveBeenCalled());

    expect(lastParams(clientAPI)).toMatchObject({ sortBy: 'business_name', sortDir: 'asc' });
  });

  test('Business toggles the direction server-side', async () => {
    render(<ClientsPage />);
    await waitFor(() => expect(clientAPI.list).toHaveBeenCalledTimes(1));

    clickHeader('Business');
    await waitFor(() => expect(lastParams(clientAPI).sortDir).toBe('desc'));

    clickHeader('Business');
    await waitFor(() => expect(lastParams(clientAPI).sortDir).toBe('asc'));
  });
});

// =========================================================================
//  ACCESSIBILITY
// =========================================================================
describe('Sortable headers are accessible', () => {
  test('the active column is marked with aria-sort', async () => {
    render(<InventoryPage />);
    await waitFor(() => expect(inventoryAPI.list).toHaveBeenCalled());

    const productHeader = screen.getByRole('columnheader', { name: /Product/i });
    expect(productHeader).toHaveAttribute('aria-sort', 'ascending');

    clickHeader('Product');
    await waitFor(() => expect(productHeader).toHaveAttribute('aria-sort', 'descending'));
  });

  test('inactive columns report no sort', async () => {
    render(<InventoryPage />);
    await waitFor(() => expect(inventoryAPI.list).toHaveBeenCalled());

    expect(screen.getByRole('columnheader', { name: /Price/i })).toHaveAttribute('aria-sort', 'none');
  });

  test('headers are real buttons, so they are keyboard reachable', async () => {
    render(<InventoryPage />);
    await waitFor(() => expect(inventoryAPI.list).toHaveBeenCalled());

    const header = screen.getByRole('columnheader', { name: /Stock/i });
    const button = within(header).getByRole('button');
    expect(button).toHaveAttribute('type', 'button');
  });
});
