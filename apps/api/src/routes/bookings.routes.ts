import crypto from 'crypto';
import { Router } from 'express';
import { z } from 'zod';
import { SOCKET_EVENTS } from '@bookawheel/shared';
import { pool, withTransaction } from '../config/db';
import { authenticate, requireRole } from '../middleware/auth';
import { latSchema, lngSchema, requireUuidParam } from '../middleware/validate';
import { getRouteMetrics } from '../services/routing.service';
import {
  calculateEstimatedFare,
  computeWorkMinutes,
  limitOvertimeFare,
  resolveCabTierMultiplier,
} from '../services/fare.service';
import { findNearbyDrivers } from '../services/tracking.service';
import { sendPushNotification, sendPushToUser } from '../services/push.service';
import { getIO } from '../sockets';

const router = Router();
router.param('id', requireUuidParam);

const MIN_PREBOOK_MINUTES = 10;
const MAX_PREBOOK_DAYS = 90;
const MAX_ACTIVE_RIDES = 3;
const MAX_OPEN_PREBOOKINGS = 10;

export function formatBookingRow(row: Record<string, any>, includeOtp: boolean) {
  return {
    id: row.id,
    customerId: row.customer_id,
    driverId: row.driver_id,
    vehicleId: row.vehicle_id,
    categoryId: row.category_id,
    categoryName: row.category_name,
    bookingMode: row.booking_mode,
    status: row.status,
    isScheduled: Boolean(row.is_scheduled),
    scheduledAt: row.scheduled_at ?? null,
    pickupLat: Number(row.pickup_lat),
    pickupLng: Number(row.pickup_lng),
    pickupAddress: row.pickup_address,
    dropLat: row.drop_lat !== null && row.drop_lat !== undefined ? Number(row.drop_lat) : null,
    dropLng: row.drop_lng !== null && row.drop_lng !== undefined ? Number(row.drop_lng) : null,
    dropAddress: row.drop_address,
    estimatedHours: row.estimated_hours !== null ? Number(row.estimated_hours) : null,
    workNotes: row.work_notes,
    ...(includeOtp ? { startOtp: row.start_otp } : {}),
    estimatedFare: Number(row.estimated_fare),
    finalFare: row.final_fare !== null ? Number(row.final_fare) : null,
    commissionAmount: row.commission_amount !== null ? Number(row.commission_amount) : null,
    driverEarning: row.driver_earning !== null ? Number(row.driver_earning) : null,
    distanceKm: row.distance_km !== null ? Number(row.distance_km) : null,
    workMinutes: row.work_minutes !== null ? Number(row.work_minutes) : null,
    paymentMethod: row.payment_method,
    paymentStatus: row.payment_status,
    startedAt: row.started_at,
    completedAt: row.completed_at,
    createdAt: row.created_at,
    customerName: row.customer_name,
    customerPhone: row.customer_phone,
    driverName: row.driver_name,
    driverPhone: row.driver_phone,
    vehicleRegNumber: row.vehicle_reg_number,
    vehicleModel: row.vehicle_model,
    ratingScore: row.rating_score !== null && row.rating_score !== undefined ? Number(row.rating_score) : null,
    ratingComment: row.rating_comment ?? null,
  };
}

const BOOKING_SELECT = `
  SELECT b.*,
         ST_Y(b.pickup_location::geometry) AS pickup_lat,
         ST_X(b.pickup_location::geometry) AS pickup_lng,
         ST_Y(b.drop_location::geometry) AS drop_lat,
         ST_X(b.drop_location::geometry) AS drop_lng,
         vc.name AS category_name,
         cu.name AS customer_name, cu.phone AS customer_phone,
         du.name AS driver_name, du.phone AS driver_phone,
         v.reg_number AS vehicle_reg_number, v.model AS vehicle_model,
         r.score AS rating_score, r.comment AS rating_comment
  FROM bookings b
  JOIN vehicle_categories vc ON vc.id = b.category_id
  JOIN users cu ON cu.id = b.customer_id
  LEFT JOIN users du ON du.id = b.driver_id
  LEFT JOIN vehicles v ON v.id = b.vehicle_id
  LEFT JOIN ratings r ON r.booking_id = b.id
`;

function paramStr(v: string | string[] | undefined): string {
  return Array.isArray(v) ? v[0] : (v ?? '');
}

export async function getBookingById(id: string | string[] | undefined) {
  const res = await pool.query(`${BOOKING_SELECT} WHERE b.id = $1`, [paramStr(id)]);
  return res.rows[0] ?? null;
}

function stripUnassignedCustomerPii(booking: ReturnType<typeof formatBookingRow>) {
  return {
    ...booking,
    customerName: 'Verified Customer',
    customerPhone: null,
  };
}

const createBookingSchema = z.object({
  categoryId: z.string().uuid(),
  pickupLat: latSchema,
  pickupLng: lngSchema,
  pickupAddress: z.string().min(2),
  dropLat: latSchema.optional(),
  dropLng: lngSchema.optional(),
  dropAddress: z.string().optional(),
  estimatedHours: z.number().min(1).max(24).optional(),
  workNotes: z.string().max(500).optional(),
  paymentMethod: z.enum(['CASH', 'UPI', 'ONLINE']).default('CASH'),
  isScheduled: z.boolean().optional().default(false),
  scheduledAt: z.string().datetime().optional(),
  cabTier: z.enum(['mini', 'sedan', 'suv']).optional(),
});

