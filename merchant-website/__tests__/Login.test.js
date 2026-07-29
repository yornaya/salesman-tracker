import '@testing-library/jest-dom';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useRouter } from 'next/router';
import Cookies from 'js-cookie';
import LoginPage from '../pages/login';
import { authAPI } from '../services/api';

const mockPush = jest.fn();

beforeEach(() => {
  jest.clearAllMocks();
  useRouter.mockReturnValue({
    pathname: '/',
    push: mockPush,
    replace: jest.fn(),
    back: jest.fn(),
    query: {},
  });
});

describe('LoginPage', () => {
  test('renders login form by default', () => {
    const { container } = render(<LoginPage />);

    // Both the h1 heading and the button say "Sign In"
    const signInElements = screen.getAllByText('Sign In');
    expect(signInElements.length).toBeGreaterThanOrEqual(1);
    expect(container.querySelector('button[type="submit"]')).toHaveTextContent('Sign In');
    expect(screen.getByText('Access your merchant dashboard')).toBeInTheDocument();
    expect(screen.queryByLabelText('Business Name')).not.toBeInTheDocument();
    expect(screen.getByLabelText('Email')).toBeInTheDocument();
    expect(screen.getByLabelText('Password')).toBeInTheDocument();
  });

  test('toggles to register form', () => {
    render(<LoginPage />);

    fireEvent.click(screen.getByText('Register'));

    // Both the h1 heading and the button say "Create Account"
    const createAccountElements = screen.getAllByText('Create Account');
    expect(createAccountElements.length).toBeGreaterThanOrEqual(1);
    expect(screen.getByLabelText('Business Name')).toBeInTheDocument();
    expect(screen.getByText('Salesman Login Start Time')).toBeInTheDocument();
  });

  test('toggles back to login from register', () => {
    render(<LoginPage />);

    // Switch to register mode
    fireEvent.click(screen.getByText('Register'));
    expect(screen.getAllByText('Create Account').length).toBeGreaterThanOrEqual(1);

    // Switch back to login mode by clicking the "Sign In" toggle link
    // When in register mode, only the toggle has "Sign In" text (button says "Create Account")
    fireEvent.click(screen.getByText('Sign In'));
    expect(screen.getAllByText('Sign In').length).toBeGreaterThanOrEqual(1);
  });

  test('submits login form successfully', async () => {
    authAPI.login.mockResolvedValueOnce({
      data: {
        token: 'test-jwt-token',
        merchant: { id: 'm-1', businessName: 'Test Store', email: 'test@test.com' },
      },
    });

    const { container } = render(<LoginPage />);

    await userEvent.type(screen.getByLabelText('Email'), 'test@test.com');
    await userEvent.type(screen.getByLabelText('Password'), 'password123');

    fireEvent.click(container.querySelector('button[type="submit"]'));

    await waitFor(() => {
      expect(authAPI.login).toHaveBeenCalledWith({
        email: 'test@test.com',
        password: 'password123',
      });
    });

    expect(Cookies.set).toHaveBeenCalledWith('merchant_token', 'test-jwt-token', {
      expires: 7,
      secure: false, // jsdom serves http:, so the secure flag is off here
      sameSite: 'strict',
    });
    expect(mockPush).toHaveBeenCalledWith('/dashboard');
  });

  test('submits register form successfully', async () => {
    authAPI.register.mockResolvedValueOnce({
      data: {
        token: 'test-jwt-token',
        merchant: { id: 'm-1', businessName: 'New Store', email: 'new@test.com' },
      },
    });

    const { container } = render(<LoginPage />);

    fireEvent.click(screen.getByText('Register'));

    await userEvent.type(screen.getByLabelText('Business Name'), 'New Store');
    await userEvent.type(screen.getByLabelText('Email'), 'new@test.com');
    await userEvent.type(screen.getByLabelText('Password'), 'password123');

    fireEvent.click(container.querySelector('button[type="submit"]'));

    await waitFor(() => {
      expect(authAPI.register).toHaveBeenCalledWith({
        businessName: 'New Store',
        email: 'new@test.com',
        password: 'password123',
        loginStartTime: '08:00',
        // Defaults to India — the country picker drives the dial code applied
        // to every phone number this merchant later stores.
        countryCode: 'IN',
      });
    });

    expect(Cookies.set).toHaveBeenCalledWith('merchant_token', 'test-jwt-token', {
      expires: 7,
      secure: false, // jsdom serves http:, so the secure flag is off here
      sameSite: 'strict',
    });
    expect(mockPush).toHaveBeenCalledWith('/dashboard');
  });

  test('does not navigate on failed login', async () => {
    authAPI.login.mockRejectedValueOnce({
      response: { data: { error: 'Invalid email or password.' } },
    });

    const { container } = render(<LoginPage />);

    await userEvent.type(screen.getByLabelText('Email'), 'test@test.com');
    await userEvent.type(screen.getByLabelText('Password'), 'wrong');

    fireEvent.click(container.querySelector('button[type="submit"]'));

    await waitFor(() => {
      expect(authAPI.login).toHaveBeenCalled();
    });

    expect(mockPush).not.toHaveBeenCalledWith('/dashboard');
  });

  test('disables submit button while loading', async () => {
    // Fill in form fields first so HTML5 validation doesn't block submission
    const { container } = render(<LoginPage />);

    await userEvent.type(screen.getByLabelText('Email'), 'test@test.com');
    await userEvent.type(screen.getByLabelText('Password'), 'password123');

    const submitBtn = container.querySelector('button[type="submit"]');
    expect(submitBtn).not.toBeDisabled();

    // Set up API mock to return a promise that never resolves (keeps loading=true)
    authAPI.login.mockImplementationOnce(() => new Promise(() => {}));

    fireEvent.click(submitBtn);

    // Loading state should change the button text immediately
    await waitFor(() => {
      const btn = container.querySelector('button[type="submit"]');
      expect(btn).toHaveTextContent('Please wait...');
      expect(btn).toBeDisabled();
    });
  });
});
