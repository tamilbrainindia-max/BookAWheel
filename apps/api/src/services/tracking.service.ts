import { DriverLocationPayload } from '@bookawheel/shared';
import { pool } from '../config/db';
import { redis } from '../config/redis';
import { getIO } from '../sockets';

const DRIVER_HEARTBEAT_TTL_SEC = 45;
const DRIVER_META_PREFIX = 'driver:meta:';
const GEO_KEY_PREFIX = 'drivers:geo:';

// A driver counts as reachable if their phone reported within this window or their app is connected now
const DRIVER_STALE_AFTER_MIN = 15;
const MAX_DISPATCH_DRIVERS = 20;

// Same definition of "busy" as POST /bookings/:id/accept
const DRIVER_NOT_BUSY_SQL = `NOT EXISTS (
  SELECT 1 FROM bookings ab
  WHERE ab.driver_id = dp.user_id
    AND (
      ab.status IN ('DRIVER_ARRIVED', 'IN_PROGRESS', 'PAUSED')
      OR (ab.is_scheduled = FALSE AND ab.status = 'DRIVER_ASSIGNED')
    )
)`;

function hasLiveAppConnection(driverId: string): boolean {
  try {
    return getIO().sockets.adapter.rooms.has(`user:${driverId}`);
  } catch {
    return false;
  }
}

// In-memory breadcrumb buffer flushed to PostgreSQL periodically
interface Breadcrumb {
  bookingId: string;
  driverId: string;
  lat: number;
  lng: number;
  speed: number;
  heading: number;
  recordedAt: Date;
}

const breadcrumbBuffer: Breadcrumb[] = [];

export async function checkDriverOnlineEligibility(
  driverId: string,
  categoryId?: string
): Promise<{ ok: true } | { ok: false; status: number; error: string }> {
  const res = await pool.query(
    `SELECT u.is_active,
            dp.kyc_status, dp.billing_model, dp.commission_due::float,
            dp.credit_limit::float, dp.subscription_expires_at
     FROM users u
     JOIN driver_profiles dp ON dp.user_id = u.id
     WHERE u.id = $1 AND u.role = 'DRIVER'`,
    [driverId]
  );
  const p = res.rows[0];
  if (!p || !p.is_active) {
    return { ok: false, status: 403, error: 'Driver account is suspended or inactive.' };
  }
  if (p.kyc_status !== 'APPROVED') {
    return {
      ok: false,
      status: 403,
      error: `Your KYC status is ${p.kyc_status}. Admin approval is required before going online.`,
    };
  }
  if (p.billing_model === 'COMMISSION' && p.commission_due >= p.credit_limit) {
    return {
      ok: false,
      status: 402,
      error: `Commission due (₹${p.commission_due}) reached your ₹${p.credit_limit} limit. Pay Admin to go online.`,
    };
  }
  if (
    p.billing_model === 'SUBSCRIPTION' &&
    (!p.subscription_expires_at || new Date(p.subscription_expires_at).getTime() < Date.now())
  ) {
    return {
      ok: false,
      status: 402,
      error: 'Your Subscription Pass expired. Please renew with Admin to go online.',
    };
  }
  if (categoryId) {
    const vRes = await pool.query(
      `SELECT id FROM vehicles
       WHERE driver_id = $1 AND category_id = $2 AND is_active = TRUE AND is_verified = TRUE
       LIMIT 1`,
      [driverId, categoryId]
    );
    if (vRes.rows.length === 0) {
      return {
        ok: false,
        status: 403,
        error: 'You do not have an approved, active vehicle registered in this category.',
      };
    }
  }
  return { ok: true };
}

export async function isDriverAssignedToActiveBooking(
  driverId: string,
  bookingId: string
): Promise<boolean> {
  const res = await pool.query(
    `SELECT id FROM bookings
     WHERE id = $1 AND driver_id = $2
       AND status IN ('DRIVER_ASSIGNED', 'DRIVER_ARRIVED', 'IN_PROGRESS', 'PAUSED')
     LIMIT 1`,
    [bookingId, driverId]
  );
  return res.rows.length > 0;
}