// Create a new booking (Customer)
router.post('/', authenticate, requireRole('CUSTOMER'), async (req, res, next) => {
  try {
    const body = createBookingSchema.parse(req.body);

    const catRes = await pool.query(`SELECT * FROM vehicle_categories WHERE id = $1 AND is_active = TRUE`, [
      body.categoryId,
    ]);
    const cat = catRes.rows[0];
    if (!cat) {
      res.status(404).json({ error: 'Vehicle category not found' });
      return;
    }

    if (cat.booking_mode !== 'HOURLY_SITE' && (body.dropLat === undefined || body.dropLng === undefined)) {
      res.status(400).json({ error: 'Drop location is required for point-to-point/package rides' });
      return;
    }

    let distanceKm: number | null = null;
    let durationMin = 0;

    if (body.dropLat !== undefined && body.dropLng !== undefined) {
      const metrics = await getRouteMetrics(body.pickupLat, body.pickupLng, body.dropLat, body.dropLng);
      distanceKm = metrics.distanceKm;
      durationMin = metrics.durationMin;
    }

    const fareMultiplier = resolveCabTierMultiplier(cat.slug, body.cabTier);
    const fare = calculateEstimatedFare(cat, {
      distanceKm: distanceKm ?? 0,
      durationMin,
      estimatedHours: body.estimatedHours,
      fareMultiplier,
    });

    // Validate pre-booking datetime when isScheduled = true
    let scheduledAtDate: Date | null = null;
    if (body.isScheduled) {
      if (!body.scheduledAt) {
        res.status(400).json({ error: 'scheduledAt date/time is required for pre-bookings' });
        return;
      }
      scheduledAtDate = new Date(body.scheduledAt);
      if (Number.isNaN(scheduledAtDate.getTime()) || scheduledAtDate.getTime() < Date.now() + MIN_PREBOOK_MINUTES * 60 * 1000) {
        res
          .status(400)
          .json({ error: `Pre-booking time must be at least ${MIN_PREBOOK_MINUTES} minutes in the future` });
        return;
      }
      if (scheduledAtDate.getTime() > Date.now() + MAX_PREBOOK_DAYS * 24 * 60 * 60 * 1000) {
        res
          .status(400)
          .json({ error: `Pre-bookings can be made up to ${MAX_PREBOOK_DAYS} days ahead` });
        return;
      }
    }

    // 100% Free in-app 4-digit Start-Ride OTP
    const startOtp = String(crypto.randomInt(1000, 9999));
    const initialStatus = body.isScheduled ? 'SCHEDULED' : 'SEARCHING';

    const customerId = req.user!.userId;
    const inserted = await withTransaction(async (client) => {
      // Locking the customer's row makes parallel requests queue up, so they cannot all pass the limit check
      await client.query(`SELECT id FROM users WHERE id = $1 FOR NO KEY UPDATE`, [customerId]);
      const openRes = await client.query(
        `SELECT COUNT(*) FILTER (WHERE NOT is_scheduled)::int AS rides,
                COUNT(*) FILTER (WHERE is_scheduled)::int AS prebookings
         FROM bookings
         WHERE customer_id = $1
           AND status IN ('SCHEDULED', 'SEARCHING', 'DRIVER_ASSIGNED', 'DRIVER_ARRIVED', 'IN_PROGRESS', 'PAUSED')`,
        [customerId]
      );
      const open = openRes.rows[0];
      const limitMessage =
        !body.isScheduled && open.rides >= MAX_ACTIVE_RIDES
          ? `You already have ${open.rides} active bookings. Please finish or cancel one first.`
          : body.isScheduled && open.prebookings >= MAX_OPEN_PREBOOKINGS
            ? `You already have ${open.prebookings} upcoming pre-bookings. Please cancel one first.`
            : null;
      if (limitMessage) throw Object.assign(new Error(limitMessage), { status: 409 });

      return client.query(
        `INSERT INTO bookings (
          customer_id, category_id, booking_mode, status,
          is_scheduled, scheduled_at,
          pickup_location, pickup_address,
          drop_location, drop_address,
          estimated_hours, work_notes, start_otp,
          estimated_fare, distance_km, payment_method, fare_multiplier
        ) VALUES (
          $1, $2, $3, $4,
          $5, $6,
          ST_SetSRID(ST_MakePoint($7, $8), 4326)::geography, $9,
          CASE WHEN $10::double precision IS NOT NULL THEN ST_SetSRID(ST_MakePoint($11, $10), 4326)::geography ELSE NULL END,
          $12, $13, $14, $15, $16, $17, $18, $19
        ) RETURNING id`,
        [
          customerId,
          cat.id,
          cat.booking_mode,
          initialStatus,
          body.isScheduled,
          scheduledAtDate,
          body.pickupLng,
          body.pickupLat,
          body.pickupAddress,
          body.dropLat ?? null,
          body.dropLng ?? null,
          body.dropAddress ?? null,
          body.estimatedHours ?? null,
          body.workNotes ?? null,
          startOtp,
          fare.totalFare,
          distanceKm,
          body.paymentMethod,
          fareMultiplier,
        ]
      );
    });

    const bookingRow = await getBookingById(inserted.rows[0].id);
    const customerBooking = formatBookingRow(bookingRow, true);
    const driverPayload = stripUnassignedCustomerPii(formatBookingRow(bookingRow, false));

    // Pre-bookings stay in the dedicated SCHEDULED queue (do NOT spam instant live radar)
    if (body.isScheduled) {
      res.status(201).json({
        booking: customerBooking,
        dispatchedToDrivers: 0,
      });
      return;
    }

    // Instant booking: find nearby verified online drivers and push real-time request via Socket.IO
    const nearbyDrivers = await findNearbyDrivers(
      cat.id,
      body.pickupLat,
      body.pickupLng,
      Number(cat.search_radius_km)
    );

    const io = getIO();
    for (const d of nearbyDrivers) {
      io.to(`user:${d.driverId}`).emit(SOCKET_EVENTS.BOOKING_NEW_REQUEST, {
        booking: driverPayload,
        distanceToPickupKm: d.distanceKm,
        expiresInSec: 30,
      });
    }

    // Send real FCM push notification to nearby drivers (wakes phone even if app is closed)
    if (nearbyDrivers.length > 0) {
      const drvIds = nearbyDrivers.map((d) => d.driverId);
      const tokenRows = await pool.query(
        `SELECT id, fcm_token FROM users WHERE id = ANY($1::uuid[]) AND fcm_token IS NOT NULL`,
        [drvIds]
      );
      for (const row of tokenRows.rows) {
        void sendPushNotification({
          fcmToken: row.fcm_token,
          title: `🚕 New ${driverPayload.categoryName} Request • ₹${driverPayload.estimatedFare}`,
          body: `Pickup: ${driverPayload.pickupAddress}`,
          data: { bookingId: driverPayload.id, type: 'NEW_REQUEST' },
        });
      }
    }

    res.status(201).json({
      booking: customerBooking,
      dispatchedToDrivers: nearbyDrivers.length,
    });
  } catch (err) {
    next(err);
  }
});

