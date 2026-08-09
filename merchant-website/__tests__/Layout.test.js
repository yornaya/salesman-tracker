import '@testing-library/jest-dom';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { useRouter } from 'next/router';
import Cookies from 'js-cookie';
import Layout from '../components/Layout';
import { authAPI } from '../services/api';

const mockPush = jest.fn();

beforeEach(() => {
  jest.clearAllMocks();
  useRouter.mockReturnValue({
    pathname: '/dashboard',
    push: mockPush,
  });
});

describe('Layout', () => {
  test('renders sidebar with logo and nav items', () => {
    render(<Layout><p>Content</p></Layout>);

    expect(screen.getByText('SalesmanTracker')).toBeInTheDocument();
    expect(screen.getByText('Dashboard')).toBeInTheDocument();
    expect(screen.getByText('Employees')).toBeInTheDocument();
    expect(screen.getByText('Catalogue')).toBeInTheDocument();
    expect(screen.getByText('Orders')).toBeInTheDocument();
  });

  test('renders children in main content area', () => {
    render(<Layout><p>Test child content</p></Layout>);
    expect(screen.getByText('Test child content')).toBeInTheDocument();
  });

  test('highlights the active nav item', () => {
    useRouter.mockReturnValue({
      pathname: '/employees',
      push: mockPush,
    });

    render(<Layout><p>Content</p></Layout>);

    const employeeLink = screen.getByText('Employees').closest('a');
    expect(employeeLink.className).toContain('active');
  });

  test('navigates when a nav item is clicked', () => {
    render(<Layout><p>Content</p></Layout>);

    fireEvent.click(screen.getByText('Employees'));
    expect(mockPush).toHaveBeenCalledWith('/employees');
  });

  test('shows merchant info when cookie exists', () => {
    Cookies.get.mockReturnValue(
      JSON.stringify({
        id: 'merchant-1',
        businessName: 'Test Store',
        email: 'test@store.com',
      })
    );

    render(<Layout><p>Content</p></Layout>);

    expect(screen.getByText('Test Store')).toBeInTheDocument();
    expect(screen.getByText('test@store.com')).toBeInTheDocument();
  });

  test('hides merchant info when cookie is absent', () => {
    Cookies.get.mockReturnValue(null);

    render(<Layout><p>Content</p></Layout>);

    expect(screen.queryByText('Test Store')).not.toBeInTheDocument();
  });

  test('logs out through the server and redirects to login', async () => {
    authAPI.signOut.mockResolvedValue({ data: {} });
    render(<Layout><p>Content</p></Layout>);

    fireEvent.click(screen.getByText('Logout'));

    // The session cookie is HttpOnly, so clearing it is the server's job —
    // removing cookies here could never end the session on its own.
    await waitFor(() => expect(authAPI.signOut).toHaveBeenCalled());
    expect(Cookies.remove).toHaveBeenCalledWith('merchant_data');
    expect(Cookies.remove).toHaveBeenCalledWith('merchant_signed_in');
    await waitFor(() => expect(mockPush).toHaveBeenCalledWith('/login'));
  });

  test('still leaves the dashboard if signing out fails', async () => {
    // A user who clicked logout must not be left looking at their data
    // because the network was down.
    authAPI.signOut.mockRejectedValue(new Error('offline'));
    render(<Layout><p>Content</p></Layout>);

    fireEvent.click(screen.getByText('Logout'));

    await waitFor(() => expect(mockPush).toHaveBeenCalledWith('/login'));
  });
});
