import { useRouter } from 'next/router';
import Cookies from 'js-cookie';
import { useState } from 'react';
import toast from 'react-hot-toast';
import { authAPI } from '../services/api';
import { MIN_PASSWORD_LENGTH } from '../lib/passwordPolicy';
import { useMerchant } from '../lib/useMerchant';
import { FLAG_COOKIE } from '../lib/sessionFlag';

const navItems = [
  { href: '/dashboard', label: 'Dashboard', icon: '📊' },
  { href: '/employees', label: 'Employees', icon: '👥' },
  { href: '/clients', label: 'Clients', icon: '🏪' },
  { href: '/inventory', label: 'Catalogue', icon: '📦' },
  { href: '/orders', label: 'Orders', icon: '📋' },
];

export default function Layout({ children }) {
  const router = useRouter();
  // Read straight from the cookie store rather than copied into state by an
  // effect: same SSR-safe result, without the second render that correction
  // used to cost on every page load.
  const merchant = useMerchant();
  const [showChangePassword, setShowChangePassword] = useState(false);
  const [passwordForm, setPasswordForm] = useState({ currentPassword: '', newPassword: '', confirmPassword: '' });
  const [passwordLoading, setPasswordLoading] = useState(false);

  const handleLogout = async () => {
    // The session cookie is HttpOnly, so only the server can clear it.
    try {
      await authAPI.signOut();
    } catch {
      // Even if that fails, drop what we can and leave: a user who clicked
      // logout must not be left looking at the dashboard.
    }
    Cookies.remove('merchant_data');
    Cookies.remove(FLAG_COOKIE);
    router.push('/login');
  };

  const handleChangePassword = async (e) => {
    e.preventDefault();
    if (passwordForm.newPassword !== passwordForm.confirmPassword) {
      toast.error('Passwords do not match.');
      return;
    }
    if (passwordForm.newPassword.length < MIN_PASSWORD_LENGTH) {
      toast.error(`New password must be at least ${MIN_PASSWORD_LENGTH} characters.`);
      return;
    }
    setPasswordLoading(true);
    try {
      const res = await authAPI.changePassword({
        currentPassword: passwordForm.currentPassword,
        newPassword: passwordForm.newPassword,
      });

      // Changing the password ends every session opened with the old one,
      // including this tab's. The proxy notices the replacement token in the
      // response and swaps the HttpOnly cookie for it, so the next request
      // does not 401 straight back to the login page — and the token still
      // never passes through this page.

      toast.success('Password changed. Other devices have been signed out.');
      setShowChangePassword(false);
      setPasswordForm({ currentPassword: '', newPassword: '', confirmPassword: '' });
    } catch (err) {
      toast.error(err.response?.data?.error || 'Failed to change password.');
    } finally {
      setPasswordLoading(false);
    }
  };

  return (
    <div className="layout">
      {/* Sidebar */}
      <aside className="sidebar">
        <div className="sidebar-logo">
          <span>📍</span>
          <span>SalesmanTracker</span>
        </div>

        <nav className="sidebar-nav">
          {navItems.map((item) => (
            <a
              key={item.href}
              href={item.href}
              className={`sidebar-link ${router.pathname === item.href ? 'active' : ''}`}
              onClick={(e) => {
                e.preventDefault();
                router.push(item.href);
              }}
            >
              <span>{item.icon}</span>
              <span>{item.label}</span>
            </a>
          ))}
        </nav>

        <div style={{ borderTop: '1px solid rgba(255,255,255,0.1)', paddingTop: '1rem' }}>
          {merchant && (
            <div style={{ padding: '0.5rem 1rem', fontSize: '0.8rem', color: 'var(--gray-400)' }}>
              <div style={{ fontWeight: 600, color: '#fff' }}>{merchant.businessName}</div>
              <div>{merchant.email}</div>
            </div>
          )}
          <button
            onClick={() => {
              setShowChangePassword(true);
              setPasswordForm({ currentPassword: '', newPassword: '', confirmPassword: '' });
            }}
            className="sidebar-link"
            style={{ width: '100%', background: 'none', border: 'none', cursor: 'pointer', textAlign: 'left' }}
          >
            <span>🔑</span>
            <span>Change Password</span>
          </button>
          <button
            onClick={handleLogout}
            className="sidebar-link"
            style={{ width: '100%', background: 'none', border: 'none', cursor: 'pointer', textAlign: 'left' }}
          >
            <span>🚪</span>
            <span>Logout</span>
          </button>
        </div>
      </aside>

      {/* Main Content */}
      <main className="main-content">{children}</main>

      {/* Change Password Modal */}
      {showChangePassword && (
        <div className="modal-overlay" onClick={() => setShowChangePassword(false)}>
          <div className="modal" onClick={(e) => e.stopPropagation()} style={{ maxWidth: '420px' }}>
            <h2 style={{ marginBottom: '0.5rem' }}>🔑 Change Password</h2>
            <p className="text-sm text-gray-500" style={{ marginBottom: '1.25rem' }}>
              Enter your current password and a new password.
            </p>
            <form onSubmit={handleChangePassword}>
              <div className="form-group">
                <label className="form-label">Current Password</label>
                <input
                  className="form-input"
                  type="password"
                  value={passwordForm.currentPassword}
                  onChange={(e) => setPasswordForm({ ...passwordForm, currentPassword: e.target.value })}
                  required
                />
              </div>
              <div className="form-group">
                <label className="form-label">New Password</label>
                <input
                  className="form-input"
                  type="password"
                  value={passwordForm.newPassword}
                  onChange={(e) => setPasswordForm({ ...passwordForm, newPassword: e.target.value })}
                  minLength={MIN_PASSWORD_LENGTH}
                  required
                />
              </div>
              <div className="form-group">
                <label className="form-label">Confirm New Password</label>
                <input
                  className="form-input"
                  type="password"
                  value={passwordForm.confirmPassword}
                  onChange={(e) => setPasswordForm({ ...passwordForm, confirmPassword: e.target.value })}
                  minLength={MIN_PASSWORD_LENGTH}
                  required
                />
              </div>
              <div className="flex gap-3" style={{ marginTop: '1.5rem' }}>
                <button type="submit" className="btn btn-primary" disabled={passwordLoading}>
                  {passwordLoading ? 'Updating...' : 'Update Password'}
                </button>
                <button type="button" className="btn btn-secondary" onClick={() => setShowChangePassword(false)}>
                  Cancel
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