export async function setDriverOnlineInRedis(
  driverId: string,
  categoryId: string,
  lat: number,
  lng: number,
  heading = 0,
  speed = 0
) {
  const geoKey = `${GEO_KEY_PREFIX}${categoryId}`;
  const pipeline = redis.pipeline();
  pipeline.geoadd(geoKey, lng, lat, driverId);
  pipeline.hset(`${DRIVER_META_PREFIX}${driverId}`, {
    driverId,
    categoryId,
    lat: String(lat),
    lng: String(lng),
    heading: String(heading),
    speed: String(speed),
    updatedAt: String(Date.now()),
  });
  pipeline.expire(`${DRIVER_META_PREFIX}${driverId}`, DRIVER_HEARTBEAT_TTL_SEC);
  await pipeline.exec();
}

export async function setDriverOfflineInRedis(driverId: string, categoryId?: string) {
  if (!categoryId) {
    categoryId = (await redis.hget(`${DRIVER_META_PREFIX}${driverId}`, 'categoryId')) ?? undefined;
  }
  const pipeline = redis.pipeline();
  if (categoryId) {
    pipeline.zrem(`${GEO_KEY_PREFIX}${categoryId}`, driverId);
  }
  pipeline.del(`${DRIVER_META_PREFIX}${driverId}`);
  await pipeline.exec();
}

export async function updateDriverLocation(payload: DriverLocationPayload) {
  const { driverId, categoryId, bookingId, lat, lng, heading, speed } = payload;

  // Basic coordinate sanity check
  if (lat < -90 || lat > 90 || lng < -180 || lng > 180) return;

  if (categoryId) {
    await setDriverOnlineInRedis(driverId, categoryId, lat, lng, heading, speed);
  }

  // Update PostGIS driver_profiles latest position
  await pool.query(
    `UPDATE driver_profiles
     SET current_location = ST_SetSRID(ST_MakePoint($2, $3), 4326)::geography,
         heading = $4,
         last_seen_at = NOW(),
         updated_at = NOW()
     WHERE user_id = $1`,
    [driverId, lng, lat, heading]
  );

  // Buffer route breadcrumb if driver is on an active booking
  if (bookingId) {
    breadcrumbBuffer.push({
      bookingId,
      driverId,
      lat,
      lng,
      speed,
      heading,
      recordedAt: new Date(payload.timestamp || Date.now()),
    });
  }
}

