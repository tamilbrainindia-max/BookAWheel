import { DriverLocationPayload } from '@bookawheel/shared';
import { pool } from '../config/db';
import { redis } from '../config/redis';

const DRIVER_HEARTBEAT_TTL_SEC = 45;
const DRIVER_META_PREFIX = 'driver:meta:';
const GEO_KEY_PREFIX = 'drivers:geo:';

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

  if (results.length > 0) return results;

  // PostGIS fallback (ensures approved online drivers in DB are found even after Redis restart)
  const dbRes = await pool.query(
    `SELECT dp.user_id AS driver_id,
            ST_Y(dp.current_location::geometry) AS lat,
            ST_X(dp.current_location::geometry) AS lng,
            ROUND((ST_Distance(dp.current_location, ST_SetSRID(ST_MakePoint($2, $3), 4326)::geography) / 1000.0)::numeric, 2) AS distance_km
     FROM driver_profiles dp
     JOIN vehicles v ON v.driver_id = dp.user_id AND v.category_id = $1 AND v.is_active = TRUE AND v.is_verified = TRUE
     WHERE dp.kyc_status = 'APPROVED'
       AND dp.is_online = TRUE
       AND dp.current_location IS NOT NULL
       AND ST_DWithin(dp.current_location, ST_SetSRID(ST_MakePoint($2, $3), 4326)::geography, $4 * 1000)
     ORDER BY distance_km ASC
     LIMIT 20`,
    [categoryId, lng, lat, radiusKm]
  );

  return dbRes.rows.map((r) => ({
    driverId: r.driver_id,
    distanceKm: Number(r.distance_km),
    lat: Number(r.lat),
    lng: Number(r.lng),
  }));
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