// List current user's bookings (Customer or Driver)
router.get('/', authenticate, async (req, res, next) => {
  try {
    const isCustomer = req.user!.role === 'CUSTOMER';
    const whereClause = isCustomer ? 'b.customer_id = $1' : 'b.driver_id = $1';
    const result = await pool.query(`${BOOKING_SELECT} WHERE ${whereClause} ORDER BY b.created_at DESC LIMIT 50`, [
      req.user!.userId,
    ]);
    res.json({
      bookings: result.rows.map((r) => formatBookingRow(r, isCustomer)),
    });
  } catch (err) {
    next(err);
  }
});

// Driver: list open INSTANT (SEARCHING) requests matching driver's verified vehicle categories within search radius
router.get('/open/available', authenticate, requireRole('DRIVER'), async (req, res, next) => {
  try {
    const result = await pool.query(
      `${BOOKING_SELECT}
       JOIN driver_profiles dp_me ON dp_me.user_id = $1
       WHERE b.status = 'SEARCHING'
         AND b.is_scheduled = FALSE
         AND b.category_id IN (
           SELECT category_id FROM vehicles WHERE driver_id = $1 AND is_active = TRUE AND is_verified = TRUE
         )
         AND NOT ($1 = ANY(b.declined_driver_ids))
         AND (
           dp_me.current_location IS NULL
           OR ST_DWithin(b.pickup_location, dp_me.current_location, vc.search_radius_km * 1000)
         )
       ORDER BY b.created_at DESC
       LIMIT 20`,
      [req.user!.userId]
    );
    res.json({ bookings: result.rows.map((r) => stripUnassignedCustomerPii(formatBookingRow(r, false))) });
  } catch (err) {
    next(err);
  }
});

// Driver: list open PRE-BOOKINGS (SCHEDULED) within 5 hours of scheduled_at
// (>5 hours ahead is exclusively visible to Admin for manual assignment)
router.get('/scheduled/open', authenticate, requireRole('DRIVER'), async (req, res, next) => {
  try {
    const result = await pool.query(
      `${BOOKING_SELECT}
       WHERE b.status = 'SCHEDULED'
         AND b.is_scheduled = TRUE
         AND b.scheduled_at <= NOW() + INTERVAL '5 hours'
         AND b.scheduled_at >= NOW() - INTERVAL '30 minutes'
         AND NOT ($1 = ANY(b.declined_driver_ids))
         AND b.category_id IN (
           SELECT category_id FROM vehicles WHERE driver_id = $1 AND is_active = TRUE AND is_verified = TRUE
         )
       ORDER BY b.scheduled_at ASC
       LIMIT 30`,
      [req.user!.userId]
    );
    res.json({ bookings: result.rows.map((r) => stripUnassignedCustomerPii(formatBookingRow(r, false))) });
  } catch (err) {
    next(err);
  }
});

// Get single booking + work logs
router.get('/:id', authenticate, async (req, res, next) => {
  try {
    const row = await getBookingById(req.params.id);
    if (!row) {
      res.status(404).json({ error: 'Booking not found' });
      return;
    }

    const isOwner =
      req.user!.role === 'ADMIN' ||
      row.customer_id === req.user!.userId ||
      row.driver_id === req.user!.userId;
    if (!isOwner) {
      res.status(403).json({ error: 'Not authorized to view this booking' });
      return;
    }

    const logsRes = await pool.query(
      `SELECT id, event, recorded_at AS "recordedAt" FROM booking_work_logs WHERE booking_id = $1 ORDER BY recorded_at ASC`,
      [row.id]
    );

    const includeOtp = req.user!.role === 'CUSTOMER' || req.user!.role === 'ADMIN';
    res.json({
      booking: formatBookingRow(row, includeOtp),
      workLogs: logsRes.rows,
    });
  } catch (err) {
    next(err);
  }
});

