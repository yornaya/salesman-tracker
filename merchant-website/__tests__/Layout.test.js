import '@testing-library/jest-dom';
import { render, screen, fireEvent } from '@testing-library/react';
import { useRouter } from 'next/router';
import Cookies from 'js-cookie';
import Layout from '../components/Layout';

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
    expect(screen.getByText('Inventory')).toBeInTheDocument();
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

  test('logs out and redirects to login', () => {
    render(<Layout><p>Content</p></Layout>);

    fireEvent.click(screen.getByText('Logout'));

    expect(Cookies.remove).toHaveBeenCalledWith('merchant_token');
    expect(Cookies.remove).toHaveBeenCalledWith('merchant_data');
    expect(mockPush).toHaveBeenCalledWith('/login');
  });
});
