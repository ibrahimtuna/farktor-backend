/**
 * Admin Routes - System Management
 */

const express = require('express');
const { authenticateToken, requireAdmin } = require('../middleware/auth');
const pool = require('../helpers/db');

const router = express.Router();

/**
 * GET /admin/system-nav
 * Get all navigation items with optional filters
 */
router.get('/system-nav', authenticateToken, requireAdmin, async (req, res, next) => {
  try {
    const { platform, status, top_id, search } = req.query;
    
    let query = `
      SELECT 
        sn.id, sn.created_at, sn.non, sn.top_id, sn.platform, sn.name, sn."desc", sn.url, 
        sn.icon, sn.path, sn.sort, sn.status, sn.nav, sn.language, sn.log, sn.project,
        (SELECT COUNT(*) FROM system_department WHERE sn.id = ANY(navs)) as department_count,
        (SELECT COUNT(*) FROM system_product WHERE sn.id = ANY(navs)) as product_count
      FROM system_nav sn
      WHERE sn.non = 0
    `;
    
    const params = [];
    let paramIndex = 1;
    
    if (platform) {
      query += ` AND sn.platform = $${paramIndex++}`;
      params.push(platform);
    }
    
    if (status !== undefined) {
      query += ` AND sn.status = $${paramIndex++}`;
      params.push(parseInt(status));
    }
    
    if (top_id !== undefined) {
      query += ` AND sn.top_id = $${paramIndex++}`;
      params.push(parseInt(top_id));
    }
    
    if (search) {
      query += ` AND (sn.name ILIKE $${paramIndex++} OR sn."desc" ILIKE $${paramIndex++})`;
      const searchPattern = `%${search}%`;
      params.push(searchPattern, searchPattern);
    }
    
    query += ` ORDER BY sn.platform ASC, sn.sort ASC, sn.id ASC`;
    
    const result = await pool.query(query, params);
    
    res.json({
      success: true,
      data: result.rows
    });
  } catch (error) {
    next(error);
  }
});

/**
 * PUT /admin/system-nav/reorder
 * Update sort order for multiple navigation items
 */
router.put('/system-nav/reorder', authenticateToken, requireAdmin, async (req, res, next) => {
  try {
    const { items } = req.body;
    
    if (!items || !Array.isArray(items) || items.length === 0) {
      return res.status(400).json({
        success: false,
        message: 'Items array is required'
      });
    }
    
    // Start transaction
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      
      // Update each item's sort order
      for (const item of items) {
        if (!item.id || !item.sort) {
          throw new Error('Each item must have id and sort properties');
        }
        
        await client.query(
          'UPDATE system_nav SET sort = $1 WHERE id = $2 AND non = 0',
          [item.sort, item.id]
        );
      }
      
      await client.query('COMMIT');
      
      res.json({
        success: true,
        message: 'Sort order updated successfully'
      });
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  } catch (error) {
    next(error);
  }
});

/**
 * GET /admin/system-nav/:id
 * Get single navigation item
 */
router.get('/system-nav/:id', authenticateToken, requireAdmin, async (req, res, next) => {
  try {
    const { id } = req.params;
    
    const result = await pool.query(
      `SELECT id, created_at, non, top_id, platform, name, "desc", url, 
              icon, path, sort, status, nav, language, log, project
       FROM system_nav
       WHERE id = $1 AND non = 0`,
      [id]
    );
    
    if (result.rows.length === 0) {
      return res.status(404).json({
        success: false,
        message: 'Navigation item not found'
      });
    }
    
    res.json({
      success: true,
      data: result.rows[0]
    });
  } catch (error) {
    next(error);
  }
});

/**
 * POST /admin/system-nav
 * Create new navigation item
 */
router.post('/system-nav', authenticateToken, requireAdmin, async (req, res, next) => {
  try {
    const {
      top_id = 0,
      platform,
      name,
      desc = '',
      url = '',
      icon = '',
      path = '',
      status = 1,
      nav = 1,
      language = [],
      log = {},
      project = []
    } = req.body;
    
    // Validation
    if (!platform || !name) {
      return res.status(400).json({
        success: false,
        message: 'Platform and name are required'
      });
    }
    
    // Otomatik sort hesaplama: platform ve top_id'ye göre en son sırayı bul
    const sortResult = await pool.query(
      `SELECT COALESCE(MAX(sort), 0) + 1 as next_sort 
       FROM system_nav 
       WHERE platform = $1 AND top_id = $2`,
      [platform, top_id]
    );
    const sort = sortResult.rows[0].next_sort;
    
    // log sutununu güncelle - ekleyen kullanıcıyı kaydet
    const currentLog = log || {};
    const updatedLog = {
      ...currentLog,
      record_user_id: req.user.id,
      record_time: Date.now()
    };
    
    const result = await pool.query(
      `INSERT INTO system_nav 
       (created_at, top_id, platform, name, "desc", url, icon, path, sort, status, nav, language, log, project)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)
       RETURNING id, created_at, top_id, platform, name, "desc", url, icon, path, sort, status, nav`,
      [
        Date.now(),
        top_id,
        platform,
        name,
        desc,
        url,
        icon,
        path,
        sort,
        status,
        nav,
        JSON.stringify(language),
        JSON.stringify(updatedLog),
        JSON.stringify(project)
      ]
    );
    
    res.status(201).json({
      success: true,
      message: 'Navigation item created successfully',
      data: result.rows[0]
    });
  } catch (error) {
    next(error);
  }
});

/**
 * PUT /admin/system-nav/:id
 * Update navigation item
 */