// Driver accepts booking (atomic row lock prevents double assignment)
router.post('/:id/accept', authenticate, requireRole('DRIVER'), async (req, res, next) => {
  try {
    const bookingId = paramStr(req.params.id);
    const driverId = req.user!.userId;

    await withTransaction(async (client) => {
      // FOR UPDATE serializes concurrent accepts for the same driver so they can never double-book
      const profileRes = await client.query(
        `SELECT kyc_status, billing_model, commission_due::float, credit_limit::float, subscription_expires_at
         FROM driver_profiles WHERE user_id = $1 FOR UPDATE`,
        [driverId]
      );
      const prof = profileRes.rows[0];
      if (prof?.kyc_status !== 'APPROVED') {
        const err = new Error('Driver KYC must be approved before accepting bookings') as Error & {
          status?: number;
        };
        err.status = 403;
        throw err;
      }
      if (prof.billing_model === 'COMMISSION' && prof.commission_due >= prof.credit_limit) {
        const err = new Error(
          `Commission due (₹${prof.commission_due}) reached your credit limit (₹${prof.credit_limit}). Please pay Admin via UPI/Cash to unlock bookings.`
        ) as Error & { status?: number };
        err.status = 402;
        throw err;
      }
      if (
        prof.billing_model === 'SUBSCRIPTION' &&
        (!prof.subscription_expires_at || new Date(prof.subscription_expires_at).getTime() < Date.now())
      ) {
        const err = new Error(
          'Your Zero-Commission Subscription Pass has expired. Please renew with Admin to accept bookings.'
        ) as Error & { status?: number };
        err.status = 402;
        throw err;
      }

      const lockRes = await client.query(
        `SELECT id, status, category_id, is_scheduled, scheduled_at FROM bookings WHERE id = $1 FOR UPDATE`,
        [bookingId]
      );
      const booking = lockRes.rows[0];
      if (!booking) {
        const err = new Error('Booking not found') as Error & { status?: number };
        err.status = 404;
        throw err;
      }
      if (!['SEARCHING', 'SCHEDULED'].includes(booking.status)) {
        const err = new Error('Booking was already accepted or cancelled') as Error & {
          status?: number;
        };
        err.status = 409;
        throw err;
      }
      // Prevent a driver from accepting multiple concurrent active rides (including active pre-booked trips)
      if (!booking.is_scheduled) {
        const busyRes = await client.query(
          `SELECT id FROM bookings
           WHERE driver_id = $1
             AND (
               status IN ('DRIVER_ARRIVED', 'IN_PROGRESS', 'PAUSED')
               OR (is_scheduled = FALSE AND status = 'DRIVER_ASSIGNED')
             )
           LIMIT 1`,
          [driverId]
        );
        if (busyRes.rows.length > 0) {
          const err = new Error(
            'Complete your current active trip before accepting another booking.'
          ) as Error & { status?: number };
          err.status = 409;
          throw err;
        }
      }

      // Enforce 5-hour Admin-first window on SCHEDULED pre-bookings
      if (booking.status === 'SCHEDULED' && booking.scheduled_at) {
        const fiveHoursFromNow = Date.now() + 5 * 60 * 60 * 1000;
        if (new Date(booking.scheduled_at).getTime() > fiveHoursFromNow) {
          const err = new Error(
            'Pre-bookings open for drivers only within 5 hours of the scheduled time (currently Admin-only).'
          ) as Error & { status?: number };
          err.status = 403;
          throw err;
        }
      }

      const vehicleRes = await client.query(
        `SELECT id FROM vehicles WHERE driver_id = $1 AND category_id = $2 AND is_active = TRUE AND is_verified = TRUE LIMIT 1`,
        [driverId, booking.category_id]
      );
      if (!vehicleRes.rows[0]) {
        const err = new Error('No verified vehicle found for this booking category') as Error & {
          status?: number;
        };
        err.status = 400;
        throw err;
      }

      await client.query(
        `UPDATE bookings
         SET driver_id = $1, vehicle_id = $2, status = 'DRIVER_ASSIGNED', updated_at = NOW()
         WHERE id = $3`,
        [driverId, vehicleRes.rows[0].id, bookingId]
      );
    });

    const updated = await getBookingById(bookingId);
    const io = getIO();
    io.to(`booking:${bookingId}`).emit(SOCKET_EVENTS.BOOKING_UPDATED, formatBookingRow(updated, false));
    io.to(`user:${updated.customer_id}`).emit(
      SOCKET_EVENTS.BOOKING_UPDATED,
      formatBookingRow(updated, true)
    );

    const pickupTime = updated.is_scheduled && updated.scheduled_at
      ? new Date(updated.scheduled_at).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })
      : null;
    const driverLabel = [updated.driver_name || 'Your driver', updated.vehicle_reg_number && `(${updated.vehicle_reg_number})`]
      .filter(Boolean)
      .join(' ');
    void sendPushToUser(updated.customer_id, {
      title: '🚗 Driver Assigned!',
      body: pickupTime
        ? `${driverLabel} accepted your pre-booking for ${pickupTime}.`
        : `${driverLabel} accepted your booking and is on the way.`,
      data: { bookingId: updated.id, type: 'DRIVER_ASSIGNED' },
    });

    res.json({ booking: formatBookingRow(updated, false) });
  } catch (err) {
    next(err);
  }
});

