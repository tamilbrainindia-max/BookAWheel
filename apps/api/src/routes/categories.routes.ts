import { Router } from 'express';
import { z } from 'zod';
import { pool } from '../config/db';
import { latSchema, lngSchema } from '../middleware/validate';
import { getRouteMetrics } from '../services/routing.service';
import {
  CAB_TIER_MULTIPLIERS,
  calculateEstimatedFare,
  resolveCabTierMultiplier,
} from '../services/fare.service';
import { findNearbyDrivers } from '../services/tracking.service';

const router = Router();

router.get('/', async (req, res, next) => {
  try {
    const group = req.query.group as string | undefined;
    const params: unknown[] = [];
    let where = 'WHERE is_active = TRUE';
    if (group === 'PASSENGER' || group === 'NON_PASSENGER') {
      params.push(group);
      where += ` AND vehicle_group = $1`;
    }
    const result = await pool.query(
      `SELECT id, slug, name,
              vehicle_group AS "vehicleGroup",
              capacity_label AS "capacityLabel",
              sort_order AS "sortOrder",
              booking_mode AS "bookingMode",
              base_fare::float AS "baseFare",
              per_km_rate::float AS "perKmRate",
              per_min_rate::float AS "perMinRate",
              per_hour_rate::float AS "perHourRate",
              min_hours::float AS "minHours",
              mobilization_fee::float AS "mobilizationFee",
              commission_pct::float AS "commissionPct",
              search_radius_km::float AS "searchRadiusKm",
              icon, description, is_active AS "isActive"
       FROM vehicle_categories
       ${where}
       ORDER BY vehicle_group DESC, sort_order ASC, name ASC`,
      params
    );
    res.json({ categories: result.rows });
  } catch (err) {
    next(err);
  }
});

const estimateSchema = z.object({
  categoryId: z.string().uuid(),
  pickupLat: latSchema,
  pickupLng: lngSchema,
  dropLat: latSchema.optional(),
  dropLng: lngSchema.optional(),
  estimatedHours: z.number().min(1).max(24).optional(),
  cabTier: z.enum(['mini', 'sedan', 'suv']).optional(),
});

router.post('/estimate', async (req, res, next) => {
  try {
    const body = estimateSchema.parse(req.body);
    const catRes = await pool.query(`SELECT * FROM vehicle_categories WHERE id = $1`, [
      body.categoryId,
    ]);
    const cat = catRes.rows[0];
    if (!cat) {
      res.status(404).json({ error: 'Vehicle category not found' });
      return;
    }

    let distanceKm = 0;
    let durationMin = 0;
    let routeSource: string = 'none';

    if (
      cat.booking_mode !== 'HOURLY_SITE' &&
      body.dropLat !== undefined &&
      body.dropLng !== undefined
    ) {
      const metrics = await getRouteMetrics(
        body.pickupLat,
        body.pickupLng,
        body.dropLat,
        body.dropLng
      );
      distanceKm = metrics.distanceKm;
      durationMin = metrics.durationMin;
      routeSource = metrics.source;
    }

    const fareMultiplier = resolveCabTierMultiplier(cat.slug, body.cabTier);
    const fare = calculateEstimatedFare(cat, {
      distanceKm,
      durationMin,
      estimatedHours: body.estimatedHours,
      fareMultiplier,
    });

    const nearbyDrivers = await findNearbyDrivers(
      cat.id,
      body.pickupLat,
      body.pickupLng,
      Number(cat.search_radius_km)
    );

    const tierFares =
      String(cat.slug || '').toLowerCase() === 'car'
        ? {
            mini: calculateEstimatedFare(cat, {
              distanceKm,
              durationMin,
              estimatedHours: body.estimatedHours,
              fareMultiplier: CAB_TIER_MULTIPLIERS.mini,
            }).totalFare,
            sedan: calculateEstimatedFare(cat, {
              distanceKm,
              durationMin,
              estimatedHours: body.estimatedHours,
              fareMultiplier: CAB_TIER_MULTIPLIERS.sedan,
            }).totalFare,
            suv: calculateEstimatedFare(cat, {
              distanceKm,
              durationMin,
              estimatedHours: body.estimatedHours,
              fareMultiplier: CAB_TIER_MULTIPLIERS.suv,
            }).totalFare,
          }
        : undefined;

    res.json({
      categoryId: cat.id,
      categoryName: cat.name,
      bookingMode: cat.booking_mode,
      distanceKm,
      durationMin,
      routeSource,
      fareMultiplier,
      estimatedFare: fare.totalFare,
      ...(tierFares ? { tierFares } : {}),
      nearbyDriversCount: nearbyDrivers.length,
    });
  } catch (err) {
    next(err);
  }
});

export default router;