router.put('/system-nav/:id', authenticateToken, requireAdmin, async (req, res, next) => {
  try {
    const { id } = req.params;
    const {
      top_id,
      platform,
      name,
      desc,
      url,
      icon,
      path,
      sort,
      status,
      nav,
      language,
      log,
      project
    } = req.body;
    
    // Check if item exists and get current log
    const checkResult = await pool.query('SELECT id, log FROM system_nav WHERE id = $1 AND non = 0', [id]);
    if (checkResult.rows.length === 0) {
      return res.status(404).json({
        success: false,
        message: 'Navigation item not found'
      });
    }
    
    // log sutununu güncelle - düzenleyen kullanıcıyı kaydet
    const currentLog = checkResult.rows[0].log || {};
    const updatedLog = {
      ...currentLog,
      update_user_id: req.user.id,
      update_time: Date.now()
    };
    
    // Build update query dynamically
    const updates = [];
    const params = [];
    let paramIndex = 1;
    
    // log sutununu her zaman güncelle
    updates.push(`log = $${paramIndex++}`);
    params.push(JSON.stringify(updatedLog));
    
    if (top_id !== undefined) {
      updates.push(`top_id = $${paramIndex++}`);
      params.push(top_id);
    }
    if (platform) {
      updates.push(`platform = $${paramIndex++}`);
      params.push(platform);
    }
    if (name) {
      updates.push(`name = $${paramIndex++}`);
      params.push(name);
    }
    if (desc !== undefined) {
      updates.push(`"desc" = $${paramIndex++}`);
      params.push(desc);
    }
    if (url !== undefined) {
      updates.push(`url = $${paramIndex++}`);
      params.push(url);
    }
    if (icon !== undefined) {
      updates.push(`icon = $${paramIndex++}`);
      params.push(icon);
    }
    if (path !== undefined) {
      updates.push(`path = $${paramIndex++}`);
      params.push(path);
    }
    if (sort !== undefined) {
      updates.push(`sort = $${paramIndex++}`);
      params.push(sort);
    }
    if (status !== undefined) {
      updates.push(`status = $${paramIndex++}`);
      params.push(status);
    }
    if (nav !== undefined) {
      updates.push(`nav = $${paramIndex++}`);
      params.push(nav);
    }
    if (language !== undefined) {
      updates.push(`language = $${paramIndex++}`);
      params.push(JSON.stringify(language));
    }
    if (log !== undefined) {
      updates.push(`log = $${paramIndex++}`);
      params.push(JSON.stringify(log));
    }
    if (project !== undefined) {
      updates.push(`project = $${paramIndex++}`);
      params.push(JSON.stringify(project));
    }
    
    if (updates.length === 0) {
      return res.status(400).json({
        success: false,
        message: 'No fields to update'
      });
    }
    
    params.push(id);
    const query = `
      UPDATE system_nav 
      SET ${updates.join(', ')}
      WHERE id = $${paramIndex} AND non = 0
      RETURNING id, top_id, platform, name, "desc", url, icon, path, sort, status, nav
    `;
    
    const result = await pool.query(query, params);
    
    res.json({
      success: true,
      message: 'Navigation item updated successfully',
      data: result.rows[0]
    });
  } catch (error) {
    next(error);
  }
});

/**
 * DELETE /admin/system-nav/:id
 * Soft delete navigation item (set non = 1)
 */
router.delete('/system-nav/:id', authenticateToken, requireAdmin, async (req, res, next) => {
  try {
    const { id } = req.params;
    
    // log sutununu güncelle - silen kullanıcıyı kaydet
    const checkResult = await pool.query('SELECT log FROM system_nav WHERE id = $1 AND non = 0', [id]);
    if (checkResult.rows.length === 0) {
      return res.status(404).json({
        success: false,
        message: 'Navigation item not found'
      });
    }
    
    const currentLog = checkResult.rows[0].log || {};
    const updatedLog = {
      ...currentLog,
      delete_user_id: req.user.id,
      delete_time: Date.now()
    };
    
    const result = await pool.query(
      'UPDATE system_nav SET non = 1, log = $1 WHERE id = $2 AND non = 0 RETURNING id',
      [JSON.stringify(updatedLog), id]
    );
    
    if (result.rows.length === 0) {
      return res.status(404).json({
        success: false,
        message: 'Navigation item not found'
      });
    }
    
    res.json({
      success: true,
      message: 'Navigation item deleted successfully'
    });
  } catch (error) {
    next(error);
  }
});

/**
 * GET /admin/system-nav/platforms
 * Get list of all platforms
 */
router.get('/system-nav-platforms', authenticateToken, requireAdmin, async (req, res, next) => {
  try {
    const result = await pool.query(
      'SELECT DISTINCT platform FROM system_nav WHERE non = 0 ORDER BY platform ASC'
    );
    
    res.json({
      success: true,
      data: result.rows.map(row => row.platform)
    });
  } catch (error) {
    next(error);
  }
});

/**
 * GET /admin/system-nav-stats
 * Get statistics for system_nav table
 */
router.get('/system-nav-stats', authenticateToken, requireAdmin, async (req, res, next) => {
  try {
    const result = await pool.query(
      `SELECT 
        COUNT(*) FILTER (WHERE non = 0) as total_records,
        COUNT(*) FILTER (WHERE non = 0 AND status = 1) as active_records
       FROM system_nav`
    );
    
    res.json({
      success: true,
      data: result.rows[0]
    });
  } catch (error) {
    next(error);
  }
});

/**
 * GET /admin/system-department
 * Get all departments with filters
 */
router.get('/system-department', authenticateToken, requireAdmin, async (req, res, next) => {
  try {
    const { status, search, top_id } = req.query;
    
    let query = `
      SELECT 
        sd.id, sd.created_at, sd.non, sd.top_id, sd.name, sd.sort, sd.status, sd.navs, sd.log,
        COALESCE(array_length(sd.navs, 1), 0) as nav_count
      FROM system_department sd
      WHERE sd.non = 0
    `;
    
    const params = [];
    let paramIndex = 1;
    
    if (status !== undefined) {
      query += ` AND sd.status = $${paramIndex++}`;
      params.push(parseInt(status));
    }
    
    if (top_id !== undefined) {
      query += ` AND sd.top_id = $${paramIndex++}`;
      params.push(parseInt(top_id));
    }
    
    if (search) {
      query += ` AND sd.name ILIKE $${paramIndex++}`;
      params.push(`%${search}%`);
    }
    
    query += ` ORDER BY sd.sort ASC, sd.id ASC`;
    
    const result = await pool.query(query, params);
    
    res.json({
      success: true,
      data: result.rows
    });
  } catch (error) {
    next(error);
  }
});

/**
 * GET /admin/system-department-stats
 * Get statistics for system_department table
 */
router.get('/system-department-stats', authenticateToken, requireAdmin, async (req, res, next) => {
  try {
    const result = await pool.query(
      `SELECT 
        COUNT(*) FILTER (WHERE non = 0) as total_records,
        COUNT(*) FILTER (WHERE non = 0 AND status = 1) as active_records
       FROM system_department`
    );
    
    res.json({
      success: true,
      data: result.rows[0]
    });
  } catch (error) {
    next(error);
  }
});

/**
 * POST /admin/system-department
 * Create new department
 */
router.post('/system-department', authenticateToken, requireAdmin, async (req, res, next) => {
  try {
    const {
      name,
      status = 1,
      log = {}
    } = req.body;
    
    if (!name) {
      return res.status(400).json({
        success: false,
        message: 'Name is required'
      });
    }
    
    // Auto sort
    const sortResult = await pool.query(
      `SELECT COALESCE(MAX(sort), 0) + 1 as next_sort FROM system_department`
    );
    const sort = sortResult.rows[0].next_sort;
    
    // Log
    const updatedLog = {
      ...log,
      record_user_id: req.user.id,
      record_time: Date.now()
    };
    
    const result = await pool.query(
      `INSERT INTO system_department (created_at, name, sort, status, log)
       VALUES ($1, $2, $3, $4, $5)
       RETURNING id, created_at, name, sort, status`,
      [Date.now(), name, sort, status, JSON.stringify(updatedLog)]
    );
    
    res.status(201).json({
      success: true,
      message: 'Department created successfully',
      data: result.rows[0]
    });
  } catch (error) {
    next(error);
  }
});