// Driver marks arrived at pickup / work site
router.post('/:id/arrive', authenticate, requireRole('DRIVER'), async (req, res, next) => {
  try {
    const result = await pool.query(
      `UPDATE bookings SET status = 'DRIVER_ARRIVED', updated_at = NOW()
       WHERE id = $1 AND driver_id = $2 AND status = 'DRIVER_ASSIGNED'
       RETURNING id`,
      [req.params.id, req.user!.userId]
    );
    if (result.rows.length === 0) {
      res.status(400).json({ error: 'Cannot mark arrived for this booking' });
      return;
    }

    const updated = await getBookingById(req.params.id);
    const io = getIO();
    io.to(`booking:${updated.id}`).emit(SOCKET_EVENTS.BOOKING_UPDATED, formatBookingRow(updated, false));
    io.to(`user:${updated.customer_id}`).emit(
      SOCKET_EVENTS.BOOKING_UPDATED,
      formatBookingRow(updated, true)
    );

    const custTokenRes = await pool.query(`SELECT fcm_token FROM users WHERE id = $1`, [
      updated.customer_id,
    ]);
    if (custTokenRes.rows[0]?.fcm_token) {
      void sendPushNotification({
        fcmToken: custTokenRes.rows[0].fcm_token,
        title: '📍 Driver Has Arrived!',
        body: `${updated.driver_name || 'Your driver'} is at pickup. Share OTP ${updated.start_otp || ''} to start.`,
        data: { bookingId: updated.id, type: 'DRIVER_ARRIVED' },
      });
    }

    res.json({ booking: formatBookingRow(updated, false) });
  } catch (err) {
    next(err);
  }
});

// Driver starts ride / JCB work by entering Customer's FREE 4-digit Start-Ride OTP
router.post('/:id/start', authenticate, requireRole('DRIVER'), async (req, res, next) => {
  try {
    const { otp } = z.object({ otp: z.string().length(4) }).parse(req.body);
    const bookingId = paramStr(req.params.id);
    const driverId = req.user!.userId;

    let otpMismatch = false;
    await withTransaction(async (client) => {
      const lockRes = await client.query(
        `SELECT id, driver_id, status, booking_mode, start_otp, otp_attempts FROM bookings WHERE id = $1 FOR UPDATE`,
        [bookingId]
      );
      const b = lockRes.rows[0];
      if (!b || b.driver_id !== driverId) {
        const err = new Error('Booking not found') as Error & { status?: number };
        err.status = 404;
        throw err;
      }
      if (!['DRIVER_ASSIGNED', 'DRIVER_ARRIVED'].includes(b.status)) {
        const err = new Error(`Cannot start booking in status ${b.status}`) as Error & { status?: number };
        err.status = 400;
        throw err;
      }
      if (b.otp_attempts >= 5) {
        const err = new Error('Too many invalid OTP attempts. Contact support.') as Error & {
          status?: number;
        };
        err.status = 429;
        throw err;
      }
      if (b.start_otp !== otp) {
        await client.query(
          `UPDATE bookings SET otp_attempts = otp_attempts + 1, updated_at = NOW() WHERE id = $1`,
          [bookingId]
        );
        otpMismatch = true;
        return;
      }

      await client.query(
        `UPDATE bookings SET status = 'IN_PROGRESS', started_at = NOW(), updated_at = NOW() WHERE id = $1`,
        [bookingId]
      );

      if (b.booking_mode === 'HOURLY_SITE') {
        await client.query(
          `INSERT INTO booking_work_logs (booking_id, event, recorded_by) VALUES ($1, 'STARTED', $2)`,
          [bookingId, driverId]
        );
      }
    });

    if (otpMismatch) {
      res.status(400).json({ error: 'Invalid 4-digit Start OTP' });
      return;
    }

    const updated = await getBookingById(bookingId);
    const io = getIO();
    io.to(`booking:${bookingId}`).emit(SOCKET_EVENTS.BOOKING_UPDATED, formatBookingRow(updated, false));
    io.to(`user:${updated.customer_id}`).emit(
      SOCKET_EVENTS.BOOKING_UPDATED,
      formatBookingRow(updated, true)
    );

    const custTokenRes = await pool.query(`SELECT fcm_token FROM users WHERE id = $1`, [
      updated.customer_id,
    ]);
    if (custTokenRes.rows[0]?.fcm_token) {
      void sendPushNotification({
        fcmToken: custTokenRes.rows[0].fcm_token,
        title: '✅ Trip Started!',
        body: `Your trip with ${updated.driver_name || 'your driver'} is now in progress. Live GPS tracking is active.`,
        data: { bookingId: updated.id, type: 'TRIP_STARTED' },
      });
    }

    res.json({ booking: formatBookingRow(updated, false) });
  } catch (err) {
    next(err);
  }
});

// Driver pauses JCB / hourly site work
router.post('/:id/pause', authenticate, requireRole('DRIVER'), async (req, res, next) => {
  try {
    const bookingId = paramStr(req.params.id);
    const driverId = req.user!.userId;

    await withTransaction(async (client) => {
      const resUpdate = await client.query(
        `UPDATE bookings SET status = 'PAUSED', updated_at = NOW()
         WHERE id = $1 AND driver_id = $2 AND status = 'IN_PROGRESS' AND booking_mode = 'HOURLY_SITE'
         RETURNING id`,
        [bookingId, driverId]
      );
      if (resUpdate.rows.length === 0) {
        const err = new Error('Only in-progress hourly site jobs can be paused') as Error & {
          status?: number;
        };
        err.status = 400;
        throw err;
      }
      await client.query(
        `INSERT INTO booking_work_logs (booking_id, event, recorded_by) VALUES ($1, 'PAUSED', $2)`,
        [bookingId, driverId]
      );
    });

    const updated = await getBookingById(bookingId);
    getIO().to(`booking:${bookingId}`).emit(SOCKET_EVENTS.BOOKING_UPDATED, formatBookingRow(updated, false));
    res.json({ booking: formatBookingRow(updated, false) });
  } catch (err) {
    next(err);
  }
});

