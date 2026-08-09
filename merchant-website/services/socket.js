import { io } from 'socket.io-client';
import { authAPI } from './api';

const SOCKET_URL = process.env.NEXT_PUBLIC_API_URL
  ? process.env.NEXT_PUBLIC_API_URL.replace('/api', '')
  : 'http://localhost:5000';

let socket = null;

/**
 * Connect to the Socket.io server and join the merchant's room.
 * Passes the JWT in the handshake auth for server-side verification.
 * Returns the socket instance.
 */
export async function connectSocket(merchantId) {
  // If already connected to the same merchant, return existing
  if (socket?.connected) {
    return socket;
  }

  // Disconnect any previous connection first
  disconnectSocket();

  // A handshake needs its credential in JavaScript, which is exactly what the
  // HttpOnly session cookie exists to prevent for the real token. So ask the
  // server for a ticket instead: one minute, and every HTTP route refuses it.
  let token;
  try {
    ({ token } = (await authAPI.socketTicket()).data);
  } catch (err) {
    // The dashboard polls as well as listening, so it stays usable without a
    // socket — the live pins just stop being live.
    console.warn('⚠️ Could not get a socket ticket:', err.message);
    return null;
  }

  socket = io(SOCKET_URL, {
    transports: ['websocket', 'polling'],
    reconnection: true,
    reconnectionAttempts: Infinity,
    reconnectionDelay: 2000,
    reconnectionDelayMax: 10000,
    auth: { token },
  });

  socket.on('connect', () => {
    console.log('🔌 Socket connected:', socket.id);
    // Join the merchant's room so we receive location updates
    socket.emit('join-merchant', merchantId);
  });

  socket.on('disconnect', (reason) => {
    console.log('🔌 Socket disconnected:', reason);
  });

  socket.on('connect_error', (err) => {
    console.warn('⚠️ Socket connection error:', err.message);
  });

  return socket;
}

/**
 * Disconnect from the Socket.io server.
 */
export function disconnectSocket() {
  if (socket) {
    socket.removeAllListeners();
    socket.disconnect();
    socket = null;
  }
}

/**
 * Subscribe to location updates from salesmen.
 * Returns an unsubscribe function.
 */
export function onLocationUpdate(callback) {
  if (!socket) {
    console.warn('Socket not connected — cannot subscribe to location updates');
    return () => {};
  }

  // Register and remove the SAME reference. Passing an anonymous wrapper to
  // `on` and the raw callback to `off` removed nothing, so handlers stacked up
  // on every remount.
  const handler = (data) => callback(data);
  socket.on('location:update', handler);

  const registeredOn = socket;
  return () => {
    registeredOn.off('location:update', handler);
  };
}

/**
 * Subscribe to a salesman going offline (stopped tracking or logged out), so
 * their pin can be removed at once instead of lingering until the next poll.
 * Returns an unsubscribe function.
 */
export function onTrackingStopped(callback) {
  if (!socket) {
    console.warn('Socket not connected — cannot subscribe to tracking updates');
    return () => {};
  }

  const handler = (data) => callback(data);
  socket.on('tracking:stopped', handler);

  const registeredOn = socket;
  return () => {
    registeredOn.off('tracking:stopped', handler);
  };
}

/**
 * A salesman crossing out of their working area, and coming back.
 *
 * The server only emits on the crossing, and at most once per quiet period
 * while they stay out, so these fire rarely enough to raise a toast for each.
 */
export function onGeofenceBreach(callback) {
  if (!socket) {
    console.warn('Socket not connected — cannot subscribe to geofence alerts');
    return () => {};
  }
  const handler = (data) => callback(data);
  socket.on('geofence:breach', handler);
  const registeredOn = socket;
  return () => registeredOn.off('geofence:breach', handler);
}

export function onGeofenceReturn(callback) {
  if (!socket) return () => {};
  const handler = (data) => callback(data);
  socket.on('geofence:returned', handler);
  const registeredOn = socket;
  return () => registeredOn.off('geofence:returned', handler);
}

/**
 * Get the current socket connection status.
 */
export function isConnected() {
  return socket?.connected ?? false;
}