/**
 * PUT /admin/system-department/:id
 * Update department
 */
router.put('/system-department/:id', authenticateToken, requireAdmin, async (req, res, next) => {
  try {
    const { id } = req.params;
    const { name, sort, status } = req.body;
    
    const checkResult = await pool.query('SELECT id, log FROM system_department WHERE id = $1 AND non = 0', [id]);
    if (checkResult.rows.length === 0) {
      return res.status(404).json({
        success: false,
        message: 'Department not found'
      });
    }
    
    const currentLog = checkResult.rows[0].log || {};
    const updatedLog = {
      ...currentLog,
      update_user_id: req.user.id,
      update_time: Date.now()
    };
    
    const updates = [];
    const params = [];
    let paramIndex = 1;
    
    updates.push(`log = $${paramIndex++}`);
    params.push(JSON.stringify(updatedLog));
    
    if (name) {
      updates.push(`name = $${paramIndex++}`);
      params.push(name);
    }
    if (sort !== undefined) {
      updates.push(`sort = $${paramIndex++}`);
      params.push(sort);
    }
    if (status !== undefined) {
      updates.push(`status = $${paramIndex++}`);
      params.push(status);
    }
    
    params.push(id);
    const query = `
      UPDATE system_department 
      SET ${updates.join(', ')}
      WHERE id = $${paramIndex} AND non = 0
      RETURNING id, name, sort, status
    `;
    
    const result = await pool.query(query, params);
    
    res.json({
      success: true,
      message: 'Department updated successfully',
      data: result.rows[0]
    });
  } catch (error) {
    next(error);
  }
});

/**
 * DELETE /admin/system-department/:id
 * Soft delete department
 */
router.delete('/system-department/:id', authenticateToken, requireAdmin, async (req, res, next) => {
  try {
    const { id } = req.params;
    
    const checkResult = await pool.query('SELECT log FROM system_department WHERE id = $1 AND non = 0', [id]);
    if (checkResult.rows.length === 0) {
      return res.status(404).json({
        success: false,
        message: 'Department not found'
      });
    }
    
    const currentLog = checkResult.rows[0].log || {};
    const updatedLog = {
      ...currentLog,
      delete_user_id: req.user.id,
      delete_time: Date.now()
    };
    
    const result = await pool.query(
      'UPDATE system_department SET non = 1, log = $1 WHERE id = $2 AND non = 0 RETURNING id',
      [JSON.stringify(updatedLog), id]
    );
    
    res.json({
      success: true,
      message: 'Department deleted successfully'
    });
  } catch (error) {
    next(error);
  }
});

/**
 * PUT /admin/system-department/reorder
 * Update sort order for multiple departments
 */
router.put('/system-department/reorder', authenticateToken, requireAdmin, async (req, res, next) => {
  try {
    const { items } = req.body;
    
    if (!items || !Array.isArray(items) || items.length === 0) {
      return res.status(400).json({
        success: false,
        message: 'Items array is required'
      });
    }
    
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      
      for (const item of items) {
        if (!item.id || !item.sort) {
          throw new Error('Each item must have id and sort properties');
        }
        
        await client.query(
          'UPDATE system_department SET sort = $1 WHERE id = $2 AND non = 0',
          [item.sort, item.id]
        );
      }
      
      await client.query('COMMIT');
      
      res.json({
        success: true,
        message: 'Sort order updated successfully'
      });
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  } catch (error) {
    next(error);
  }
});

/**
 * GET /admin/system-product
 * Get all products/modules with optional filters
 */
router.get('/system-product', authenticateToken, requireAdmin, async (req, res, next) => {
  try {
    const { search, category, platform } = req.query;
    
    let query = `
      SELECT 
        sp.*,
        (
          SELECT string_agg(sc.name, ', ')
          FROM (
            SELECT DISTINCT cat_elem->>'category' as cat_id
            FROM system_product sp2, 
                 jsonb_array_elements(
                   CASE 
                     WHEN jsonb_typeof(sp2.categories::jsonb) = 'array' THEN sp2.categories::jsonb
                     ELSE '[]'::jsonb
                   END
                 ) cat_elem
            WHERE sp2.id = sp.id
          ) cats
          LEFT JOIN (VALUES 
            ('1', 'Mağaza Eklentileri'),
            ('2', 'Ödeme Sistemleri'),
            ('3', 'Kargo'),
            ('4', 'Pazaryeri'),
            ('5', 'Erp & Muhasebe'),
            ('6', 'Müşteri Hizmetleri'),
            ('7', 'Sosyal Medya'),
            ('8', 'Remarketing'),
            ('9', 'Web Tedarik'),
            ('10', 'Ürün'),
            ('11', 'Satış ve Pazarlama'),
            ('12', 'Üye'),
            ('13', 'Diğer')
          ) AS sc(id, name) ON cats.cat_id = sc.id
        ) as category_names
      FROM system_product sp
      WHERE sp.non = 0
    `;
    
    const params = [];
    let paramIndex = 1;
    
    if (search) {
      query += ` AND (sp.name ILIKE $${paramIndex} OR sp.short_desc ILIKE $${paramIndex})`;
      params.push(`%${search}%`);
      paramIndex++;
    }
    
    if (category) {
      query += ` AND EXISTS (
        SELECT 1 FROM jsonb_array_elements(
          CASE 
            WHEN jsonb_typeof(sp.categories::jsonb) = 'array' THEN sp.categories::jsonb
            ELSE '[]'::jsonb
          END
        ) cat WHERE cat->>'category' = $${paramIndex}
      )`;
      params.push(category);
      paramIndex++;
    }
    
    if (platform) {
      query += ` AND EXISTS (
        SELECT 1 FROM jsonb_array_elements(
          CASE 
            WHEN jsonb_typeof(sp.platforms::jsonb) = 'array' THEN sp.platforms::jsonb
            ELSE '[]'::jsonb
          END
        ) plat WHERE plat->>'platform' = $${paramIndex}
      )`;
      params.push(platform);
      paramIndex++;
    }
    
    query += ` ORDER BY sp.name ASC`;
    
    const result = await pool.query(query, params);
    
    res.json({
      success: true,
      data: result.rows
    });
  } catch (error) {
    next(error);
  }
});

/**
 * GET /admin/system-category
 * Get all categories
 */
router.get('/system-category', authenticateToken, requireAdmin, async (req, res, next) => {
  try {
    // Return hardcoded system module categories
    const categories = [
      {"id":1,"name":"Mağaza Eklentileri"},
      {"id":2,"name":"Ödeme Sistemleri"},
      {"id":3,"name":"Kargo"},
      {"id":4,"name":"Pazaryeri"},
      {"id":5,"name":"Erp & Muhasebe"},
      {"id":6,"name":"Müşteri Hizmetleri"},
      {"id":7,"name":"Sosyal Medya"},
      {"id":8,"name":"Remarketing"},
      {"id":9,"name":"Web Tedarik"},
      {"id":10,"name":"Ürün"},
      {"id":11,"name":"Satış ve Pazarlama"},
      {"id":12,"name":"Üye"},
      {"id":13,"name":"Diğer"}
    ];
    
    res.json({
      success: true,
      data: categories
    });
  } catch (error) {
    next(error);
  }
});