// Driver resumes paused JCB / hourly site work
router.post('/:id/resume', authenticate, requireRole('DRIVER'), async (req, res, next) => {
  try {
    const bookingId = paramStr(req.params.id);
    const driverId = req.user!.userId;

    await withTransaction(async (client) => {
      const resUpdate = await client.query(
        `UPDATE bookings SET status = 'IN_PROGRESS', updated_at = NOW()
         WHERE id = $1 AND driver_id = $2 AND status = 'PAUSED' AND booking_mode = 'HOURLY_SITE'
         RETURNING id`,
        [bookingId, driverId]
      );
      if (resUpdate.rows.length === 0) {
        const err = new Error('Only paused hourly site jobs can be resumed') as Error & {
          status?: number;
        };
        err.status = 400;
        throw err;
      }
      await client.query(
        `INSERT INTO booking_work_logs (booking_id, event, recorded_by) VALUES ($1, 'RESUMED', $2)`,
        [bookingId, driverId]
      );
    });

    const updated = await getBookingById(bookingId);
    getIO().to(`booking:${bookingId}`).emit(SOCKET_EVENTS.BOOKING_UPDATED, formatBookingRow(updated, false));
    res.json({ booking: formatBookingRow(updated, false) });
  } catch (err) {
    next(err);
  }
});

// Driver completes ride / work -> server calculates final fare & updates ledger
router.post('/:id/complete', authenticate, requireRole('DRIVER'), async (req, res, next) => {
  try {
    const bookingId = paramStr(req.params.id);
    const driverId = req.user!.userId;

    await withTransaction(async (client) => {
      const lockRes = await client.query(
        `SELECT b.*, vc.base_fare, vc.per_km_rate, vc.per_min_rate, vc.per_hour_rate,
                vc.min_hours, vc.mobilization_fee, vc.commission_pct
         FROM bookings b
         JOIN vehicle_categories vc ON vc.id = b.category_id
         WHERE b.id = $1 FOR UPDATE OF b`,
        [bookingId]
      );
      const b = lockRes.rows[0];
      if (!b || b.driver_id !== driverId) {
        const err = new Error('Booking not found') as Error & { status?: number };
        err.status = 404;
        throw err;
      }
      if (!['IN_PROGRESS', 'PAUSED'].includes(b.status)) {
        const err = new Error(`Cannot complete booking in status ${b.status}`) as Error & { status?: number };
        err.status = 400;
        throw err;
      }

      let workMinutes: number | null = null;
      let billableHours = Number(b.estimated_hours ?? b.min_hours ?? 1);

      if (b.booking_mode === 'HOURLY_SITE') {
        await client.query(
          `INSERT INTO booking_work_logs (booking_id, event, recorded_by) VALUES ($1, 'ENDED', $2)`,
          [bookingId, driverId]
        );
        const logs = await client.query(
          `SELECT event, recorded_at FROM booking_work_logs WHERE booking_id = $1 ORDER BY recorded_at ASC`,
          [bookingId]
        );
        workMinutes = computeWorkMinutes(logs.rows);
        billableHours = Math.max(Number(b.min_hours) || 1, Number((workMinutes / 60).toFixed(2)));
      } else {
        const startedMs = b.started_at ? new Date(b.started_at).getTime() : Date.now();
        workMinutes = Math.max(1, Math.round((Date.now() - startedMs) / 60000));
      }

      const driverProf = await client.query(
        `SELECT billing_model FROM driver_profiles WHERE user_id = $1`,
        [driverId]
      );
      const isSubscription = driverProf.rows[0]?.billing_model === 'SUBSCRIPTION';

      const fareMultiplier = Number(b.fare_multiplier ?? 1.0);
      const fare = limitOvertimeFare(
        b,
        calculateEstimatedFare(b, {
          distanceKm: Number(b.distance_km ?? 0),
          durationMin: workMinutes ?? 0,
          estimatedHours: billableHours,
          fareMultiplier,
        }),
        b.estimated_fare,
        fareMultiplier
      );

      // Subscription drivers keep 100% of fare (0% commission); Commission drivers owe platform %
      const finalCommission = isSubscription ? 0 : fare.commissionAmount;
      const finalDriverEarning = isSubscription ? fare.totalFare : fare.driverEarning;

      await client.query(
        `UPDATE bookings
         SET status = 'COMPLETED',
             completed_at = NOW(),
             work_minutes = $2,
             final_fare = $3,
             commission_amount = $4,
             driver_earning = $5,
             updated_at = NOW()
         WHERE id = $1`,
        [bookingId, workMinutes, fare.totalFare, finalCommission, finalDriverEarning]
      );

      await client.query(
        `UPDATE driver_profiles
         SET total_trips = total_trips + 1,
             wallet_balance = wallet_balance + $2,
             commission_due = commission_due + $3,
             updated_at = NOW()
         WHERE user_id = $1`,
        [driverId, finalDriverEarning, finalCommission]
      );

      await client.query(
        `INSERT INTO transactions (booking_id, user_id, type, amount, note)
         VALUES ($1, $2, 'TRIP_EARNING', $3, 'Completed booking earning')`,
        [bookingId, driverId, finalDriverEarning]
      );
      if (finalCommission > 0) {
        await client.query(
          `INSERT INTO transactions (booking_id, user_id, type, amount, note)
           VALUES ($1, $2, 'COMMISSION_DEBIT', $3, 'Platform commission due')`,
          [bookingId, driverId, -finalCommission]
        );
      }
    });

    const updated = await getBookingById(bookingId);
    const io = getIO();
    io.to(`booking:${bookingId}`).emit(SOCKET_EVENTS.BOOKING_UPDATED, formatBookingRow(updated, false));
    io.to(`user:${updated.customer_id}`).emit(
      SOCKET_EVENTS.BOOKING_UPDATED,
      formatBookingRow(updated, true)
    );
    void sendPushToUser(updated.customer_id, {
      title: '🏁 Trip Completed',
      body: `Final fare: ₹${Number(updated.final_fare)}. Thank you for riding with BookAWheel!`,
      data: { bookingId: updated.id, type: 'TRIP_COMPLETED' },
    });

    res.json({ booking: formatBookingRow(updated, false) });
  } catch (err) {
    next(err);
  }
});

