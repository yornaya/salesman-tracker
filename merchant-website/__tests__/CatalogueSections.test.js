/**
 * Category sections across the three catalogue tabs.
 *
 * Products, Services and Bundles are all presented in sections, and the sort
 * orders rows *inside* a section rather than across the whole table. The
 * server keeps categories contiguous under every sort, so the tabs only have
 * to find where each run starts.
 */

import '@testing-library/jest-dom';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { useRouter } from 'next/router';
import Cookies from 'js-cookie';
import ServicesTab from '../components/catalogue/ServicesTab';
import BundlesTab from '../components/catalogue/BundlesTab';
import groupByCategory from '../lib/groupByCategory';
import { serviceAPI, bundleAPI } from '../services/api';

const SERVICES = [
  { service_id: 's1', service_name: 'Cable Tidy', category: 'Assembly', price: '400.00', duration_minutes: 30, is_active: true, last_updated: '2026-03-08T09:05:00Z' },
  { service_id: 's2', service_name: 'Full Build', category: 'Assembly', price: '1500.00', duration_minutes: 90, is_active: true, last_updated: '2026-03-08T09:05:00Z' },
  { service_id: 's3', service_name: 'Screen Swap', category: 'Repair', price: '900.00', duration_minutes: 45, is_active: true, last_updated: '2026-03-08T09:05:00Z' },
  { service_id: 's4', service_name: 'Odd Job', category: null, price: '100.00', duration_minutes: null, is_active: true, last_updated: '2026-03-08T09:05:00Z' },
];

const bundle = (id, name, category) => ({
  bundle_id: id, bundle_name: name, category,
  pricing_mode: 'discount_percent', discount_percent: '10',
  is_active: true, last_updated: '2026-03-08T09:05:00Z',
  price: '900.00', list_total: '1000.00', savings: '100.00',
  stock_limit: 3, components: [],
});

const BUNDLES = [
  bundle('b1', 'Office Starter', 'Builds'),
  bundle('b2', 'Gaming Build', 'Builds'),
  bundle('b3', 'Repair Kit', 'Servicing'),
];

/** Section headings, in render order. */
const headings = (container) =>
  Array.from(container.querySelectorAll('.category-header-cell')).map((el) =>
    el.firstChild.textContent.trim()
  );

const lastParams = (api) => api.list.mock.calls[api.list.mock.calls.length - 1][0];

const clickHeader = (name) =>
  fireEvent.click(screen.getByRole('button', { name: new RegExp(`^${name}`, 'i') }));

beforeEach(() => {
  jest.clearAllMocks();
  useRouter.mockReturnValue({ pathname: '/inventory', push: jest.fn() });
  Cookies.get.mockReturnValue('a-token');
  serviceAPI.list.mockResolvedValue({ data: { services: SERVICES, total: 4 } });
  bundleAPI.list.mockResolvedValue({ data: { bundles: BUNDLES, total: 3 } });
  inventoryAPIStub();
});

// BundlesTab loads the component pickers when its builder opens; stubbed so a
// missing mock cannot fail an unrelated assertion.
function inventoryAPIStub() {
  const { inventoryAPI } = require('../services/api');
  inventoryAPI.list.mockResolvedValue({ data: { products: [], total: 0 } });
}

describe('Services tab', () => {
  test('groups rows into category sections', async () => {
    const { container } = render(<ServicesTab />);

    await waitFor(() => expect(headings(container)).toEqual(['Assembly', 'Repair', 'Uncategorized']));
  });

  test('counts each section', async () => {
    render(<ServicesTab />);

    await waitFor(() => expect(screen.getByText('2 services')).toBeInTheDocument());
    // Singular where there is one, not "1 services".
    expect(screen.getAllByText('1 service').length).toBe(2);
  });

  test('keeps the sections when sorted by something else', async () => {
    const { container } = render(<ServicesTab />);
    await waitFor(() => expect(headings(container).length).toBe(3));

    clickHeader('Price');

    await waitFor(() => expect(lastParams(serviceAPI).sortBy).toBe('price'));
    // The sort orders rows within a section; the sections themselves stay.
    expect(headings(container)).toEqual(['Assembly', 'Repair', 'Uncategorized']);
  });

  test('renders every service exactly once', async () => {
    const { container } = render(<ServicesTab />);
    await waitFor(() => expect(headings(container).length).toBe(3));

    const rows = container.querySelectorAll('tbody tr:not(.category-header-row)');
    expect(rows).toHaveLength(SERVICES.length);
  });
});

