/**
 * Database Helper - PostgreSQL Connection
 */

const { Pool } = require('pg');

const pool = new Pool({
  host: process.env.DB_HOST || 'localhost',
  port: process.env.DB_PORT || 20500,
  user: process.env.DB_USER || 'farktor',
  password: process.env.DB_PASSWORD || 'farktor_secure_2026',
  database: process.env.DB_NAME || 'farktor',
  max: 20,
  idleTimeoutMillis: 30000,
  connectionTimeoutMillis: 2000,
});

pool.on('connect', () => {
  console.log('✓ Connected to PostgreSQL database');
});

pool.on('error', (err) => {
  console.error('Database pool error:', err);
  process.exit(-1);
});

module.exports = pool;
