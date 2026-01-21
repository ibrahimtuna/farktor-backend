/**
 * Auth Routes - Login, Register, Token Management (PostgreSQL)
 */

const express = require('express');
const bcrypt = require('bcryptjs');
const { generateAccessToken, generateRefreshToken, verifyToken } = require('../helpers/jwt');
const { authenticateToken } = require('../middleware/auth');
const { verifyXanoPassword } = require('../helpers/xanoPassword');
const pool = require('../helpers/db');

const router = express.Router();

/**
 * @swagger
 * /auth/login:
 *   post:
 *     summary: User login
 *     tags: [Auth]
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required:
 *               - username
 *               - password
 *             properties:
 *               username:
 *                 type: string
 *                 description: Email or phone number
 *               password:
 *                 type: string
 *                 description: User password
 *     responses:
 *       200:
 *         description: Login successful
 *       401:
 *         description: Invalid credentials
 */
router.post('/login', async (req, res, next) => {
  try {
    const { username, password } = req.body;

    // Validation
    if (!username || !password) {
      return res.status(400).json({
        success: false,
        message: 'Username and password are required'
      });
    }

    // Find user by email or phone
    const userResult = await pool.query(
      `SELECT * FROM "user" 
       WHERE (email = $1 OR phone = $2) 
       AND active = 1`,
      [username, username]
    );

    const user = userResult.rows[0];
    console.log('Login attempt:', { username, userFound: !!user });

    if (!user) {
      return res.status(401).json({
        success: false,
        message: 'Invalid credentials'
      });
    }

    // Check if password exists
    if (!user.password) {
      console.log('User has no password set');
      return res.status(401).json({
        success: false,
        message: 'Invalid credentials'
      });
    }

    // Verify password
    console.log('Comparing passwords...');
    let isPasswordValid = false;

    // Check if password is Xano format (salt.hash)
    if (user.password.includes('.') && user.password.split('.').length === 2) {
      console.log('Using Xano password format');
      isPasswordValid = verifyXanoPassword(password, user.password);
    } else {
      // Try bcrypt
      console.log('Using bcrypt format');
      isPasswordValid = await bcrypt.compare(password, user.password);
    }

    console.log('Password valid:', isPasswordValid);

    if (!isPasswordValid) {
      return res.status(401).json({
        success: false,
        message: 'Invalid credentials'
      });
    }

    // Generate tokens
    const tokenPayload = {
      userId: user.id,
      email: user.email,
      role: user.role,
      admin: user.admin
    };

    const accessToken = generateAccessToken(tokenPayload);
    const refreshToken = generateRefreshToken(tokenPayload);

    // Remove password from response
    delete user.password;

    // If admin, get all firm_store list
    let firmStores = [];
    if (user.admin === 1) {
      const storesResult = await pool.query(
        `SELECT id, code, name, domain, status, packet_id, firm_id
         FROM firm_store
         WHERE status = 1
         ORDER BY name ASC`
      );
      firmStores = storesResult.rows;
    }

    // Set cookies for better token management
    const isProduction = process.env.NODE_ENV === 'production';
    const cookieOptions = {
      httpOnly: true,
      secure: isProduction, // HTTPS only in production
      sameSite: isProduction ? 'none' : 'lax', // 'none' for cross-domain in production
      maxAge: 24 * 60 * 60 * 1000, // 24 hours
      path: '/'
    };

    res.cookie('accessToken', accessToken, cookieOptions);
    res.cookie('refreshToken', refreshToken, {
      ...cookieOptions,
      maxAge: 7 * 24 * 60 * 60 * 1000 // 7 days for refresh token
    });

    res.json({
      success: true,
      message: 'Login successful',
      data: {
        user,
        firmStores,
        accessToken,
        refreshToken
      }
    });
  } catch (error) {
    next(error);
  }
});

/**
 * @swagger
 * /auth/refresh:
 *   post:
 *     summary: Refresh access token
 *     tags: [Auth]
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required:
 *               - refreshToken
 *             properties:
 *               refreshToken:
 *                 type: string
 *     responses:
 *       200:
 *         description: Token refreshed
 *       401:
 *         description: Invalid refresh token
 */
router.post('/refresh', async (req, res, next) => {
  try {
    const { refreshToken } = req.body;

    if (!refreshToken) {
      return res.status(400).json({
        success: false,
        message: 'Refresh token is required'
      });
    }

    // Verify refresh token
    const decoded = verifyToken(refreshToken);

    // Check if user still exists and is active
    const userResult = await pool.query(
      'SELECT id, email, role, admin FROM "user" WHERE id = $1 AND active = 1',
      [decoded.userId]
    );

    const user = userResult.rows[0];

    if (!user) {
      return res.status(401).json({
        success: false,
        message: 'User not found or inactive'
      });
    }

    // Generate new access token
    const tokenPayload = {
      userId: user.id,
      email: user.email,
      role: user.role,
      admin: user.admin
    };

    const accessToken = generateAccessToken(tokenPayload);

    res.json({
      success: true,
      message: 'Token refreshed',
      data: {
        accessToken
      }
    });
  } catch (error) {
    next(error);
  }
});

