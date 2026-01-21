const pool = require('./db');

async function fixSequences() {
  try {
    console.log('🔧 Fixing PostgreSQL sequences...');
    
    const sequences = [
      { table: 'system_nav', sequence: 'system_nav_id_seq' },
      { table: 'system_department', sequence: 'system_department_id_seq' },
      { table: 'system_product', sequence: 'system_product_id_seq' },
      { table: 'users', sequence: 'users_id_seq' }
    ];
    
    for (const { table, sequence } of sequences) {
      try {
        const result = await pool.query(
          `SELECT setval('${sequence}', COALESCE((SELECT MAX(id) FROM ${table}), 1))`
        );
        console.log(`✅ ${table}: sequence set to ${result.rows[0].setval}`);
      } catch (error) {
        console.log(`⚠️  ${table}: ${error.message}`);
      }
    }
    
    console.log('\n📊 Current sequence values:');
    const check = await pool.query(`
      SELECT 'system_nav' as table_name, last_value FROM system_nav_id_seq
      UNION ALL
      SELECT 'system_department', last_value FROM system_department_id_seq
      UNION ALL
      SELECT 'system_product', last_value FROM system_product_id_seq
    `);
    
    console.table(check.rows);
    console.log('✅ All sequences fixed!');
    process.exit(0);
  } catch (error) {
    console.error('❌ Error fixing sequences:', error);
    process.exit(1);
  }
}

fixSequences();