describe('Bundles tab', () => {
  test('groups rows into category sections', async () => {
    const { container } = render(<BundlesTab />);

    await waitFor(() => expect(headings(container)).toEqual(['Builds', 'Servicing']));
  });

  test('counts each section', async () => {
    render(<BundlesTab />);

    await waitFor(() => expect(screen.getByText('2 bundles')).toBeInTheDocument());
    expect(screen.getByText('1 bundle')).toBeInTheDocument();
  });

  test('keeps the sections when sorted by something else', async () => {
    const { container } = render(<BundlesTab />);
    await waitFor(() => expect(headings(container).length).toBe(2));

    clickHeader('Last Updated');

    await waitFor(() => expect(lastParams(bundleAPI).sortBy).toBe('last_updated'));
    expect(headings(container)).toEqual(['Builds', 'Servicing']);
  });

  test('renders every bundle exactly once', async () => {
    const { container } = render(<BundlesTab />);
    await waitFor(() => expect(headings(container).length).toBe(2));

    const rows = container.querySelectorAll('tbody tr:not(.category-header-row)');
    expect(rows).toHaveLength(BUNDLES.length);
  });
});

/**
 * A table whose header count, cell count and section colSpan disagree renders
 * subtly askew rather than failing — the banner under- or over-shoots the row
 * width. Worth asserting, since all three moved when the Category column was
 * dropped.
 */
describe('table shape', () => {
  test.each([
    ['Services', ServicesTab],
    ['Bundles', BundlesTab],
  ])('%s: headers, cells and the section banner all line up', async (_name, Tab) => {
    const { container } = render(<Tab />);
    await waitFor(() =>
      expect(container.querySelectorAll('.category-header-cell').length).toBeGreaterThan(0)
    );

    const headers = container.querySelectorAll('thead th').length;
    const firstRow = container.querySelector('tbody tr:not(.category-header-row)');
    const cells = firstRow.querySelectorAll('td').length;
    const colSpan = Number(
      container.querySelector('.category-header-cell').getAttribute('colspan')
    );

    expect(cells).toBe(headers);
    // The banner spans the full width. Falling short of it would leave a
    // ragged notch at the end of every section.
    expect(colSpan).toBe(headers);
  });

  test('Bundles can be sorted by price and by buildable', async () => {
    render(<BundlesTab />);
    // Wait for the table, not merely for the request. Waiting on the call
    // only says the fetch started; under React 19 the state it resolves into
    // had not been flushed yet, so the header being clicked did not exist.
    await screen.findByRole('button', { name: /^Price/i });

    clickHeader('Price');
    await waitFor(() => expect(lastParams(bundleAPI).sortBy).toBe('price'));

    clickHeader('Buildable');
    await waitFor(() => expect(lastParams(bundleAPI).sortBy).toBe('buildable'));
  });

  test.each([
    ['Services', ServicesTab],
    ['Bundles', BundlesTab],
  ])('%s no longer prints the category in every row', async (_name, Tab) => {
    const { container } = render(<Tab />);
    await waitFor(() =>
      expect(container.querySelectorAll('.category-header-cell').length).toBeGreaterThan(0)
    );

    // The banner above already says it; a column repeating it is noise.
    expect(screen.queryByRole('columnheader', { name: /Category/i })).not.toBeInTheDocument();
  });
});

describe('groupByCategory', () => {
  test('starts a section wherever the category changes', () => {
    const out = groupByCategory([
      { category: 'CPU' }, { category: 'CPU' }, { category: 'GPU' },
    ]);
    expect(out.map((g) => [g.category, g.items.length])).toEqual([['CPU', 2], ['GPU', 1]]);
  });

  test('treats casing as one category, the way the server sorts', () => {
    const out = groupByCategory([{ category: 'Hardware' }, { category: 'hardware' }]);
    // Two sections here would render the same heading twice in different case.
    expect(out).toHaveLength(1);
    expect(out[0].category).toBe('Hardware');
    expect(out[0].items).toHaveLength(2);
  });

  test.each([[null], [undefined], [''], ['   ']])('files %p under the fallback', (category) => {
    const out = groupByCategory([{ category }]);
    expect(out[0].category).toBe('Uncategorized');
  });

  // Rows arrive in the server's order; bucketing into an object would put
  // integer-like keys first whatever the insertion order.
  test('keeps numeric-looking categories in the order they arrived', () => {
    const out = groupByCategory([
      { category: '2024' }, { category: 'Alloys' }, { category: '1990' },
    ]);
    expect(out.map((g) => g.category)).toEqual(['2024', 'Alloys', '1990']);
  });

  test('handles an empty page', () => {
    expect(groupByCategory([])).toEqual([]);
  });
});