/**
 * @swagger
 * /auth/me:
 *   get:
 *     summary: Get current user with navigation and related data
 *     tags: [Auth]
 *     security:
 *       - bearerAuth: []
 *     responses:
 *       200:
 *         description: User data with navigation, firm, store info
 *       401:
 *         description: Unauthorized
 */
router.get('/me', authenticateToken, async (req, res, next) => {
  try {
    const user = req.user;
    
    // Get firm information
    let firm = null;
    if (user.firm_id) {
      const firmResult = await pool.query(
        'SELECT code, name, status FROM firm WHERE id = $1',
        [user.firm_id]
      );
      firm = firmResult.rows[0] || null;
    }
    
    // Get store information
    let store = null;
    if (user.firm_store_id) {
      const storeResult = await pool.query(
        'SELECT code, name, domain, status FROM firm_store WHERE id = $1',
        [user.firm_store_id]
      );
      store = storeResult.rows[0] || null;
    }
    
    // If admin, get all firm_store list
    let firmStores = [];
    if (user.admin === 1) {
      const storesResult = await pool.query(
        `SELECT id, code, name, domain, status, packet_id, firm_id
         FROM firm_store
         WHERE status = 1
         ORDER BY name ASC`
      );
      firmStores = storesResult.rows;
    }
    
    // Prepare user settings
    const userSettings = user.settings || {};
    
    // Get navigation data from system_nav table for user's role/platform
    const navResult = await pool.query(
      `SELECT id, top_id, platform, name, "desc", url, icon, sort, nav
       FROM system_nav
       WHERE platform = $1 AND status = 1
       ORDER BY sort ASC, id ASC`,
      [user.role]
    );
    
    res.json({
      success: true,
      data: {
        user: {
          id: user.id,
          name: user.name,
          email: user.email,
          phone: user.phone,
          role: user.role,
          admin: user.admin,
          fcode: user.fcode,
          platforms: user.platforms || [],
          departments: user.departments || [],
          department_id: user.department_id,
          firm_id: user.firm_id,
          firm_store_id: user.firm_store_id,
          firm_user_id: user.firm_user_id,
          status: user.status,
          active: user.active,
          firm: firm,
          store: store,
          settings: userSettings
        },
        firmStores,
        nav: navResult.rows,
        platforms: user.platforms || []
      }
    });
  } catch (error) {
    next(error);
  }
});

/**
 * @swagger
 * /auth/logout:
 *   post:
 *     summary: User logout
 *     tags: [Auth]
 *     security:
 *       - bearerAuth: []
 *     responses:
 *       200:
 *         description: Logout successful
 */
router.post('/logout', authenticateToken, (req, res) => {
  // In a real app, you might want to blacklist the token
  // For now, client-side removal is sufficient
  res.json({
    success: true,
    message: 'Logout successful'
  });
});

/**
 * @swagger
 * /auth/change-platform:
 *   post:
 *     summary: Change user's active platform/role
 *     tags: [Auth]
 *     security:
 *       - bearerAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required:
 *               - platform
 *             properties:
 *               platform:
 *                 type: string
 *                 description: Platform/role to switch to
 *     responses:
 *       200:
 *         description: Platform changed successfully
 *       400:
 *         description: Invalid platform or user doesn't have access
 */
router.post('/change-platform', authenticateToken, async (req, res, next) => {
  try {
    const { platform } = req.body;
    const userId = req.user.id;

    if (!platform) {
      return res.status(400).json({
        success: false,
        message: 'Platform is required'
      });
    }

    // Get user data
    const userResult = await pool.query(
      'SELECT id, role, platforms, admin FROM "user" WHERE id = $1',
      [userId]
    );

    const user = userResult.rows[0];
    if (!user) {
      return res.status(404).json({
        success: false,
        message: 'User not found'
      });
    }

    // Check if user has access to this platform
    const userPlatforms = user.platforms || [];
    if (!userPlatforms.includes(platform) && user.admin !== 1) {
      return res.status(403).json({
        success: false,
        message: 'You do not have access to this platform'
      });
    }

    // Update user's role (active platform)
    await pool.query(
      'UPDATE "user" SET role = $1 WHERE id = $2',
      [platform, userId]
    );

    // Get navigation for new platform
    const navResult = await pool.query(
      `SELECT id, top_id, platform, name, "desc", url, icon, sort, nav
       FROM system_nav
       WHERE platform = $1 AND status = 1
       ORDER BY sort ASC, id ASC`,
      [platform]
    );

    res.json({
      success: true,
      message: 'Platform changed successfully',
      data: {
        platform,
        nav: navResult.rows
      }
    });
  } catch (error) {
    next(error);
  }
});

module.exports = router;
