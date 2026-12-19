CREATE EXTENSION IF NOT EXISTS postgis;
CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- Users (Customers, Drivers, Admins)
CREATE TABLE IF NOT EXISTS users (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  phone VARCHAR(20) UNIQUE NOT NULL,
  name VARCHAR(120) NOT NULL,
  email VARCHAR(160),
  password_hash TEXT NOT NULL,
  role VARCHAR(20) NOT NULL CHECK (role IN ('CUSTOMER', 'DRIVER', 'ADMIN')),
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  fcm_token TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Vehicle Categories (Passenger: Auto, Mini, Sedan, SUV, Van | Non-Passenger: Load Auto, Tempo, Lorry, Tractor, JCB)
CREATE TABLE IF NOT EXISTS vehicle_categories (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  slug VARCHAR(60) UNIQUE NOT NULL,
  name VARCHAR(100) NOT NULL,
  vehicle_group VARCHAR(20) NOT NULL DEFAULT 'PASSENGER' CHECK (vehicle_group IN ('PASSENGER', 'NON_PASSENGER')),
  capacity_label VARCHAR(60) NOT NULL DEFAULT '',
  sort_order INTEGER NOT NULL DEFAULT 10,
  booking_mode VARCHAR(30) NOT NULL CHECK (booking_mode IN ('POINT_TO_POINT', 'PACKAGE', 'HOURLY_SITE')),
  base_fare NUMERIC(10, 2) NOT NULL DEFAULT 0,
  per_km_rate NUMERIC(10, 2) NOT NULL DEFAULT 0,
  per_min_rate NUMERIC(10, 2) NOT NULL DEFAULT 0,
  per_hour_rate NUMERIC(10, 2) NOT NULL DEFAULT 0,
  min_hours NUMERIC(5, 2) NOT NULL DEFAULT 1,
  mobilization_fee NUMERIC(10, 2) NOT NULL DEFAULT 0,
  commission_pct NUMERIC(5, 2) NOT NULL DEFAULT 10,
  search_radius_km NUMERIC(6, 2) NOT NULL DEFAULT 10,
  icon VARCHAR(40) NOT NULL DEFAULT 'car',
  description TEXT NOT NULL DEFAULT '',
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Driver Profiles
CREATE TABLE IF NOT EXISTS driver_profiles (
  user_id UUID PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  license_no VARCHAR(80),
  license_doc_url TEXT,
  selfie_url TEXT,
  is_acting_driver BOOLEAN NOT NULL DEFAULT FALSE,
  transmission_skills VARCHAR(40),
  kyc_status VARCHAR(20) NOT NULL DEFAULT 'PENDING' CHECK (kyc_status IN ('PENDING', 'APPROVED', 'REJECTED')),
  kyc_rejection_reason TEXT,
  is_online BOOLEAN NOT NULL DEFAULT FALSE,
  current_location GEOGRAPHY(POINT, 4326),
  heading NUMERIC(6, 2) DEFAULT 0,
  last_seen_at TIMESTAMPTZ,
  rating_avg NUMERIC(3, 2) NOT NULL DEFAULT 5.00,
  total_trips INTEGER NOT NULL DEFAULT 0,
  wallet_balance NUMERIC(12, 2) NOT NULL DEFAULT 0,
  billing_model VARCHAR(20) NOT NULL DEFAULT 'COMMISSION' CHECK (billing_model IN ('COMMISSION', 'SUBSCRIPTION')),
  commission_due NUMERIC(12, 2) NOT NULL DEFAULT 0,
  credit_limit NUMERIC(12, 2) NOT NULL DEFAULT 500,
  subscription_expires_at TIMESTAMPTZ,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_driver_profiles_location ON driver_profiles USING GIST (current_location);

-- Vehicles owned/operated by drivers
CREATE TABLE IF NOT EXISTS vehicles (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  driver_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  category_id UUID NOT NULL REFERENCES vehicle_categories(id),
  reg_number VARCHAR(40) UNIQUE NOT NULL,
  model VARCHAR(120) NOT NULL,
  capacity VARCHAR(60),
  rc_doc_url TEXT,
  insurance_doc_url TEXT,
  is_verified BOOLEAN NOT NULL DEFAULT FALSE,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_vehicles_driver ON vehicles(driver_id);
CREATE INDEX IF NOT EXISTS idx_vehicles_category ON vehicles(category_id);

-- Bookings (supports both POINT_TO_POINT rides & HOURLY_SITE JCB/machinery jobs)
CREATE TABLE IF NOT EXISTS bookings (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  customer_id UUID NOT NULL REFERENCES users(id),
  driver_id UUID REFERENCES users(id),
  vehicle_id UUID REFERENCES vehicles(id),
  category_id UUID NOT NULL REFERENCES vehicle_categories(id),
  booking_mode VARCHAR(30) NOT NULL CHECK (booking_mode IN ('POINT_TO_POINT', 'PACKAGE', 'HOURLY_SITE')),
  status VARCHAR(30) NOT NULL DEFAULT 'SEARCHING' CHECK (
    status IN (
      'SCHEDULED',
      'SEARCHING',
      'DRIVER_ASSIGNED',
      'DRIVER_ARRIVED',
      'IN_PROGRESS',
      'PAUSED',
      'COMPLETED',
      'PAID',
      'CANCELLED_BY_CUSTOMER',
      'CANCELLED_BY_DRIVER',
      'EXPIRED'
    )
  ),
  is_scheduled BOOLEAN NOT NULL DEFAULT FALSE,
  scheduled_at TIMESTAMPTZ,
  reminder_sent_at TIMESTAMPTZ,
  pickup_location GEOGRAPHY(POINT, 4326) NOT NULL,
  pickup_address TEXT NOT NULL,
  drop_location GEOGRAPHY(POINT, 4326),
  drop_address TEXT,
  estimated_hours NUMERIC(5, 2),
  work_notes TEXT,
  start_otp VARCHAR(6) NOT NULL,
  otp_attempts INTEGER NOT NULL DEFAULT 0,
  fare_multiplier NUMERIC(4, 2) NOT NULL DEFAULT 1.00,
  estimated_fare NUMERIC(10, 2) NOT NULL DEFAULT 0,
  final_fare NUMERIC(10, 2),
  commission_amount NUMERIC(10, 2),
  driver_earning NUMERIC(10, 2),
  distance_km NUMERIC(8, 2),
  work_minutes INTEGER,
  payment_method VARCHAR(20) NOT NULL DEFAULT 'CASH' CHECK (payment_method IN ('CASH', 'UPI', 'ONLINE')),
  payment_status VARCHAR(20) NOT NULL DEFAULT 'PENDING' CHECK (payment_status IN ('PENDING', 'PAID')),
  cancel_reason TEXT,
  declined_driver_ids UUID[] NOT NULL DEFAULT '{}',
  started_at TIMESTAMPTZ,
  completed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_bookings_customer ON bookings(customer_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_bookings_driver ON bookings(driver_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_bookings_status ON bookings(status);

-- Work Logs for JCB / Hourly Site Jobs (accurate billable duration excluding pauses)
CREATE TABLE IF NOT EXISTS booking_work_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  booking_id UUID NOT NULL REFERENCES bookings(id) ON DELETE CASCADE,
  event VARCHAR(20) NOT NULL CHECK (event IN ('STARTED', 'PAUSED', 'RESUMED', 'ENDED')),
  recorded_by UUID NOT NULL REFERENCES users(id),
  recorded_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_work_logs_booking ON booking_work_logs(booking_id, recorded_at ASC);

-- Trip GPS Breadcrumbs (Route History & Audit)
CREATE TABLE IF NOT EXISTS trip_locations (
  id BIGSERIAL PRIMARY KEY,
  booking_id UUID NOT NULL REFERENCES bookings(id) ON DELETE CASCADE,
  driver_id UUID NOT NULL REFERENCES users(id),
  location GEOGRAPHY(POINT, 4326) NOT NULL,
  speed NUMERIC(6, 2) DEFAULT 0,
  heading NUMERIC(6, 2) DEFAULT 0,
  recorded_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_trip_locations_booking ON trip_locations(booking_id, recorded_at ASC);

-- Financial Ledger
CREATE TABLE IF NOT EXISTS transactions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  booking_id UUID REFERENCES bookings(id),
  user_id UUID NOT NULL REFERENCES users(id),
  type VARCHAR(30) NOT NULL CHECK (type IN ('TRIP_EARNING', 'COMMISSION_DEBIT', 'COMMISSION_SETTLEMENT', 'SUBSCRIPTION_FEE', 'PAYOUT', 'REFUND')),
  amount NUMERIC(12, 2) NOT NULL,
  note TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Ratings
CREATE TABLE IF NOT EXISTS ratings (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  booking_id UUID UNIQUE NOT NULL REFERENCES bookings(id),
  customer_id UUID NOT NULL REFERENCES users(id),
  driver_id UUID NOT NULL REFERENCES users(id),
  score INTEGER NOT NULL CHECK (score BETWEEN 1 AND 5),
  comment TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Idempotent column migrations for existing databases
ALTER TABLE driver_profiles ADD COLUMN IF NOT EXISTS selfie_url TEXT;
ALTER TABLE driver_profiles ADD COLUMN IF NOT EXISTS is_acting_driver BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE driver_profiles ADD COLUMN IF NOT EXISTS transmission_skills VARCHAR(40);
ALTER TABLE bookings ADD COLUMN IF NOT EXISTS fare_multiplier NUMERIC(4, 2) NOT NULL DEFAULT 1.00;
ALTER TABLE bookings ADD COLUMN IF NOT EXISTS declined_driver_ids UUID[] NOT NULL DEFAULT '{}';
ALTER TABLE users ADD COLUMN IF NOT EXISTS token_version INT NOT NULL DEFAULT 1;
CREATE TABLE IF NOT EXISTS pending_s3_deletions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  s3_url TEXT NOT NULL,
  attempts INT NOT NULL DEFAULT 1,
  last_error TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
