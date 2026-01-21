/**
 * Auth Routes - Login, Register, Token Management
 */

const express = require('express');
const bcrypt = require('bcryptjs');
const { generateAccessToken, generateRefreshToken, verifyToken } = require('../helpers/jwt');
const { authenticateToken } = require('../middleware/auth');
const { verifyXanoPassword } = require('../helpers/xanoPassword');
const db = require('../helpers/db');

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
    const user = db.prepare(`
      SELECT * FROM user 
      WHERE (email = ? OR phone = ?) 
      AND active = 1
    `).get(username, username);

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

    // Parse JSON fields
    try {
      user.platforms = user.platforms ? JSON.parse(user.platforms) : [];
      user.departments = user.departments ? JSON.parse(user.departments) : [];
      user.settings = user.settings ? JSON.parse(user.settings) : {};
    } catch (e) {
      console.error('JSON parse error:', e);
    }

    // If admin, get all firm_store list
    let firmStores = [];
    if (user.admin === 1) {
      firmStores = db.prepare(`
        SELECT id, code, name, domain, status, packet_id, firm_id
        FROM firm_store
        WHERE status = 1
        ORDER BY name ASC
      `).all();
    }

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
    const user = db.prepare('SELECT id, email, role, admin FROM user WHERE id = ? AND active = 1').get(decoded.userId);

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
router.get('/me', authenticateToken, (req, res) => {
  try {
    const user = req.user;
    
    // Parse JSON fields
    user.platforms = user.platforms ? JSON.parse(user.platforms) : [];
    user.departments = user.departments ? JSON.parse(user.departments) : [];
    const userSettings = user.settings ? JSON.parse(user.settings) : [];
    
    // Get firm information
    let firm = null;
    if (user.firm_id) {
      firm = db.prepare('SELECT code, name, status FROM firm WHERE id = ?').get(user.firm_id);
    }
    
    // Get store information
    let store = [];
    if (user.firm_store_id) {
      const storeData = db.prepare(`
        SELECT id, code, name, domain, status, packet_id, settings 
        FROM firm_store 
        WHERE id = ?
      `).get(user.firm_store_id);
      
      if (storeData) {
        try {
          storeData.settings = storeData.settings ? JSON.parse(storeData.settings) : [];
        } catch (e) {
          storeData.settings = [];
        }
        store = [storeData];
      }
    }
    
    // Get navigation menu for user's active platform (role)
    const nav = db.prepare(`
      SELECT 
        id, created_at, non, top_id, platform, name, desc, url, 
        icon, path, sort, status, nav, language, log, project
      FROM system_nav 
      WHERE platform = ? AND status = 1
      ORDER BY sort ASC, id ASC
    `).all(user.role);
    
    // Parse JSON fields in navigation
    nav.forEach(item => {
      try {
        item.language = item.language ? JSON.parse(item.language) : [];
        item.log = item.log ? JSON.parse(item.log) : {};
        item.project = item.project ? JSON.parse(item.project) : [];
      } catch (e) {
        item.language = [];
        item.log = {};
        item.project = [];
      }
    });
    
    // Get user modules (mod) - This might need adjustment based on actual table structure
    // For now, returning empty array as we don't have user_mod table info
    const mod = [];
    
    // If admin, get all firm_store list
    let firmStores = [];
    if (user.admin === 1) {
      firmStores = db.prepare(`
        SELECT id, code, name, domain, status, packet_id, firm_id
        FROM firm_store
        WHERE status = 1
        ORDER BY name ASC
      `).all();
    }
    
    // Prepare response with only necessary user fields
    const responseUser = {
      id: user.id,
      created_at: user.created_at,
      admin: user.admin,
      firm_id: user.firm_id,
      firm_store_id: user.firm_store_id,
      firm_user_id: user.firm_user_id,
      name: user.name,
      phone: user.phone,
      email: user.email,
      role: user.role,
      department_id: user.department_id,
      platforms: user.platforms,
      departments: user.departments,
      firm: firm,
      store: store,
      settings: userSettings,
      mod: mod
    };

    res.json({
      success: true,
      data: {
        user: responseUser,
        firmStores: firmStores,
        nav: nav,
        platforms: user.platforms
      }
    });
  } catch (error) {
    console.error('Error in /me endpoint:', error);
    res.status(500).json({
      success: false,
      message: 'Internal server error'
    });
  }
});

/**
 * @swagger
 * /auth/logout:
 *   post:
 *     summary: Logout user
 *     tags: [Auth]
 *     security:
 *       - bearerAuth: []
 *     responses:
 *       200:
 *         description: Logout successful
 */
router.post('/logout', authenticateToken, (req, res) => {
  // In a real implementation, you would invalidate the token in a blacklist
  res.json({
    success: true,
    message: 'Logout successful'
  });
});

