/**
 * Xano Password Helper - SHA-256 + Salt format
 * Format: salt.hash (16 chars hex . 64 chars hex)
 */

const crypto = require('crypto');

/**
 * Verify Xano password format (salt.hash)
 * @param {string} password - Plain text password
 * @param {string} storedPassword - Stored password in format: salt.hash
 * @returns {boolean}
 */
const verifyXanoPassword = (password, storedPassword) => {
  if (!password || !storedPassword) {
    console.log('[Xano Auth] Missing password or storedPassword');
    return false;
  }

  // Split salt and hash
  const parts = storedPassword.split('.');
  if (parts.length !== 2) {
    console.log('[Xano Auth] Invalid hash format - expected "salt.hash"');
    return false;
  }

  const [salt, storedHash] = parts;

  // Validate hash format
  if (!salt || !storedHash || storedHash.length !== 64) {
    console.log('[Xano Auth] Invalid salt or hash length');
    return false;
  }

  // Generate hash with salt (SHA256(salt + password))
  const computedHash = crypto
    .createHash('sha256')
    .update(salt + password)
    .digest('hex');

  console.log('[Xano Auth] Verification:', {
    salt: salt,
    storedHash: storedHash.substring(0, 16) + '...',
    computedHash: computedHash.substring(0, 16) + '...',
    match: computedHash === storedHash
  });

  // Timing-safe comparison
  try {
    return crypto.timingSafeEqual(
      Buffer.from(computedHash, 'hex'),
      Buffer.from(storedHash, 'hex')
    );
  } catch (err) {
    console.log('[Xano Auth] Comparison error:', err.message);
    return false;
  }
};

/**
 * Generate Xano password format
 * @param {string} password - Plain text password
 * @returns {string} - Format: salt.hash
 */
const generateXanoPassword = (password) => {
  // Generate random salt (16 chars hex)
  const salt = crypto.randomBytes(8).toString('hex');

  // Generate hash
  const hash = crypto
    .createHash('sha256')
    .update(salt + password)
    .digest('hex');

  return `${salt}.${hash}`;
};

module.exports = {
  verifyXanoPassword,
  generateXanoPassword
};