// Driver confirms cash/UPI received
router.post('/:id/confirm-payment', authenticate, requireRole('DRIVER'), async (req, res, next) => {
  try {
    const result = await pool.query(
      `UPDATE bookings SET status = 'PAID', payment_status = 'PAID', updated_at = NOW()
       WHERE id = $1 AND driver_id = $2 AND status = 'COMPLETED'
       RETURNING id`,
      [req.params.id, req.user!.userId]
    );
    if (result.rows.length === 0) {
      res.status(400).json({ error: 'Booking must be COMPLETED before confirming payment' });
      return;
    }

    const updated = await getBookingById(req.params.id);
    getIO().to(`booking:${updated.id}`).emit(SOCKET_EVENTS.BOOKING_UPDATED, formatBookingRow(updated, false));
    res.json({ booking: formatBookingRow(updated, false) });
  } catch (err) {
    next(err);
  }
});

// Cancel booking (Customer cancels permanently; Driver cancellation before IN_PROGRESS re-dispatches cleanly)
router.post('/:id/cancel', authenticate, async (req, res, next) => {
  try {
    const reason = (req.body?.reason as string | undefined) ?? 'Cancelled by user';
    const bookingId = paramStr(req.params.id);

    if (req.user!.role === 'DRIVER') {
      const driverId = req.user!.userId;
      const result = await pool.query(
        `UPDATE bookings
         SET status = CASE WHEN is_scheduled = TRUE THEN 'SCHEDULED' ELSE 'SEARCHING' END,
             driver_id = NULL,
             vehicle_id = NULL,
             reminder_sent_at = NULL,
             declined_driver_ids = array_append(declined_driver_ids, $3::uuid),
             cancel_reason = $2,
             updated_at = NOW()
         WHERE id = $1
           AND driver_id = $3
           AND status IN ('DRIVER_ASSIGNED', 'DRIVER_ARRIVED')
         RETURNING id, is_scheduled, category_id, declined_driver_ids,
                   ST_Y(pickup_location::geometry) AS pickup_lat,
                   ST_X(pickup_location::geometry) AS pickup_lng`,
        [bookingId, reason, driverId]
      );
      if (result.rows.length === 0) {
        res.status(400).json({ error: 'Booking cannot be cancelled at this stage' });
        return;
      }

      const row = result.rows[0];
      const updated = await getBookingById(bookingId);
      const io = getIO();
      // Evict the cancelling driver from the booking room so they stop receiving updates or customer PII
      io.in(`user:${driverId}`).socketsLeave(`booking:${updated.id}`);
      io.to(`booking:${updated.id}`).emit(SOCKET_EVENTS.BOOKING_UPDATED, formatBookingRow(updated, false));

      void sendPushToUser(updated.customer_id, {
        title: '🔄 Your Driver Cancelled',
        body: row.is_scheduled
          ? 'Your pre-booking is still active. We are arranging another driver.'
          : 'Your booking is still active. We are finding you another driver.',
        data: { bookingId: updated.id, type: 'DRIVER_CANCELLED' },
      });

      // Re-dispatch instant booking to other nearby drivers (excluding ALL drivers in declined_driver_ids)
      if (!row.is_scheduled) {
        const catRes = await pool.query(
          `SELECT search_radius_km FROM vehicle_categories WHERE id = $1`,
          [row.category_id]
        );
        const radiusKm = Number(catRes.rows[0]?.search_radius_km ?? 10);
        const nearby = await findNearbyDrivers(
          row.category_id,
          Number(row.pickup_lat),
          Number(row.pickup_lng),
          radiusKm
        );
        const offer = stripUnassignedCustomerPii(formatBookingRow(updated, false));
        const declinedSet = new Set<string>(
          Array.isArray(row.declined_driver_ids) ? row.declined_driver_ids : [driverId]
        );
        const otherDrivers = nearby.filter((d) => !declinedSet.has(d.driverId));
        for (const d of otherDrivers) {
          io.to(`user:${d.driverId}`).emit(SOCKET_EVENTS.BOOKING_NEW_REQUEST, {
            booking: offer,
            distanceToPickupKm: d.distanceKm,
            expiresInSec: 30,
          });
        }
        if (otherDrivers.length > 0) {
          const tokenRows = await pool.query(
            `SELECT fcm_token FROM users WHERE id = ANY($1::uuid[]) AND fcm_token IS NOT NULL`,
            [otherDrivers.map((d) => d.driverId)]
          );
          for (const tr of tokenRows.rows) {
            void sendPushNotification({
              fcmToken: tr.fcm_token,
              title: `🚕 New ${offer.categoryName} Request • ₹${offer.estimatedFare}`,
              body: `Pickup: ${offer.pickupAddress}`,
              data: { bookingId: offer.id, type: 'NEW_REQUEST' },
            });
          }
        }
      }

      res.json({ booking: formatBookingRow(updated, false), redispatched: !row.is_scheduled });
      return;
    }

    const result = await pool.query(
      `UPDATE bookings
       SET status = 'CANCELLED_BY_CUSTOMER', cancel_reason = $2, updated_at = NOW()
       WHERE id = $1
         AND status IN ('SCHEDULED', 'SEARCHING', 'DRIVER_ASSIGNED', 'DRIVER_ARRIVED')
         AND customer_id = $3
       RETURNING id`,
      [bookingId, reason, req.user!.userId]
    );
    if (result.rows.length === 0) {
      res.status(400).json({ error: 'Booking cannot be cancelled at this stage' });
      return;
    }

    const updated = await getBookingById(bookingId);
    const io = getIO();
    const formatted = formatBookingRow(updated, false);
    if (updated.driver_id) {
      // Single chained emit deduplicates sockets subscribed to both rooms so the driver gets the alert once
      io.to(`booking:${updated.id}`)
        .to(`user:${updated.driver_id}`)
        .emit(SOCKET_EVENTS.BOOKING_UPDATED, formatted);
      const drvTokenRes = await pool.query(`SELECT fcm_token FROM users WHERE id = $1`, [
        updated.driver_id,
      ]);
      if (drvTokenRes.rows[0]?.fcm_token) {
        void sendPushNotification({
          fcmToken: drvTokenRes.rows[0].fcm_token,
          title: '❌ Booking Cancelled by Customer',
          body: `Pickup at ${updated.pickup_address} was cancelled. You are free for new requests.`,
          data: { bookingId: updated.id, type: 'BOOKING_CANCELLED' },
        });
      }
    } else {
      io.to(`booking:${updated.id}`).emit(SOCKET_EVENTS.BOOKING_UPDATED, formatted);
    }
    res.json({ booking: formatted });
  } catch (err) {
    next(err);
  }
});

