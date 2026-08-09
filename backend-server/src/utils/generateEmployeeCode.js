const crypto = require('crypto');

// Crockford-style base32: no I, L, O, U — unambiguous when read aloud or typed.
const CODE_ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
const CODE_LENGTH = 6;

/**
 * Generate an employee code in the format: SLM-XXXXXX
 *
 * The old version hexed 4 random bytes then sliced to 6 chars, throwing away a
 * byte and leaving 24 bits (16.7M values). Drawing 6 symbols from a 32-char
 * alphabet gives 32^6 ≈ 1.07 billion — but codes are still UNIQUE NOT NULL, so
 * the caller must retry on a collision (see employeeController.create).
 * @returns {string}
 */
function generateEmployeeCode() {
  let rand = '';
  for (let i = 0; i < CODE_LENGTH; i++) {
    rand += CODE_ALPHABET.charAt(crypto.randomInt(CODE_ALPHABET.length));
  }
  return `SLM-${rand}`;
}

/**
 * Generate a secure random password for a new salesman.
 *
 * 14 characters from a 58-symbol alphabet is ~82 bits. The default was 10,
 * which sat below the 12-character floor the merchant's own password has to
 * clear — a generated credential should not be the weakest one in the system.
 *
 * @param {number} length - Desired length (default 14)
 * @returns {string}
 */
function generatePassword(length = 14) {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789!@#$';
  let password = '';
  for (let i = 0; i < length; i++) {
    password += chars.charAt(crypto.randomInt(chars.length));
  }
  return password;
}

module.exports = { generateEmployeeCode, generatePassword };