export async function findNearbyDrivers(
  categoryId: string,
  lat: number,
  lng: number,
  radiusKm: number
): Promise<Array<{ driverId: string; distanceKm: number; lat: number; lng: number }>> {
  const geoKey = `${GEO_KEY_PREFIX}${categoryId}`;
  const results: Array<{ driverId: string; distanceKm: number; lat: number; lng: number }> = [];

  try {
    const raw = (await redis.call(
      'GEOSEARCH',
      geoKey,
      'FROMLONLAT',
      lng,
      lat,
      'BYRADIUS',
      radiusKm,
      'km',
      'WITHDIST',
      'WITHCOORD',
      'ASC',
      'COUNT',
      '20'
    )) as Array<[string, string, [string, string]]>;

    for (const [driverId, distStr, [dLng, dLat]] of raw) {
      const alive = await redis.exists(`${DRIVER_META_PREFIX}${driverId}`);
      if (alive) {
        results.push({
          driverId,
          distanceKm: Number(distStr),
          lat: Number(dLat),
          lng: Number(dLng),
        });
      } else {
        await redis.zrem(geoKey, driverId);
      }
    }
  } catch {
    // Fallback to PostGIS if Redis GEO is empty or unavailable
  }

    let live: typeof results = [];
    if (results.length > 0) {
      // Defense-in-depth: filter out any driver who is busy, suspended, unapproved, or over billing limit
      const ids = results.map((r) => r.driverId);
      const eligible = await pool.query(
        `SELECT dp.user_id
         FROM driver_profiles dp
         JOIN users u ON u.id = dp.user_id
         JOIN vehicles v ON v.driver_id = dp.user_id AND v.category_id = $2 AND v.is_active = TRUE AND v.is_verified = TRUE
         WHERE dp.user_id = ANY($1::uuid[])
           AND u.is_active = TRUE
           AND dp.kyc_status = 'APPROVED'
           AND dp.is_online = TRUE
           AND ${DRIVER_NOT_BUSY_SQL}
           AND (
             (dp.billing_model = 'COMMISSION' AND dp.commission_due < dp.credit_limit)
             OR (dp.billing_model = 'SUBSCRIPTION' AND dp.subscription_expires_at > NOW())
           )`,
        [ids, categoryId]
      );
      const allowedSet = new Set(eligible.rows.map((r) => r.user_id as string));
      live = results.filter((r) => allowedSet.has(r.driverId));
    }

  // PostGIS adds online drivers missing from Redis (parked, or after a Redis restart)
  const dbRes = await pool.query(
    `SELECT dp.user_id AS driver_id,
            (dp.last_seen_at IS NOT NULL
              AND dp.last_seen_at > NOW() - make_interval(mins => $5)) AS recently_seen,
            ST_Y(dp.current_location::geometry) AS lat,
            ST_X(dp.current_location::geometry) AS lng,
            ROUND((ST_Distance(dp.current_location, ST_SetSRID(ST_MakePoint($2, $3), 4326)::geography) / 1000.0)::numeric, 2) AS distance_km
     FROM driver_profiles dp
     JOIN users u ON u.id = dp.user_id AND u.is_active = TRUE
     JOIN vehicles v ON v.driver_id = dp.user_id AND v.category_id = $1 AND v.is_active = TRUE AND v.is_verified = TRUE
     WHERE dp.kyc_status = 'APPROVED'
       AND dp.is_online = TRUE
       AND ${DRIVER_NOT_BUSY_SQL}
       AND (
         (dp.billing_model = 'COMMISSION' AND dp.commission_due < dp.credit_limit)
         OR (dp.billing_model = 'SUBSCRIPTION' AND dp.subscription_expires_at > NOW())
       )
       AND dp.current_location IS NOT NULL
       AND ST_DWithin(dp.current_location, ST_SetSRID(ST_MakePoint($2, $3), 4326)::geography, $4 * 1000)
     ORDER BY distance_km ASC
     LIMIT 200`,
    [categoryId, lng, lat, radiusKm, DRIVER_STALE_AFTER_MIN]
  );

  const liveIds = new Set(live.map((r) => r.driverId));
  const reachable = dbRes.rows
    .filter((r) => !liveIds.has(r.driver_id))
    .filter((r) => r.recently_seen || hasLiveAppConnection(r.driver_id))
    .map((r) => ({
      driverId: r.driver_id as string,
      distanceKm: Number(r.distance_km),
      lat: Number(r.lat),
      lng: Number(r.lng),
    }));

  return [...live, ...reachable]
    .sort((a, b) => a.distanceKm - b.distanceKm)
    .slice(0, MAX_DISPATCH_DRIVERS);
}

export async function flushTripBreadcrumbs() {
  if (breadcrumbBuffer.length === 0) return;
  const batch = breadcrumbBuffer.splice(0, breadcrumbBuffer.length);
  const values: unknown[] = [];
  const placeholders: string[] = [];

  batch.forEach((b, i) => {
    const base = i * 6;
    placeholders.push(
      `($${base + 1}, $${base + 2}, ST_SetSRID(ST_MakePoint($${base + 3}, $${base + 4}), 4326)::geography, $${base + 5}, $${base + 6})`
    );
    values.push(b.bookingId, b.driverId, b.lng, b.lat, b.speed, b.heading);
  });

  try {
    await pool.query(
      `INSERT INTO trip_locations (booking_id, driver_id, location, speed, heading)
       VALUES ${placeholders.join(', ')}`,
      values
    );
  } catch (err) {
    console.error('[Tracking] Failed to flush trip breadcrumbs:', err);
  }
}

setInterval(() => {
  void flushTripBreadcrumbs();
}, 20000);