// Customer submits 1-5 star rating against the driver after trip completion
router.post('/:id/rate', authenticate, requireRole('CUSTOMER'), async (req, res, next) => {
  try {
    const body = z
      .object({
        score: z.number().int().min(1).max(5),
        comment: z.string().max(400).optional(),
      })
      .parse(req.body);

    const bookingId = paramStr(req.params.id);
    const customerId = req.user!.userId;

    const ratingAvg = await withTransaction(async (client) => {
      const bRes = await client.query(
        `SELECT id, customer_id, driver_id, status FROM bookings WHERE id = $1`,
        [bookingId]
      );
      const b = bRes.rows[0];
      if (!b || b.customer_id !== customerId) {
        const err = new Error('Booking not found') as Error & { status?: number };
        err.status = 404;
        throw err;
      }
      if (!b.driver_id || !['COMPLETED', 'PAID'].includes(b.status)) {
        const err = new Error('You can only rate a completed booking with an assigned driver') as Error & {
          status?: number;
        };
        err.status = 400;
        throw err;
      }

      // ON CONFLICT makes a double-tap a clean "already rated" instead of a database error
      const insertedRating = await client.query(
        `INSERT INTO ratings (booking_id, customer_id, driver_id, score, comment)
         VALUES ($1, $2, $3, $4, $5)
         ON CONFLICT (booking_id) DO NOTHING
         RETURNING id`,
        [bookingId, customerId, b.driver_id, body.score, body.comment?.trim() || null]
      );
      if (insertedRating.rows.length === 0) {
        const err = new Error('This booking has already been rated') as Error & { status?: number };
        err.status = 409;
        throw err;
      }

      const avgRes = await client.query(
        `SELECT ROUND(AVG(score)::numeric, 2)::float AS avg_score FROM ratings WHERE driver_id = $1`,
        [b.driver_id]
      );
      const avg = avgRes.rows[0]?.avg_score ?? body.score;

      await client.query(
        `UPDATE driver_profiles SET rating_avg = $2, updated_at = NOW() WHERE user_id = $1`,
        [b.driver_id, avg]
      );
      return avg;
    });

    res.status(201).json({ ok: true, score: body.score, driverRatingAvg: ratingAvg });
  } catch (err) {
    next(err);
  }
});

// Trip GPS route breadcrumbs (for Admin / assigned Customer or Driver route replay only)
router.get('/:id/route', authenticate, async (req, res, next) => {
  try {
    const bookingId = paramStr(req.params.id);
    const ownerRes = await pool.query(
      `SELECT customer_id, driver_id FROM bookings WHERE id = $1 LIMIT 1`,
      [bookingId]
    );
    const booking = ownerRes.rows[0];
    if (!booking) {
      res.status(404).json({ error: 'Booking not found' });
      return;
    }
    const isAuthorized =
      req.user!.role === 'ADMIN' ||
      booking.customer_id === req.user!.userId ||
      booking.driver_id === req.user!.userId;
    if (!isAuthorized) {
      res.status(403).json({ error: 'Not authorized to view this trip route' });
      return;
    }

    const resLoc = await pool.query(
      `SELECT ST_Y(location::geometry) AS lat, ST_X(location::geometry) AS lng,
              speed::float, heading::float, recorded_at AS "recordedAt"
       FROM trip_locations
       WHERE booking_id = $1
       ORDER BY recorded_at ASC`,
      [bookingId]
    );
    res.json({ points: resLoc.rows });
  } catch (err) {
    next(err);
  }
});

export default router;
