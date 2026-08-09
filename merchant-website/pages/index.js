import { useEffect } from 'react';
import { useRouter } from 'next/router';
import Cookies from 'js-cookie';
import { FLAG_COOKIE } from '../lib/sessionFlag';

export default function HomePage() {
  const router = useRouter();

  useEffect(() => {
    const token = Cookies.get(FLAG_COOKIE);
    if (token) {
      router.replace('/dashboard');
    } else {
      router.replace('/login');
    }
  }, []);

  return (
    <div style={{
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'center',
      minHeight: '100vh',
      background: '#0f172a',
      color: '#fff',
      fontFamily: 'sans-serif',
    }}>
      <div style={{ textAlign: 'center' }}>
        <div style={{ fontSize: '3rem', marginBottom: '1rem' }}>📍</div>
        <h1 style={{ fontSize: '1.5rem', fontWeight: 600 }}>Salesman Tracker</h1>
        <p style={{ color: '#94a3b8', marginTop: '0.5rem' }}>Redirecting...</p>
      </div>
    </div>
  );
}
