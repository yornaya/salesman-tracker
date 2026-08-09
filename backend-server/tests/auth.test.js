/**
 * Auth Module Tests
 *
 * Tests for JWT generation, password hashing, and employee code generation.
 * These tests do NOT require a database connection.
 */

const jwt = require('jsonwebtoken');
const env = require('../src/config/env');
const { generateToken, verifyToken } = require('../src/utils/jwtHelper');
const { hashPassword, comparePassword } = require('../src/utils/hashPassword');
const { generateEmployeeCode, generatePassword } = require('../src/utils/generateEmployeeCode');

// ─── JWT Tests ─────────────────────────────────────────────────────────
describe('JWT Helper', () => {
  test('generateToken creates a valid JWT string', () => {
    const token = generateToken({ id: 'test-id', role: 'merchant' });
    expect(token).toBeDefined();
    expect(typeof token).toBe('string');
    expect(token.split('.')).toHaveLength(3); // JWT has 3 parts
  });

  test('verifyToken decodes a valid token', () => {
    const payload = { id: 'user-123', role: 'employee' };
    const token = generateToken(payload);
    const { payload: decoded, expired } = verifyToken(token);

    expect(decoded).not.toBeNull();
    expect(decoded.id).toBe('user-123');
    expect(decoded.role).toBe('employee');
    expect(expired).toBe(false);
  });

  test('verifyToken reports a malformed token as invalid, not expired', () => {
    expect(verifyToken('invalid.token.string')).toEqual({ payload: null, expired: false });
  });

  test('verifyToken reports a tampered token as invalid, not expired', () => {
    const token = generateToken({ id: 'test', role: 'merchant' });
    const tampered = token.slice(0, -5) + 'XXXXX';
    expect(verifyToken(tampered)).toEqual({ payload: null, expired: false });
  });

  // The distinction is the point: a client must be able to tell "sign in
  // again" apart from "this token was tampered with".
  test('verifyToken flags an expired token as expired', () => {
    const expiredToken = jwt.sign({ id: 'test', role: 'merchant' }, env.JWT_SECRET, { expiresIn: '-1s' });
    expect(verifyToken(expiredToken)).toEqual({ payload: null, expired: true });
  });
});

// ─── Password Hashing Tests ────────────────────────────────────────────
describe('Password Hashing', () => {
  test('hashPassword returns a hash string', async () => {
    const hash = await hashPassword('testPassword123');
    expect(hash).toBeDefined();
    expect(typeof hash).toBe('string');
    expect(hash.length).toBeGreaterThan(20);
  });

  test('comparePassword returns true for matching password', async () => {
    const password = 'MyS3cur3P@ss';
    const hash = await hashPassword(password);
    const match = await comparePassword(password, hash);
    expect(match).toBe(true);
  });

  test('comparePassword returns false for wrong password', async () => {
    const hash = await hashPassword('correctPassword');
    const match = await comparePassword('wrongPassword', hash);
    expect(match).toBe(false);
  });

  test('same password produces different hashes each time', async () => {
    const hash1 = await hashPassword('samePassword');
    const hash2 = await hashPassword('samePassword');
    expect(hash1).not.toBe(hash2);
  });
});

// ─── Employee Code Generation Tests ────────────────────────────────────
describe('Employee Code Generation', () => {
  // Crockford-style base32 — no I, L, O or U, so codes can't be misread aloud.
  test('generateEmployeeCode returns SLM-XXXXXX format', () => {
    const code = generateEmployeeCode();
    expect(code).toMatch(/^SLM-[0-9ABCDEFGHJKMNPQRSTVWXYZ]{6}$/);
  });

  test('generateEmployeeCode never emits the ambiguous letters I, L, O or U', () => {
    for (let i = 0; i < 500; i++) {
      expect(generateEmployeeCode().slice(4)).not.toMatch(/[ILOU]/);
    }
  });

  test('generateEmployeeCode produces unique codes', () => {
    const codes = new Set();
    for (let i = 0; i < 100; i++) {
      codes.add(generateEmployeeCode());
    }
    expect(codes.size).toBe(100);
  });

  test('generatePassword returns string of expected length', () => {
    const pwd = generatePassword();
    // 14 by default: a generated credential must clear the 12-character floor
    // the merchant's own password has to, or it is the weakest in the system.
    expect(pwd).toHaveLength(14);
  });

  test('generatePassword with custom length', () => {
    const pwd = generatePassword(12);
    expect(pwd).toHaveLength(12);
    // All characters should be from the valid set (no unexpected symbols)
    expect(pwd).toMatch(/^[ABCDEFGHJKLMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789!@#$]+$/);
  });
});