/**
 * GET /admin/system-product-stats
 * Get product statistics
 */
router.get('/system-product-stats', authenticateToken, requireAdmin, async (req, res, next) => {
  try {
    const result = await pool.query(`
      SELECT 
        COUNT(*) FILTER (WHERE non = 0) as total_records,
        COUNT(*) FILTER (WHERE non = 0 AND store = 1) as active_records
      FROM system_product
    `);
    
    res.json({
      success: true,
      data: result.rows[0]
    });
  } catch (error) {
    next(error);
  }
});

/**
 * GET /admin/system-product-categories
 * Get unique categories from system_product
 */
router.get('/system-product-categories', authenticateToken, requireAdmin, async (req, res, next) => {
  try {
    const result = await pool.query(`
      SELECT DISTINCT
        c.id,
        c.name
      FROM system_product p
      CROSS JOIN LATERAL jsonb_array_elements(
        CASE 
          WHEN jsonb_typeof(p.categories) = 'array' THEN p.categories
          ELSE '[]'::jsonb
        END
      ) AS cat_elem
      JOIN system_category c ON c.id = (cat_elem->>'category')::int
      WHERE p.non = 0
      ORDER BY c.name
    `);
    
    res.json({
      success: true,
      data: result.rows
    });
  } catch (error) {
    next(error);
  }
});

/**
 * POST /admin/system-product
 * Create a new product/module
 */
router.post('/system-product', authenticateToken, requireAdmin, async (req, res, next) => {
  try {
    const {
      name,
      short_desc = '',
      long_desc = '',
      store = 1,
      setup = 0,
      education = 0,
      price = 0,
      reply_price = 0,
      period = 0,
      pay = 0,
      limit = 0,
      variables = [],
      platforms = [],
      categories = [],
      selects = [],
      language = [],
      navs = []
    } = req.body;

    if (!name || !name.trim()) {
      return res.status(400).json({
        success: false,
        message: 'Modül adı gereklidir'
      });
    }

    const result = await pool.query(
      `INSERT INTO system_product (
        created_at, non, name, short_desc, long_desc, store, setup, education,
        price, reply_price, period, pay, "limit", variables, platforms, categories,
        selects, language, navs, log
      ) VALUES (
        $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20
      ) RETURNING *`,
      [
        Date.now(),
        0,
        name.trim(),
        short_desc,
        long_desc,
        store,
        setup,
        education,
        price,
        reply_price,
        period,
        pay,
        limit,
        JSON.stringify(variables),
        JSON.stringify(platforms),
        JSON.stringify(categories),
        JSON.stringify(selects),
        JSON.stringify(language),
        navs,
        JSON.stringify({
          record_time: Date.now(),
          record_user_id: req.user.id
        })
      ]
    );

    res.json({
      success: true,
      data: result.rows[0],
      message: 'Modül eklendi'
    });
  } catch (error) {
    next(error);
  }
});

/**
 * PUT /admin/system-product/:id
 * Update a product/module
 */
router.put('/system-product/:id', authenticateToken, requireAdmin, async (req, res, next) => {
  try {
    const { id } = req.params;
    const {
      name,
      short_desc,
      long_desc,
      store,
      setup,
      education,
      price,
      reply_price,
      period,
      pay,
      limit,
      variables,
      platforms,
      categories,
      selects,
      language,
      navs
    } = req.body;

    // Get current record for log update
    const current = await pool.query(
      'SELECT log FROM system_product WHERE id = $1',
      [id]
    );

    if (current.rows.length === 0) {
      return res.status(404).json({
        success: false,
        message: 'Modül bulunamadı'
      });
    }

    let log = {};
    try {
      log = typeof current.rows[0].log === 'string' 
        ? JSON.parse(current.rows[0].log) 
        : current.rows[0].log || {};
    } catch (e) {
      log = {};
    }

    log.update_time = Date.now();
    log.update_user_id = req.user.id;

    const setClauses = [];
    const values = [];
    let paramIndex = 1;

    if (name !== undefined) {
      if (!name.trim()) {
        return res.status(400).json({
          success: false,
          message: 'Modül adı boş olamaz'
        });
      }
      setClauses.push(`name = $${paramIndex++}`);
      values.push(name.trim());
    }
    if (short_desc !== undefined) {
      setClauses.push(`short_desc = $${paramIndex++}`);
      values.push(short_desc);
    }
    if (long_desc !== undefined) {
      setClauses.push(`long_desc = $${paramIndex++}`);
      values.push(long_desc);
    }
    if (store !== undefined) {
      setClauses.push(`store = $${paramIndex++}`);
      values.push(store);
    }
    if (setup !== undefined) {
      setClauses.push(`setup = $${paramIndex++}`);
      values.push(setup);
    }
    if (education !== undefined) {
      setClauses.push(`education = $${paramIndex++}`);
      values.push(education);
    }
    if (price !== undefined) {
      setClauses.push(`price = $${paramIndex++}`);
      values.push(price);
    }
    if (reply_price !== undefined) {
      setClauses.push(`reply_price = $${paramIndex++}`);
      values.push(reply_price);
    }
    if (period !== undefined) {
      setClauses.push(`period = $${paramIndex++}`);
      values.push(period);
    }
    if (pay !== undefined) {
      setClauses.push(`pay = $${paramIndex++}`);
      values.push(pay);
    }
    if (limit !== undefined) {
      setClauses.push(`"limit" = $${paramIndex++}`);
      values.push(limit);
    }
    if (variables !== undefined) {
      setClauses.push(`variables = $${paramIndex++}`);
      values.push(JSON.stringify(variables));
    }
    if (platforms !== undefined) {
      setClauses.push(`platforms = $${paramIndex++}`);
      values.push(JSON.stringify(platforms));
    }
    if (categories !== undefined) {
      setClauses.push(`categories = $${paramIndex++}`);
      values.push(JSON.stringify(categories));
    }
    if (selects !== undefined) {
      setClauses.push(`selects = $${paramIndex++}`);
      values.push(JSON.stringify(selects));
    }
    if (language !== undefined) {
      setClauses.push(`language = $${paramIndex++}`);
      values.push(JSON.stringify(language));
    }
    if (navs !== undefined) {
      setClauses.push(`navs = $${paramIndex++}`);
      values.push(navs);
    }

    setClauses.push(`log = $${paramIndex++}`);
    values.push(JSON.stringify(log));

    values.push(id);

    const result = await pool.query(
      `UPDATE system_product 
       SET ${setClauses.join(', ')}
       WHERE id = $${paramIndex} AND non = 0
       RETURNING *`,
      values
    );

    if (result.rows.length === 0) {
      return res.status(404).json({
        success: false,
        message: 'Modül bulunamadı'
      });
    }

    res.json({
      success: true,
      data: result.rows[0],
      message: 'Modül güncellendi'
    });
  } catch (error) {
    next(error);
  }
});

