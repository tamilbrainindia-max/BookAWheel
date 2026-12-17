import bcrypt from 'bcryptjs';
import { pool } from '../config/db';

async function seed() {
  console.log('[Seed] Seeding BookAWheel initial data...');

  const categories = [
    {
      slug: 'auto',
      name: 'Auto Rickshaw',
      booking_mode: 'POINT_TO_POINT',
      base_fare: 40,
      per_km_rate: 14,
      per_min_rate: 1.5,
      per_hour_rate: 0,
      min_hours: 1,
      mobilization_fee: 0,
      commission_pct: 10,
      search_radius_km: 8,
      icon: 'auto',
      description: 'Quick city rides for 1-3 passengers',
    },
    {
      slug: 'car',
      name: 'Car / Cab',
      booking_mode: 'POINT_TO_POINT',
      base_fare: 80,
      per_km_rate: 18,
      per_min_rate: 2,
      per_hour_rate: 0,
      min_hours: 1,
      mobilization_fee: 0,
      commission_pct: 12,
      search_radius_km: 12,
      icon: 'car',
      description: 'Comfortable AC hatchbacks and sedans',
    },
    {
      slug: 'van',
      name: 'Van / Tempo Traveller',
      booking_mode: 'PACKAGE',
      base_fare: 450,
      per_km_rate: 24,
      per_min_rate: 2,
      per_hour_rate: 300,
      min_hours: 2,
      mobilization_fee: 100,
      commission_pct: 12,
      search_radius_km: 20,
      icon: 'van',
      description: 'Group travel, family trips & goods transport',
    },
    {
      slug: 'jcb',
      name: 'JCB / Backhoe Loader',
      booking_mode: 'HOURLY_SITE',
      base_fare: 0,
      per_km_rate: 0,
      per_min_rate: 0,
      per_hour_rate: 1100,
      min_hours: 1,
      mobilization_fee: 300,
      commission_pct: 10,
      search_radius_km: 30,
      icon: 'jcb',
      description: 'Excavation, site clearing & earthmoving with operator',
    },
    {
      slug: 'tractor',
      name: 'Tractor / Tipper',
      booking_mode: 'HOURLY_SITE',
      base_fare: 0,
      per_km_rate: 0,
      per_min_rate: 0,
      per_hour_rate: 700,
      min_hours: 1,
      mobilization_fee: 200,
      commission_pct: 10,
      search_radius_km: 25,
      icon: 'tractor',
      description: 'Farm work, sand/gravel shifting & hauling',
    },
  ];

  const categoryIds: Record<string, string> = {};
  for (const c of categories) {
    const res = await pool.query(
      `INSERT INTO vehicle_categories
       (slug, name, booking_mode, base_fare, per_km_rate, per_min_rate, per_hour_rate, min_hours, mobilization_fee, commission_pct, search_radius_km, icon, description)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)
       ON CONFLICT (slug) DO UPDATE SET name = EXCLUDED.name
       RETURNING id`,
      [
        c.slug, c.name, c.booking_mode, c.base_fare, c.per_km_rate, c.per_min_rate,
        c.per_hour_rate, c.min_hours, c.mobilization_fee, c.commission_pct,
        c.search_radius_km, c.icon, c.description,
      ]
    );
    categoryIds[c.slug] = res.rows[0].id;
  }

  const hash = await bcrypt.hash('1234', 10);

  // Admin user
  await pool.query(
    `INSERT INTO users (phone, name, email, password_hash, role)
     VALUES ('9999999999', 'BookAWheel Admin', 'admin@bookawheel.in', $1, 'ADMIN')
     ON CONFLICT (phone) DO NOTHING`,
    [hash]
  );

  // Sample Customer
  await pool.query(
    `INSERT INTO users (phone, name, email, password_hash, role)
     VALUES ('9000000001', 'Karthik Customer', 'karthik@example.com', $1, 'CUSTOMER')
     ON CONFLICT (phone) DO NOTHING`,
    [hash]
  );

  // Sample Approved Auto Driver
  const autoDriver = await pool.query(
    `INSERT INTO users (phone, name, email, password_hash, role)
     VALUES ('9000000002', 'Murugan Auto', 'murugan@example.com', $1, 'DRIVER')
     ON CONFLICT (phone) DO UPDATE SET name = EXCLUDED.name
     RETURNING id`,
    [hash]
  );
  const autoDriverId = autoDriver.rows[0].id;
  await pool.query(
    `INSERT INTO driver_profiles (user_id, license_no, kyc_status, is_online, current_location, last_seen_at)
     VALUES ($1, 'TN01-2024-AUTO01', 'APPROVED', TRUE, ST_SetSRID(ST_MakePoint(80.2707, 13.0827), 4326)::geography, NOW())
     ON CONFLICT (user_id) DO NOTHING`,
    [autoDriverId]
  );
  await pool.query(
    `INSERT INTO vehicles (driver_id, category_id, reg_number, model, capacity, is_verified, is_active)
     VALUES ($1, $2, 'TN-01-AB-1234', 'Bajaj RE Compact', '3 Seater', TRUE, TRUE)
     ON CONFLICT (reg_number) DO NOTHING`,
    [autoDriverId, categoryIds['auto']]
  );

  // Sample Approved JCB Operator
  const jcbDriver = await pool.query(
    `INSERT INTO users (phone, name, email, password_hash, role)
     VALUES ('9000000003', 'Selvam JCB', 'selvam@example.com', $1, 'DRIVER')
     ON CONFLICT (phone) DO UPDATE SET name = EXCLUDED.name
     RETURNING id`,
    [hash]
  );
  const jcbDriverId = jcbDriver.rows[0].id;
  await pool.query(
    `INSERT INTO driver_profiles (user_id, license_no, kyc_status, is_online, current_location, last_seen_at)
     VALUES ($1, 'TN09-2023-JCB88', 'APPROVED', TRUE, ST_SetSRID(ST_MakePoint(80.2500, 13.0600), 4326)::geography, NOW())
     ON CONFLICT (user_id) DO NOTHING`,
    [jcbDriverId]
  );
  await pool.query(
    `INSERT INTO vehicles (driver_id, category_id, reg_number, model, capacity, is_verified, is_active)
     VALUES ($1, $2, 'TN-09-JC-7788', 'JCB 3DX Super', 'Backhoe Loader', TRUE, TRUE)
     ON CONFLICT (reg_number) DO NOTHING`,
    [jcbDriverId, categoryIds['jcb']]
  );

  console.log('[Seed] Done! Demo credentials (PIN/Password = 1234):');
  console.log('  Admin:    9999999999 / 1234');
  console.log('  Customer: 9000000001 / 1234');
  console.log('  Driver 1: 9000000002 / 1234 (Auto)');
  console.log('  Driver 2: 9000000003 / 1234 (JCB)');

  await pool.end();
}

seed().catch((err) => {
  console.error('[Seed] Failed:', err);
  process.exit(1);
});
