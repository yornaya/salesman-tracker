import { useState } from 'react';
import { useRouter } from 'next/router';
import Cookies from 'js-cookie';
import toast from 'react-hot-toast';
import { MIN_PASSWORD_LENGTH } from '../lib/passwordPolicy';
import { authAPI } from '../services/api';
import { COUNTRIES, DEFAULT_COUNTRY_CODE } from '../lib/countries';

export default function LoginPage() {
  const router = useRouter();
  const [isRegister, setIsRegister] = useState(false);
  const [form, setForm] = useState({
    businessName: '',
    email: '',
    password: '',
    loginStartTime: '08:00',
    // Determines the dial code prefixed to every phone number this merchant
    // stores, so nobody types a country code by hand.
    countryCode: DEFAULT_COUNTRY_CODE,
  });
  const [loading, setLoading] = useState(false);

  const handleChange = (e) => {
    setForm({ ...form, [e.target.name]: e.target.value });
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    setLoading(true);

    try {
      // Our own route, not the API. It signs in on the server and puts the
      // token in an HttpOnly cookie, returning only the profile — so the
      // token never passes through this page at all.
      const res = await authAPI.signIn(
        isRegister
          ? {
              register: true,
              businessName: form.businessName,
              email: form.email,
              password: form.password,
              loginStartTime: form.loginStartTime,
              countryCode: form.countryCode,
            }
          : { email: form.email, password: form.password }
      );

      const { merchant } = res.data;
      Cookies.set('merchant_data', JSON.stringify(merchant), {
        expires: 7,
        secure: window.location.protocol === 'https:',
        sameSite: 'strict',
      });

      toast.success(isRegister ? 'Account created!' : 'Welcome back!');
      router.push('/dashboard');
    } catch (err) {
      const msg = err.response?.data?.error || 'Something went wrong';
      toast.error(msg);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="login-page">
      <div className="login-card">
        <h1>{isRegister ? 'Create Account' : 'Sign In'}</h1>
        <p>
          {isRegister
            ? 'Register your business to get started'
            : 'Access your merchant dashboard'}
        </p>

        <form onSubmit={handleSubmit}>
          {isRegister && (
            <div className="form-group">
              <label className="form-label" htmlFor="businessName">Business Name</label>
              <input
                className="form-input"
                id="businessName"
                name="businessName"
                value={form.businessName}
                onChange={handleChange}
                required
              />
            </div>
          )}

          <div className="form-group">
            <label className="form-label" htmlFor="email">Email</label>
            <input
              className="form-input"
              type="email"
              id="email"
                name="email"
              value={form.email}
              onChange={handleChange}
              required
            />
          </div>

          <div className="form-group">
            <label className="form-label" htmlFor="password">Password</label>
            <input
              className="form-input"
              type="password"
              id="password"
                name="password"
              value={form.password}
              onChange={handleChange}
              required
              minLength={MIN_PASSWORD_LENGTH}
            />
          </div>

          {isRegister && (
            <div className="form-group">
              <label className="form-label" htmlFor="countryCode">Country</label>
              <select
                className="form-input"
                id="countryCode"
                name="countryCode"
                value={form.countryCode}
                onChange={handleChange}
                required
              >
                {COUNTRIES.map((c) => (
                  <option key={c.code} value={c.code}>
                    {c.name} ({c.dialCode})
                  </option>
                ))}
              </select>
              <span className="text-sm text-gray-500">
                Phone numbers for your salesmen will use this country&apos;s dialling code
              </span>
            </div>
          )}

          {isRegister && (
            <div className="form-group">
              <label className="form-label" htmlFor="loginStartTime">Salesman Login Start Time</label>
              <input
                className="form-input"
                type="time"
                id="loginStartTime"
                name="loginStartTime"
                value={form.loginStartTime}
                onChange={handleChange}
              />
              <span className="text-sm text-gray-500">
                Salesmen cannot login or track location before this time
              </span>
            </div>
          )}

          <button
            type="submit"
            className="btn btn-primary"
            style={{ width: '100%', marginTop: '0.5rem' }}
            disabled={loading}
          >
            {loading ? 'Please wait...' : isRegister ? 'Create Account' : 'Sign In'}
          </button>
        </form>

        <div style={{ marginTop: '1.5rem', textAlign: 'center', fontSize: '0.875rem' }}>
          <span className="text-gray-500">
            {isRegister ? 'Already have an account?' : "Don't have an account?"}
          </span>{' '}
          <button
            onClick={() => setIsRegister(!isRegister)}
            style={{
              background: 'none',
              border: 'none',
              color: 'var(--primary)',
              cursor: 'pointer',
              fontWeight: 500,
              fontSize: '0.875rem',
            }}
          >
            {isRegister ? 'Sign In' : 'Register'}
          </button>
        </div>
      </div>
    </div>
  );
}