/**
 * DELETE /admin/system-product/:id
 * Soft delete a product/module
 */
router.delete('/system-product/:id', authenticateToken, requireAdmin, async (req, res, next) => {
  try {
    const { id } = req.params;

    // Get current record for log update
    const current = await pool.query(
      'SELECT log FROM system_product WHERE id = $1',
      [id]
    );

    if (current.rows.length === 0) {
      return res.status(404).json({
        success: false,
        message: 'Modül bulunamadı'
      });
    }

    let log = {};
    try {
      log = typeof current.rows[0].log === 'string' 
        ? JSON.parse(current.rows[0].log) 
        : current.rows[0].log || {};
    } catch (e) {
      log = {};
    }

    log.delete_time = Date.now();
    log.delete_user_id = req.user.id;

    const result = await pool.query(
      `UPDATE system_product 
       SET non = 1, log = $1
       WHERE id = $2 AND non = 0
       RETURNING id`,
      [JSON.stringify(log), id]
    );

    if (result.rows.length === 0) {
      return res.status(404).json({
        success: false,
        message: 'Modül bulunamadı veya zaten silinmiş'
      });
    }

    res.json({
      success: true,
      message: 'Modül silindi'
    });
  } catch (error) {
    next(error);
  }
});

/**
 * GET /admin/system-product/:id/permissions
 * Get product permissions (navs)
 */
router.get('/system-product/:id/permissions', authenticateToken, requireAdmin, async (req, res, next) => {
  try {
    const { id } = req.params;

    const result = await pool.query(
      'SELECT navs FROM system_product WHERE id = $1 AND non = 0',
      [id]
    );

    if (result.rows.length === 0) {
      return res.status(404).json({
        success: false,
        message: 'Modül bulunamadı'
      });
    }

    res.json({
      success: true,
      data: {
        navs: result.rows[0].navs || []
      }
    });
  } catch (error) {
    next(error);
  }
});

/**
 * PUT /admin/system-product/:id/permissions
 * Update product permissions (navs)
 */
router.put('/system-product/:id/permissions', authenticateToken, requireAdmin, async (req, res, next) => {
  try {
    const { id } = req.params;
    const { navs = [] } = req.body;

    const result = await pool.query(
      `UPDATE system_product 
       SET navs = $1
       WHERE id = $2 AND non = 0
       RETURNING id`,
      [navs, id]
    );

    if (result.rows.length === 0) {
      return res.status(404).json({
        success: false,
        message: 'Modül bulunamadı'
      });
    }

    res.json({
      success: true,
      message: 'Yetkilendirme güncellendi'
    });
  } catch (error) {
    next(error);
  }
});

/**
 * PUT /admin/system-nav/:id/permissions
 * Update nav permissions for departments and products
 */