/**
 * @swagger
 * /auth/change-platform:
 *   post:
 *     summary: Change user's active platform (role)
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
 *                 description: New platform name
 *     responses:
 *       200:
 *         description: Platform changed successfully
 *       400:
 *         description: Invalid platform
 */
router.post('/change-platform', authenticateToken, (req, res) => {
  try {
    const { platform } = req.body;
    const userId = req.user.id;

    if (!platform) {
      return res.status(400).json({
        success: false,
        message: 'Platform is required'
      });
    }

    // Kullanıcının platform'a erişimi var mı kontrol et
    const user = db.prepare('SELECT platforms FROM user WHERE id = ?').get(userId);
    
    if (!user) {
      return res.status(404).json({
        success: false,
        message: 'User not found'
      });
    }

    const userPlatforms = user.platforms ? JSON.parse(user.platforms) : [];
    
    console.log('Platform change request:', {
      requestedPlatform: platform,
      userPlatforms: userPlatforms,
      currentRole: req.user.role
    });
    
    // Platform listesinde var mı veya boş array ise tüm platformlara izin ver
    // Platform objesinde hem "name" hem "platform" field'ını kontrol et
    const hasAccess = userPlatforms.length === 0 || 
                      userPlatforms.some(p => 
                        p.name === platform || 
                        p.platform === platform || 
                        p === platform
                      );

    console.log('Access check result:', hasAccess);

    if (!hasAccess) {
      return res.status(403).json({
        success: false,
        message: 'You do not have access to this platform'
      });
    }

    // User'ın role'ünü güncelle
    db.prepare('UPDATE user SET role = ? WHERE id = ?').run(platform, userId);

    // Güncellenmiş user bilgisini al ve /me endpoint'indeki gibi tüm dataları dön
    const updatedUser = db.prepare(`
      SELECT 
        id, created_at, admin, firm_id, firm_store_id, firm_user_id, fcode,
        name, phone, email, role, platforms, department_id, departments, 
        status, active, settings
      FROM user WHERE id = ?
    `).get(userId);

    // Parse JSON fields
    updatedUser.platforms = updatedUser.platforms ? JSON.parse(updatedUser.platforms) : [];
    updatedUser.departments = updatedUser.departments ? JSON.parse(updatedUser.departments) : [];
    const userSettings = updatedUser.settings ? JSON.parse(updatedUser.settings) : [];

    // Get firm information
    let firm = null;
    if (updatedUser.firm_id) {
      firm = db.prepare('SELECT code, name, status FROM firm WHERE id = ?').get(updatedUser.firm_id);
    }

    // Get store information
    let store = [];
    if (updatedUser.firm_store_id) {
      const storeData = db.prepare(`
        SELECT id, code, name, domain, status, packet_id, settings 
        FROM firm_store 
        WHERE id = ?
      `).get(updatedUser.firm_store_id);
      
      if (storeData) {
        try {
          storeData.settings = storeData.settings ? JSON.parse(storeData.settings) : [];
        } catch (e) {
          storeData.settings = [];
        }
        store = [storeData];
      }
    }

    // Get navigation menu for new platform
    const nav = db.prepare(`
      SELECT 
        id, created_at, non, top_id, platform, name, desc, url, 
        icon, path, sort, status, nav, language, log, project
      FROM system_nav 
      WHERE platform = ? AND status = 1
      ORDER BY sort ASC, id ASC
    `).all(platform);

    // Parse JSON fields in navigation
    nav.forEach(item => {
      try {
        item.language = item.language ? JSON.parse(item.language) : [];
        item.log = item.log ? JSON.parse(item.log) : {};
        item.project = item.project ? JSON.parse(item.project) : [];
      } catch (e) {
        item.language = [];
        item.log = {};
        item.project = [];
      }
    });

    const mod = [];

    // Prepare response
    const responseUser = {
      id: updatedUser.id,
      created_at: updatedUser.created_at,
      admin: updatedUser.admin,
      firm_id: updatedUser.firm_id,
      firm_store_id: updatedUser.firm_store_id,
      firm_user_id: updatedUser.firm_user_id,
      name: updatedUser.name,
      phone: updatedUser.phone,
      email: updatedUser.email,
      role: updatedUser.role,
      department_id: updatedUser.department_id,
      platforms: updatedUser.platforms,
      departments: updatedUser.departments,
      firm: firm,
      store: store,
      settings: userSettings,
      mod: mod
    };

    res.json({
      success: true,
      message: 'Platform changed successfully',
      data: {
        user: responseUser,
        nav: nav,
        platforms: updatedUser.platforms
      }
    });
  } catch (error) {
    console.error('Error in /change-platform endpoint:', error);
    res.status(500).json({
      success: false,
      message: 'Internal server error'
    });
  }
});

module.exports = router;
