/**
 * The place search inside the Add Client dialog.
 *
 * Reported symptom: pressing Enter in the search box reloaded the page and
 * landed on /clients?.
 *
 * Cause: LocationPicker wrapped its search in a <form>, and the dialog renders
 * it inside the <form> that saves the client. Nested forms are not valid HTML —
 * the parser closes the outer form at the inner one — so Enter performed the
 * *outer* form's default GET submit, which is a navigation to the current path
 * with an empty query string. Exactly "/clients?".
 *
 * jsdom does not implement implicit form submission, so these assert the
 * structural cause rather than replaying the browser's behaviour: there is no
 * nested form and no submit control for Enter to reach.
 */

// Without a token LocationPicker renders a "not configured" placeholder with
// no search box at all. It reads process.env at render time, so setting this
// here is enough — import hoisting doesn't matter.
process.env.NEXT_PUBLIC_MAPBOX_TOKEN = 'pk.test-token-for-jest';

import '@testing-library/jest-dom';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { useRouter } from 'next/router';
import Cookies from 'js-cookie';
import ClientsPage from '../pages/clients';
import LocationPicker from '../components/LocationPicker';
import { clientAPI } from '../services/api';

beforeEach(() => {
  jest.clearAllMocks();
  useRouter.mockReturnValue({ pathname: '/clients', push: jest.fn() });
  Cookies.get.mockReturnValue('a-token');
  clientAPI.list.mockResolvedValue({ data: { clients: [], total: 0 } });
  global.fetch = jest.fn().mockResolvedValue({
    ok: true,
    json: async () => ({ features: [] }),
  });
});

/** Open the Add Client dialog and wait for the picker to mount. */
async function openDialog() {
  const view = render(<ClientsPage />);
  await waitFor(() => expect(clientAPI.list).toHaveBeenCalled());
  fireEvent.click(screen.getByRole('button', { name: /Add Client/i }));
  await waitFor(() => expect(document.getElementById('place-search')).toBeInTheDocument());
  return view;
}

describe('place search inside the client dialog', () => {
  test('the dialog contains no nested form', async () => {
    const { container } = await openDialog();

    // The bug in one assertion. A form inside a form is unrepresentable in
    // HTML, and the browser resolves it in a way that submits the outer one.
    expect(container.querySelectorAll('form form')).toHaveLength(0);
  });

  test('the search box is not inside a form of its own', async () => {
    await openDialog();

    const input = document.getElementById('place-search');
    const owningForm = input.closest('form');

    // It may sit inside the dialog's save form, but that form must be the
    // client form — not a second one wrapped around the search row.
    if (owningForm) {
      expect(owningForm.querySelector('form')).toBeNull();
    }
  });

  test('the Search control is a button, not a submit', async () => {
    await openDialog();

    // type="submit" would submit the enclosing form on both click and Enter.
    expect(screen.getByRole('button', { name: 'Search' })).toHaveAttribute('type', 'button');
  });

  test('Enter in the search box searches instead of saving the client', async () => {
    await openDialog();

    const input = document.getElementById('place-search');
    fireEvent.change(input, { target: { value: 'MG Road' } });
    fireEvent.keyDown(input, { key: 'Enter', code: 'Enter', charCode: 13 });

    await waitFor(() => expect(global.fetch).toHaveBeenCalled());
    expect(global.fetch.mock.calls[0][0]).toContain('geocoding');
    expect(global.fetch.mock.calls[0][0]).toContain('MG%20Road');

    // The surrounding form must not have run its save.
    expect(clientAPI.create).not.toHaveBeenCalled();
  });

  test('Enter does not bubble a submit out of the picker', async () => {
    const onSubmit = jest.fn((e) => e.preventDefault());
    const { container } = render(
      <form onSubmit={onSubmit}>
        <LocationPicker value={null} onChange={jest.fn()} />
      </form>
    );

    const input = container.querySelector('#place-search');
    fireEvent.change(input, { target: { value: 'MG Road' } });
    fireEvent.keyDown(input, { key: 'Enter', code: 'Enter', charCode: 13 });

    await waitFor(() => expect(global.fetch).toHaveBeenCalled());
    expect(onSubmit).not.toHaveBeenCalled();
  });

  test('clicking Search does not submit the surrounding form either', async () => {
    const onSubmit = jest.fn((e) => e.preventDefault());
    const { container } = render(
      <form onSubmit={onSubmit}>
        <LocationPicker value={null} onChange={jest.fn()} />
      </form>
    );

    fireEvent.change(container.querySelector('#place-search'), { target: { value: 'MG Road' } });
    fireEvent.click(screen.getByRole('button', { name: 'Search' }));

    await waitFor(() => expect(global.fetch).toHaveBeenCalled());
    expect(onSubmit).not.toHaveBeenCalled();
  });

  test('an empty query is ignored', async () => {
    await openDialog();

    fireEvent.keyDown(document.getElementById('place-search'), { key: 'Enter' });

    expect(global.fetch).not.toHaveBeenCalled();
    expect(clientAPI.create).not.toHaveBeenCalled();
  });

  test('a key other than Enter does not search', async () => {
    await openDialog();

    const input = document.getElementById('place-search');
    fireEvent.change(input, { target: { value: 'MG Road' } });
    fireEvent.keyDown(input, { key: 'a' });

    expect(global.fetch).not.toHaveBeenCalled();
  });
});