router.put('/system-nav/:id/permissions', authenticateToken, requireAdmin, async (req, res, next) => {
  try {
    const { id } = req.params;
    const { departments = [], products = [] } = req.body;

    const client = await pool.connect();
    try {
      await client.query('BEGIN');

      // Update departments - add nav id to their navs array
      for (const deptId of departments) {
        await client.query(
          `UPDATE system_department 
           SET navs = CASE 
             WHEN $1 = ANY(navs) THEN navs
             ELSE array_append(navs, $1)
           END
           WHERE id = $2`,
          [parseInt(id), deptId]
        );
      }

      // Remove nav id from departments not in the list
      if (departments.length > 0) {
        await client.query(
          `UPDATE system_department 
           SET navs = array_remove(navs, $1)
           WHERE id NOT IN (${departments.map((_, i) => `$${i + 2}`).join(',')})
           AND $1 = ANY(navs)`,
          [parseInt(id), ...departments]
        );
      } else {
        // Remove from all departments
        await client.query(
          `UPDATE system_department 
           SET navs = array_remove(navs, $1)
           WHERE $1 = ANY(navs)`,
          [parseInt(id)]
        );
      }

      // Update products - add nav id to their navs array
      for (const prodId of products) {
        await client.query(
          `UPDATE system_product 
           SET navs = CASE 
             WHEN $1 = ANY(navs) THEN navs
             ELSE array_append(navs, $1)
           END
           WHERE id = $2`,
          [parseInt(id), prodId]
        );
      }

      // Remove nav id from products not in the list
      if (products.length > 0) {
        await client.query(
          `UPDATE system_product 
           SET navs = array_remove(navs, $1)
           WHERE id NOT IN (${products.map((_, i) => `$${i + 2}`).join(',')})
           AND $1 = ANY(navs)`,
          [parseInt(id), ...products]
        );
      } else {
        // Remove from all products
        await client.query(
          `UPDATE system_product 
           SET navs = array_remove(navs, $1)
           WHERE $1 = ANY(navs)`,
          [parseInt(id)]
        );
      }

      await client.query('COMMIT');

      res.json({
        success: true,
        message: 'Permissions updated successfully'
      });
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  } catch (error) {
    next(error);
  }
});

/**
 * GET /admin/system-nav/:id/permissions
 * Get nav permissions (which departments and products have access)
 */
router.get('/system-nav/:id/permissions', authenticateToken, requireAdmin, async (req, res, next) => {
  try {
    const { id } = req.params;

    const [deptResult, prodResult] = await Promise.all([
      pool.query(
        `SELECT id FROM system_department WHERE $1 = ANY(navs)`,
        [parseInt(id)]
      ),
      pool.query(
        `SELECT id FROM system_product WHERE $1 = ANY(navs)`,
        [parseInt(id)]
      )
    ]);

    res.json({
      success: true,
      data: {
        departments: deptResult.rows.map(r => r.id),
        products: prodResult.rows.map(r => r.id)
      }
    });
  } catch (error) {
    next(error);
  }
});

/**
 * PUT /admin/system-department/:id/permissions
 * Update department permissions for nav items
 */
router.put('/system-department/:id/permissions', authenticateToken, requireAdmin, async (req, res, next) => {
  try {
    const { id } = req.params;
    const { navs = [] } = req.body;

    await pool.query(
      `UPDATE system_department 
       SET navs = $1
       WHERE id = $2`,
      [navs, parseInt(id)]
    );

    res.json({
      success: true,
      message: 'Permissions updated successfully'
    });
  } catch (error) {
    next(error);
  }
});

/**
 * GET /admin/system-department/:id/permissions
 * Get department permissions (which navs this department has access to)
 */
router.get('/system-department/:id/permissions', authenticateToken, requireAdmin, async (req, res, next) => {
  try {
    const { id } = req.params;

    const result = await pool.query(
      `SELECT navs FROM system_department WHERE id = $1`,
      [parseInt(id)]
    );

    res.json({
      success: true,
      data: {
        navs: result.rows[0]?.navs || []
      }
    });
  } catch (error) {
    next(error);
  }
});

/**
 * GET /admin/system-department
 * Get all departments with optional filters
 */
router.get('/system-department', authenticateToken, requireAdmin, async (req, res, next) => {
  try {
    const { status, search } = req.query;
    
    let query = `
      SELECT 
        sd.id, sd.created_at, sd.non, sd.name, sd.sort, sd.status, sd.navs, sd.log,
        (SELECT COUNT(*) FROM system_nav WHERE sd.id = ANY(
          (SELECT ARRAY_AGG(id) FROM system_nav WHERE id = ANY(sd.navs))
        )) as nav_count
      FROM system_department sd
      WHERE sd.non = 0
    `;
    
    const params = [];
    let paramIndex = 1;
    
    if (status !== undefined) {
      query += ` AND sd.status = $${paramIndex++}`;
      params.push(parseInt(status));
    }
    
    if (search) {
      query += ` AND sd.name ILIKE $${paramIndex++}`;
      params.push(`%${search}%`);
    }
    
    query += ' ORDER BY sd.sort ASC';
    
    const result = await pool.query(query, params);
    
    res.json({
      success: true,
      data: result.rows
    });
  } catch (error) {
    next(error);
  }
});

/**
 * GET /admin/system-department-stats
 * Get department statistics
 */
router.get('/system-department-stats', authenticateToken, requireAdmin, async (req, res, next) => {
  try {
    const result = await pool.query(`
      SELECT 
        COUNT(*) as total_records,
        COUNT(*) FILTER (WHERE status = 1) as active_records
      FROM system_department
      WHERE non = 0
    `);
    
    res.json({
      success: true,
      data: result.rows[0]
    });
  } catch (error) {
    next(error);
  }
});

/**
 * POST /admin/system-department
 * Create new department
 */
router.post('/system-department', authenticateToken, requireAdmin, async (req, res, next) => {
  try {
    const { name, status = 1, top_id = 0 } = req.body;
    const userId = req.user.id;
    
    if (!name) {
      return res.status(400).json({
        success: false,
        message: 'Department name is required'
      });
    }
    
    // Get max sort value for this top_id group
    const sortResult = await pool.query(
      'SELECT COALESCE(MAX(sort), 0) + 1 as next_sort FROM system_department WHERE non = 0 AND top_id = $1',
      [top_id]
    );
    const nextSort = sortResult.rows[0].next_sort;
    
    const result = await pool.query(
      `INSERT INTO system_department (top_id, name, sort, status, log, navs) 
       VALUES ($1, $2, $3, $4, jsonb_build_object('record_user_id', $5, 'record_date', EXTRACT(EPOCH FROM NOW())), ARRAY[]::integer[])
       RETURNING *`,
      [top_id, name, nextSort, status, userId]
    );
    
    res.json({
      success: true,
      message: 'Department created successfully',
      data: result.rows[0]
    });
  } catch (error) {
    next(error);
  }
});

/**
 * PUT /admin/system-department/:id
 * Update department
 */
router.put('/system-department/:id', authenticateToken, requireAdmin, async (req, res, next) => {
  try {
    const { id } = req.params;
    const { name, status, top_id } = req.body;
    const userId = req.user.id;
    
    const updates = [];
    const params = [];
    let paramIndex = 1;
    
    if (name !== undefined) {
      updates.push(`name = $${paramIndex++}`);
      params.push(name);
    }
    
    if (status !== undefined) {
      updates.push(`status = $${paramIndex++}`);
      params.push(status);
    }
    
    if (top_id !== undefined) {
      updates.push(`top_id = $${paramIndex++}`);
      params.push(top_id);
    }
    
    if (updates.length === 0) {
      return res.status(400).json({
        success: false,
        message: 'No fields to update'
      });
    }
    
    // Update log
    updates.push(`log = log || jsonb_build_object('update_user_id', $${paramIndex++}, 'update_date', EXTRACT(EPOCH FROM NOW()))`);
    params.push(userId);
    
    params.push(parseInt(id));
    
    const result = await pool.query(
      `UPDATE system_department SET ${updates.join(', ')} WHERE id = $${paramIndex} AND non = 0 RETURNING *`,
      params
    );
    
    if (result.rows.length === 0) {
      return res.status(404).json({
        success: false,
        message: 'Department not found'
      });
    }
    
    res.json({
      success: true,
      message: 'Department updated successfully',
      data: result.rows[0]
    });
  } catch (error) {
    next(error);
  }
});

/**
 * DELETE /admin/system-department/:id
 * Soft delete department
 */
router.delete('/system-department/:id', authenticateToken, requireAdmin, async (req, res, next) => {
  try {
    const { id } = req.params;
    const userId = req.user.id;
    
    const result = await pool.query(
      `UPDATE system_department 
       SET non = 1, 
           log = log || jsonb_build_object('delete_user_id', $1, 'delete_date', EXTRACT(EPOCH FROM NOW()))
       WHERE id = $2 AND non = 0
       RETURNING *`,
      [userId, parseInt(id)]
    );
    
    if (result.rows.length === 0) {
      return res.status(404).json({
        success: false,
        message: 'Department not found'
      });
    }
    
    res.json({
      success: true,
      message: 'Department deleted successfully'
    });
  } catch (error) {
    next(error);
  }
});

/**
 * PUT /admin/system-department/reorder
 * Update sort order for departments
 */
router.put('/system-department/reorder', authenticateToken, requireAdmin, async (req, res, next) => {
  const client = await pool.connect();
  
  try {
    const { items } = req.body;
    const userId = req.user.id;
    
    if (!Array.isArray(items) || items.length === 0) {
      return res.status(400).json({
        success: false,
        message: 'Items array is required'
      });
    }
    
    await client.query('BEGIN');
    
    for (const item of items) {
      await client.query(
        `UPDATE system_department 
         SET sort = $1,
             log = log || jsonb_build_object('update_user_id', $2, 'update_date', EXTRACT(EPOCH FROM NOW()))
         WHERE id = $3 AND non = 0`,
        [item.sort, userId, item.id]
      );
    }
    
    await client.query('COMMIT');
    
    res.json({
      success: true,
      message: 'Sort order updated successfully'
    });
  } catch (error) {
    await client.query('ROLLBACK');
    next(error);
  } finally {
    client.release();
  }
});

/**
 * ============================================
 * LIBRARY NOTIFICATION ENDPOINTS
 * ============================================
 */

/**
 * GET /admin/library-notification
 * Get all notifications with filters
 */
router.get('/library-notification', authenticateToken, requireAdmin, async (req, res, next) => {
  try {
    const { search, category, user_type } = req.query;
    const startTime = Date.now();
    
    let whereConditions = ['non = 0'];
    let queryParams = [];
    let paramCounter = 1;

    if (search) {
      whereConditions.push(`(name ILIKE $${paramCounter} OR "desc" ILIKE $${paramCounter})`);
      queryParams.push(`%${search}%`);
      paramCounter++;
    }

    if (category) {
      whereConditions.push(`category = $${paramCounter}`);
      queryParams.push(category);
      paramCounter++;
    }

    if (user_type) {
      whereConditions.push(`"user" = $${paramCounter}`);
      queryParams.push(user_type);
      paramCounter++;
    }

    const whereClause = whereConditions.length > 0 ? `WHERE ${whereConditions.join(' AND ')}` : '';

    const result = await pool.query(`
      SELECT 
        id,
        created_at,
        non,
        "user",
        category,
        name,
        "desc",
        CASE 
          WHEN jsonb_typeof(department) = 'array' THEN department::jsonb
          ELSE '[]'::jsonb
        END as department,
        CASE 
          WHEN jsonb_typeof(language) = 'array' THEN language::jsonb
          ELSE '[]'::jsonb
        END as language,
        CASE 
          WHEN jsonb_typeof(sms) = 'object' THEN sms::jsonb
          ELSE '{}'::jsonb
        END as sms,
        CASE 
          WHEN jsonb_typeof(mail) = 'object' THEN mail::jsonb
          ELSE '{}'::jsonb
        END as mail,
        CASE 
          WHEN jsonb_typeof(push) = 'object' THEN push::jsonb
          ELSE '{}'::jsonb
        END as push,
        CASE 
          WHEN jsonb_typeof(system) = 'object' THEN system::jsonb
          ELSE '{}'::jsonb
        END as system,
        log
      FROM library_notification
      ${whereClause}
      ORDER BY id DESC
    `, queryParams);

    const queryTime = Date.now() - startTime;

    res.json({
      success: true,
      data: result.rows,
      queryTime
    });
  } catch (error) {
    next(error);
  }
});

/**
 * GET /admin/library-notification-stats
 * Get notification statistics
 */
router.get('/library-notification-stats', authenticateToken, requireAdmin, async (req, res, next) => {
  try {
    const result = await pool.query(`
      SELECT 
        COUNT(*) FILTER (WHERE non = 0) as total_records,
        COUNT(*) FILTER (WHERE non = 0 AND (sms->>'status')::int = 1) as sms_active,
        COUNT(*) FILTER (WHERE non = 0 AND (mail->>'status')::int = 1) as mail_active,
        COUNT(*) FILTER (WHERE non = 0 AND (push->>'status')::int = 1) as push_active
      FROM library_notification
    `);
    
    res.json({
      success: true,
      data: result.rows[0]
    });
  } catch (error) {
    next(error);
  }
});

/**
 * GET /admin/library-notification-categories
 * Get unique categories
 */
router.get('/library-notification-categories', authenticateToken, requireAdmin, async (req, res, next) => {
  try {
    const result = await pool.query(`
      SELECT DISTINCT category
      FROM library_notification
      WHERE non = 0 AND category IS NOT NULL AND category != ''
      ORDER BY category
    `);
    
    res.json({
      success: true,
      data: result.rows.map(r => ({ name: r.category }))
    });
  } catch (error) {
    next(error);
  }
});

/**
 * GET /admin/system-variables
 * Get all system variables
 */
router.get('/system-variables', authenticateToken, requireAdmin, async (req, res, next) => {
  try {
    const result = await pool.query(`
      SELECT id, name, code, category
      FROM system_variable
      WHERE no = 0
      ORDER BY category, name
    `);
    
    res.json({
      success: true,
      data: result.rows.map(row => {
        // Clean up the code - remove extra brackets if they exist
        let cleanCode = row.code;
        // Remove [[ and ]] if present
        cleanCode = cleanCode.replace(/^\[\[/g, '').replace(/\]\]$/g, '');
        // Also remove any extra brackets
        cleanCode = cleanCode.replace(/\[/g, '').replace(/\]/g, '');
        
        return {
          id: row.id,
          name: row.name,
          code: cleanCode,
          group: row.category,
          desc: null
        };
      })
    });
  } catch (error) {
    next(error);
  }
});

/**
 * POST /admin/library-notification
 * Create a new notification
 */
router.post('/library-notification', authenticateToken, requireAdmin, async (req, res, next) => {
  try {
    const {
      user,
      category,
      name,
      desc,
      department,
      language,
      sms,
      mail,
      push,
      system
    } = req.body;

    const result = await pool.query(`
      INSERT INTO library_notification (
        created_at,
        non,
        "user",
        category,
        name,
        "desc",
        department,
        language,
        sms,
        mail,
        push,
        system,
        log
      ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)
      RETURNING *
    `, [
      Date.now(),
      0,
      user || 'Member',
      category || '',
      name || '',
      desc || '',
      JSON.stringify(department || []),
      JSON.stringify(language || []),
      JSON.stringify(sms || { status: 0, text: '', language: [], variables: [] }),
      JSON.stringify(mail || { status: 0, html: [], content: [], variable: [] }),
      JSON.stringify(push || { status: 0, title: '', text: '', variable: [] }),
      JSON.stringify(system || { status: 0, text: [], variable: [] }),
      JSON.stringify({
        record_time: Date.now(),
        record_user_id: req.user.id,
        update_time: null,
        update_user_id: 0,
        delete_time: null,
        delete_user_id: 0
      })
    ]);

    res.json({
      success: true,
      data: result.rows[0],
      message: 'Bildirim oluşturuldu'
    });
  } catch (error) {
    next(error);
  }
});

/**
 * PUT /admin/library-notification/:id
 * Update a notification
 */
router.put('/library-notification/:id', authenticateToken, requireAdmin, async (req, res, next) => {
  try {
    const { id } = req.params;
    const {
      user,
      category,
      name,
      desc,
      department,
      language,
      sms,
      mail,
      push,
      system
    } = req.body;

    // Get current log
    const currentResult = await pool.query(
      'SELECT log FROM library_notification WHERE id = $1',
      [id]
    );

    if (currentResult.rows.length === 0) {
      return res.status(404).json({
        success: false,
        message: 'Bildirim bulunamadı'
      });
    }

    const currentLog = currentResult.rows[0].log || {};
    const updatedLog = {
      ...currentLog,
      update_time: Date.now(),
      update_user_id: req.user.id
    };

    const updates = [];
    const values = [];
    let paramCounter = 1;

    if (user !== undefined) {
      updates.push(`"user" = $${paramCounter}`);
      values.push(user);
      paramCounter++;
    }
    if (category !== undefined) {
      updates.push(`category = $${paramCounter}`);
      values.push(category);
      paramCounter++;
    }
    if (name !== undefined) {
      updates.push(`name = $${paramCounter}`);
      values.push(name);
      paramCounter++;
    }
    if (desc !== undefined) {
      updates.push(`"desc" = $${paramCounter}`);
      values.push(desc);
      paramCounter++;
    }
    if (department !== undefined) {
      updates.push(`department = $${paramCounter}`);
      values.push(JSON.stringify(department));
      paramCounter++;
    }
    if (language !== undefined) {
      updates.push(`language = $${paramCounter}`);
      values.push(JSON.stringify(language));
      paramCounter++;
    }
    if (sms !== undefined) {
      updates.push(`sms = $${paramCounter}`);
      values.push(JSON.stringify(sms));
      paramCounter++;
    }
    if (mail !== undefined) {
      updates.push(`mail = $${paramCounter}`);
      values.push(JSON.stringify(mail));
      paramCounter++;
    }
    if (push !== undefined) {
      updates.push(`push = $${paramCounter}`);
      values.push(JSON.stringify(push));
      paramCounter++;
    }
    if (system !== undefined) {
      updates.push(`system = $${paramCounter}`);
      values.push(JSON.stringify(system));
      paramCounter++;
    }

    updates.push(`log = $${paramCounter}`);
    values.push(JSON.stringify(updatedLog));
    paramCounter++;

    values.push(id);

    const result = await pool.query(`
      UPDATE library_notification
      SET ${updates.join(', ')}
      WHERE id = $${paramCounter}
      RETURNING *
    `, values);

    res.json({
      success: true,
      data: result.rows[0],
      message: 'Bildirim güncellendi'
    });
  } catch (error) {
    next(error);
  }
});

/**
 * DELETE /admin/library-notification/:id
 * Soft delete a notification
 */
router.delete('/library-notification/:id', authenticateToken, requireAdmin, async (req, res, next) => {
  try {
    const { id } = req.params;

    // Get current log
    const currentResult = await pool.query(
      'SELECT log FROM library_notification WHERE id = $1',
      [id]
    );

    if (currentResult.rows.length === 0) {
      return res.status(404).json({
        success: false,
        message: 'Bildirim bulunamadı'
      });
    }

    const currentLog = currentResult.rows[0].log || {};
    const updatedLog = {
      ...currentLog,
      delete_time: Date.now(),
      delete_user_id: req.user.id
    };

    await pool.query(
      'UPDATE library_notification SET non = 1, log = $1 WHERE id = $2',
      [JSON.stringify(updatedLog), id]
    );

    res.json({
      success: true,
      message: 'Bildirim silindi'
    });
  } catch (error) {
    next(error);
  }
});

/**
 * GET /admin/system-variables
 * Get all system variables with optional filters
 */
router.get('/system-variables', authenticateToken, requireAdmin, async (req, res, next) => {
  try {
    const { category, status, search } = req.query;
    
    let query = 'SELECT * FROM system_variables WHERE 1=1';
    const params = [];
    let paramIndex = 1;
    
    if (category) {
      query += ` AND category = $${paramIndex++}`;
      params.push(category);
    }
    
    if (status !== undefined) {
      query += ` AND status = $${paramIndex++}`;
      params.push(parseInt(status));
    }
    
    if (search) {
      query += ` AND (name ILIKE $${paramIndex++} OR key ILIKE $${paramIndex++} OR description ILIKE $${paramIndex++})`;
      const searchPattern = `%${search}%`;
      params.push(searchPattern, searchPattern, searchPattern);
    }
    
    query += ' ORDER BY category ASC, sort ASC, id ASC';
    
    const result = await pool.query(query, params);
    
    res.json({
      success: true,
      data: result.rows
    });
  } catch (error) {
    next(error);
  }
});

/**
 * GET /admin/system-variables-categories
 * Get unique categories
 */
router.get('/system-variables-categories', authenticateToken, requireAdmin, async (req, res, next) => {
  try {
    const result = await pool.query(
      'SELECT DISTINCT category FROM system_variables WHERE category IS NOT NULL ORDER BY category ASC'
    );
    
    res.json({
      success: true,
      data: result.rows.map(row => row.category)
    });
  } catch (error) {
    next(error);
  }
});

/**
 * GET /admin/system-variables-stats
 * Get statistics
 */
router.get('/system-variables-stats', authenticateToken, requireAdmin, async (req, res, next) => {
  try {
    const result = await pool.query(`
      SELECT 
        COUNT(*) as total_records,
        COUNT(*) FILTER (WHERE status = 1) as active_records
      FROM system_variables
    `);
    
    res.json({
      success: true,
      data: result.rows[0]
    });
  } catch (error) {
    next(error);
  }
});

/**
 * POST /admin/system-variables
 * Create new system variable
 */
router.post('/system-variables', authenticateToken, requireAdmin, async (req, res, next) => {
  try {
    const { name, key, description, type, value, category, status, sort } = req.body;
    
    if (!name || !key) {
      return res.status(400).json({
        success: false,
        message: 'Name and key are required'
      });
    }
    
    const result = await pool.query(
      `INSERT INTO system_variables (name, key, description, type, value, category, status, sort, created_at) 
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) 
       RETURNING *`,
      [name, key, description || null, type || 'text', value || '', category || null, status ?? 1, sort || 0, Date.now()]
    );
    
    res.json({
      success: true,
      data: result.rows[0],
      message: 'Değişken oluşturuldu'
    });
  } catch (error) {
    if (error.code === '23505') { // unique_violation
      return res.status(400).json({
        success: false,
        message: 'Bu anahtar zaten kullanılıyor'
      });
    }
    next(error);
  }
});

/**
 * PUT /admin/system-variables/:id
 * Update system variable
 */
router.put('/system-variables/:id', authenticateToken, requireAdmin, async (req, res, next) => {
  try {
    const { id } = req.params;
    const { name, key, description, type, value, category, status, sort } = req.body;
    
    if (!name || !key) {
      return res.status(400).json({
        success: false,
        message: 'Name and key are required'
      });
    }
    
    const result = await pool.query(
      `UPDATE system_variables 
       SET name = $1, key = $2, description = $3, type = $4, value = $5, 
           category = $6, status = $7, sort = $8
       WHERE id = $9 
       RETURNING *`,
      [name, key, description || null, type || 'text', value || '', category || null, status ?? 1, sort || 0, id]
    );
    
    if (result.rows.length === 0) {
      return res.status(404).json({
        success: false,
        message: 'Değişken bulunamadı'
      });
    }
    
    res.json({
      success: true,
      data: result.rows[0],
      message: 'Değişken güncellendi'
    });
  } catch (error) {
    if (error.code === '23505') { // unique_violation
      return res.status(400).json({
        success: false,
        message: 'Bu anahtar zaten kullanılıyor'
      });
    }
    next(error);
  }
});

/**
 * DELETE /admin/system-variables/:id
 * Delete system variable
 */
router.delete('/system-variables/:id', authenticateToken, requireAdmin, async (req, res, next) => {
  try {
    const { id } = req.params;
    
    const result = await pool.query('DELETE FROM system_variables WHERE id = $1 RETURNING *', [id]);
    
    if (result.rows.length === 0) {
      return res.status(404).json({
        success: false,
        message: 'Değişken bulunamadı'
      });
    }
    
    res.json({
      success: true,
      message: 'Değişken silindi'
    });
  } catch (error) {
    next(error);
  }
});

module.exports = router;
