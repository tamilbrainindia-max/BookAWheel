import crypto from 'crypto';
import fs from 'fs';
import bcrypt from 'bcryptjs';
import { Router } from 'express';
import { z } from 'zod';
import { pool, withTransaction } from '../config/db';
import { authenticate, isValidIndianPhone, normalizeIndianPhone, requireRole } from '../middleware/auth';
import { requireUuidParam } from '../middleware/validate';
import { formatBookingRow, getBookingById } from './bookings.routes';
import { signKycUrl } from '../services/s3.service';
import { setDriverOfflineInRedis } from '../services/tracking.service';
import { processPrebookingReminders } from '../services/reminder.service';
import { clearLoginAttempts, isWeakPin, WEAK_PIN_MESSAGE } from '../services/loginGuard.service';
import { sendPushNotification } from '../services/push.service';
import { getIO } from '../sockets';

const router = Router();
router.use(authenticate, requireRole('ADMIN'));
router.param('id', requireUuidParam);
router.param('driverId', requireUuidParam);

// Dashboard KPIs
router.get('/stats', async (_req, res, next) => {
  try {
    const [users, drivers, bookings, revenue] = await Promise.all([
      pool.query(`SELECT COUNT(*)::int AS count FROM users WHERE role = 'CUSTOMER'`),
      pool.query(
        `SELECT COUNT(*)::int AS total,
                COUNT(*) FILTER (WHERE is_online = TRUE)::int AS online,
                COUNT(*) FILTER (WHERE kyc_status = 'PENDING')::int AS pending_kyc
         FROM driver_profiles`
      ),
      pool.query(
        `SELECT COUNT(*)::int AS total,
                COUNT(*) FILTER (WHERE status IN ('SEARCHING','DRIVER_ASSIGNED','DRIVER_ARRIVED','IN_PROGRESS','PAUSED'))::int AS active,
                COUNT(*) FILTER (WHERE status IN ('COMPLETED','PAID'))::int AS completed
         FROM bookings`
      ),
      pool.query(
        `SELECT COALESCE(SUM(final_fare), 0)::float AS gross_revenue,
                COALESCE(SUM(commission_amount), 0)::float AS total_commission
         FROM bookings WHERE status IN ('COMPLETED', 'PAID')`
      ),
    ]);

    res.json({
      customers: users.rows[0].count,
      drivers: drivers.rows[0],
      bookings: bookings.rows[0],
      revenue: revenue.rows[0],
    });
  } catch (err) {
    next(err);
  }
});

// Live Fleet Snapshot (for OpenStreetMap / Leaflet admin map)
router.get('/fleet', async (_req, res, next) => {
  try {
    const resFleet = await pool.query(
      `SELECT u.id AS "driverId", u.name, u.phone,
              dp.is_online AS "isOnline", dp.kyc_status AS "kycStatus",
              dp.heading::float AS heading, dp.last_seen_at AS "lastSeenAt",
              ST_Y(dp.current_location::geometry) AS lat,
              ST_X(dp.current_location::geometry) AS lng,
              v.reg_number AS "regNumber", v.model,
              vc.name AS "categoryName", vc.slug AS "categorySlug", vc.id AS "categoryId"
       FROM driver_profiles dp
       JOIN users u ON u.id = dp.user_id
       LEFT JOIN vehicles v ON v.driver_id = u.id AND v.is_active = TRUE
       LEFT JOIN vehicle_categories vc ON vc.id = v.category_id
       WHERE dp.current_location IS NOT NULL`
    );
    res.json({ fleet: resFleet.rows });
  } catch (err) {
    next(err);
  }
});

// List all drivers & vehicles for KYC review
router.get('/drivers', async (_req, res, next) => {
  try {
    const result = await pool.query(
      `SELECT u.id, u.name, u.phone, u.created_at AS "createdAt",
              dp.license_no AS "licenseNo", dp.license_doc_url AS "licenseDocUrl",
              dp.kyc_status AS "kycStatus", dp.kyc_rejection_reason AS "kycRejectionReason",
              dp.is_online AS "isOnline", dp.total_trips AS "totalTrips",
              dp.rating_avg::float AS "ratingAvg",
              dp.wallet_balance::float AS "walletBalance",
              dp.billing_model AS "billingModel",
              dp.commission_due::float AS "commissionDue",
              dp.credit_limit::float AS "creditLimit",
              dp.subscription_expires_at AS "subscriptionExpiresAt",
              COALESCE(
                json_agg(
                  json_build_object(
                    'id', v.id,
                    'regNumber', v.reg_number,
                    'model', v.model,
                    'categoryName', vc.name,
                    'isVerified', v.is_verified
                  )
                ) FILTER (WHERE v.id IS NOT NULL),
                '[]'
              ) AS vehicles
       FROM users u
       JOIN driver_profiles dp ON dp.user_id = u.id
       LEFT JOIN vehicles v ON v.driver_id = u.id
       LEFT JOIN vehicle_categories vc ON vc.id = v.category_id
       WHERE u.role = 'DRIVER'
       GROUP BY u.id, dp.user_id
       ORDER BY dp.kyc_status ASC, u.created_at DESC`
    );
    res.json({ drivers: result.rows });
  } catch (err) {
    next(err);
  }
});

// Approve or reject driver KYC — Admin selects Billing Model (COMMISSION or SUBSCRIPTION) on approval
router.patch('/drivers/:driverId/kyc', async (req, res, next) => {
  try {
    const body = z
      .object({
        status: z.enum(['APPROVED', 'REJECTED']),
        reason: z.string().optional(),
        billingModel: z.enum(['COMMISSION', 'SUBSCRIPTION']).optional(),
        creditLimit: z.number().min(100).max(50000).optional(),
        subscriptionDays: z.number().min(1).max(365).optional(),
        subscriptionFee: z.number().min(0).optional(),
      })
      .parse(req.body);

    const driverId = req.params.driverId;

    if (body.status === 'APPROVED') {
      const model = body.billingModel ?? 'COMMISSION';
      const limit = body.creditLimit ?? 500;
      const days = body.subscriptionDays ?? 7;

      if (model === 'SUBSCRIPTION') {
        await pool.query(
          `UPDATE driver_profiles
           SET kyc_status = 'APPROVED',
               kyc_rejection_reason = NULL,
               billing_model = 'SUBSCRIPTION',
               subscription_expires_at = NOW() + ($2 || ' days')::interval,
               updated_at = NOW()
           WHERE user_id = $1`,
          [driverId, String(days)]
        );
        if ((body.subscriptionFee ?? 0) > 0) {
          await pool.query(
            `INSERT INTO transactions (user_id, type, amount, note)
             VALUES ($1, 'SUBSCRIPTION_FEE', $2, $3)`,
            [driverId, body.subscriptionFee, `Initial ${days}-day pass on KYC approval`]
          );
        }
      } else {
        await pool.query(
          `UPDATE driver_profiles
           SET kyc_status = 'APPROVED',
               kyc_rejection_reason = NULL,
               billing_model = 'COMMISSION',
               credit_limit = $2,
               updated_at = NOW()
           WHERE user_id = $1`,
          [driverId, limit]
        );
      }

      await pool.query(`UPDATE vehicles SET is_verified = TRUE WHERE driver_id = $1`, [driverId]);
    } else {
      await pool.query(
        `UPDATE driver_profiles
         SET kyc_status = 'REJECTED',
             kyc_rejection_reason = $2,
             is_online = FALSE,
             updated_at = NOW()
         WHERE user_id = $1`,
        [driverId, body.reason ?? 'Documents rejected']
      );
      await pool.query(`UPDATE vehicles SET is_verified = FALSE WHERE driver_id = $1`, [driverId]);
      await setDriverOfflineInRedis(driverId).catch(() => null);
      try {
        getIO().in(`user:${driverId}`).disconnectSockets(true);
      } catch {
        // Non-blocking
      }
    }

    res.json({ ok: true, status: body.status });
  } catch (err) {
    next(err);
  }
});

// Admin records commission collected from a COMMISSION-model driver (UPI UTR / Cash)
router.post('/drivers/:driverId/collect-commission', async (req, res, next) => {
  try {
    const body = z
      .object({
        amount: z.number().positive(),
        paymentRef: z.string().min(2).max(120).default('CASH'),
      })
      .parse(req.body);

    const driverId = req.params.driverId;
    // Balance and ledger change together; the row lock stops a double-click collecting twice
    const remainingDue = await withTransaction(async (client) => {
      const fail = (status: number, message: string) =>
        Object.assign(new Error(message), { status });

      const prof = await client.query(
        `SELECT commission_due::float AS due FROM driver_profiles WHERE user_id = $1 FOR UPDATE`,
        [driverId]
      );
      if (!prof.rows[0]) throw fail(404, 'Driver not found');

      const due = Number(prof.rows[0].due);
      if (body.amount > due) {
        throw fail(
          400,
          due > 0
            ? `Amount ₹${body.amount} is more than the ₹${due} commission due.`
            : 'This driver has no commission due.'
        );
      }

      const upd = await client.query(
        `UPDATE driver_profiles
         SET commission_due = commission_due - $2, updated_at = NOW()
         WHERE user_id = $1
         RETURNING commission_due::float AS due`,
        [driverId, body.amount]
      );
      await client.query(
        `INSERT INTO transactions (user_id, type, amount, note)
         VALUES ($1, 'COMMISSION_SETTLEMENT', $2, $3)`,
        [driverId, body.amount, `Commission collected (${body.paymentRef})`]
      );
      return Number(upd.rows[0].due);
    });

    res.json({ ok: true, collected: body.amount, remainingDue });
  } catch (err) {
    next(err);
  }
});

// Admin activates or renews a SUBSCRIPTION pass (0% commission) for a driver
router.post('/drivers/:driverId/activate-subscription', async (req, res, next) => {
  try {
    const body = z
      .object({
        days: z.number().min(1).max(365),
        amount: z.number().min(0),
        paymentRef: z.string().min(2).max(120).default('UPI/CASH'),
      })
      .parse(req.body);

    const driverId = req.params.driverId;
    // Pass and payment record are saved together or not at all
    await withTransaction(async (client) => {
      const upd = await client.query(
        `UPDATE driver_profiles
         SET billing_model = 'SUBSCRIPTION',
             subscription_expires_at = GREATEST(COALESCE(subscription_expires_at, NOW()), NOW()) + ($2 || ' days')::interval,
             updated_at = NOW()
         WHERE user_id = $1`,
        [driverId, String(body.days)]
      );
      if (!upd.rowCount) throw Object.assign(new Error('Driver not found'), { status: 404 });
      await client.query(
        `INSERT INTO transactions (user_id, type, amount, note)
         VALUES ($1, 'SUBSCRIPTION_FEE', $2, $3)`,
        [driverId, body.amount, `${body.days}-day pass (${body.paymentRef})`]
      );
    });

    res.json({ ok: true, daysAdded: body.days });
  } catch (err) {
    next(err);
  }
});

// Admin collections ledger & summary
router.get('/collections', async (_req, res, next) => {
  try {
    const [dues, collected, ledger] = await Promise.all([
      pool.query(
        `SELECT COALESCE(SUM(commission_due), 0)::float AS "totalPendingDue" FROM driver_profiles`
      ),
      pool.query(
        `SELECT COALESCE(SUM(amount) FILTER (WHERE type = 'COMMISSION_SETTLEMENT'), 0)::float AS "commissionCollected",
                COALESCE(SUM(amount) FILTER (WHERE type = 'SUBSCRIPTION_FEE'), 0)::float AS "subscriptionCollected"
         FROM transactions`
      ),
      pool.query(
        `SELECT t.id, t.type, t.amount::float, t.note, t.created_at AS "createdAt",
                u.name AS "driverName", u.phone AS "driverPhone"
         FROM transactions t
         JOIN users u ON u.id = t.user_id
         WHERE t.type IN ('COMMISSION_SETTLEMENT', 'SUBSCRIPTION_FEE')
         ORDER BY t.created_at DESC
         LIMIT 50`
      ),
    ]);

    res.json({
      totalPendingDue: dues.rows[0].totalPendingDue,
      commissionCollected: collected.rows[0].commissionCollected,
      subscriptionCollected: collected.rows[0].subscriptionCollected,
      ledger: ledger.rows,
    });
  } catch (err) {
    next(err);
  }
});

// List all bookings (Instant + Scheduled)
router.get('/bookings', async (_req, res, next) => {
  try {
    const result = await pool.query(
      `SELECT b.id, b.booking_mode AS "bookingMode", b.status,
              b.is_scheduled AS "isScheduled", b.scheduled_at AS "scheduledAt",
              b.pickup_address AS "pickupAddress", b.drop_address AS "dropAddress",
              b.estimated_fare::float AS "estimatedFare", b.final_fare::float AS "finalFare",
              b.commission_amount::float AS "commissionAmount",
              b.work_minutes AS "workMinutes", b.distance_km::float AS "distanceKm",
              b.start_otp AS "startOtp", b.payment_status AS "paymentStatus",
              b.created_at AS "createdAt",
              vc.name AS "categoryName", vc.id AS "categoryId",
              cu.name AS "customerName", cu.phone AS "customerPhone",
              du.name AS "driverName", du.phone AS "driverPhone"
       FROM bookings b
       JOIN vehicle_categories vc ON vc.id = b.category_id
       JOIN users cu ON cu.id = b.customer_id
       LEFT JOIN users du ON du.id = b.driver_id
       ORDER BY b.created_at DESC
       LIMIT 100`
    );
    res.json({ bookings: result.rows });
  } catch (err) {
    next(err);
  }
});

// Dedicated Pre-Bookings list for Admin
router.get('/prebookings', async (_req, res, next) => {
  try {
    const result = await pool.query(
      `SELECT b.id, b.booking_mode AS "bookingMode", b.status,
              b.is_scheduled AS "isScheduled", b.scheduled_at AS "scheduledAt",
              b.pickup_address AS "pickupAddress", b.drop_address AS "dropAddress",
              b.estimated_hours::float AS "estimatedHours", b.work_notes AS "workNotes",
              b.estimated_fare::float AS "estimatedFare", b.final_fare::float AS "finalFare",
              b.start_otp AS "startOtp", b.created_at AS "createdAt",
              vc.name AS "categoryName", vc.id AS "categoryId",
              cu.name AS "customerName", cu.phone AS "customerPhone",
              du.id AS "driverId", du.name AS "driverName", du.phone AS "driverPhone"
       FROM bookings b
       JOIN vehicle_categories vc ON vc.id = b.category_id
       JOIN users cu ON cu.id = b.customer_id
       LEFT JOIN users du ON du.id = b.driver_id
       WHERE b.is_scheduled = TRUE
       -- Open pre-bookings first (soonest on top), then finished ones (newest on top)
       ORDER BY (b.status IN ('COMPLETED', 'PAID', 'CANCELLED_BY_CUSTOMER', 'CANCELLED_BY_DRIVER', 'EXPIRED')) ASC,
                CASE WHEN b.status NOT IN ('COMPLETED', 'PAID', 'CANCELLED_BY_CUSTOMER', 'CANCELLED_BY_DRIVER', 'EXPIRED')
                     THEN b.scheduled_at END ASC,
                b.scheduled_at DESC
       LIMIT 300`
    );
    res.json({ prebookings: result.rows });
  } catch (err) {
    next(err);
  }
});

// Admin manually assigns an approved driver to a Pre-Booking
router.post('/prebookings/:id/assign', async (req, res, next) => {
  try {
    const { driverId } = z.object({ driverId: z.string().uuid() }).parse(req.body);
    const bookingRes = await pool.query(
      `SELECT id, customer_id, driver_id AS previous_driver_id, category_id, status
       FROM bookings
       WHERE id = $1 AND is_scheduled = TRUE`,
      [req.params.id]
    );
    const booking = bookingRes.rows[0];
    if (!booking) {
      res.status(404).json({ error: 'Pre-booking not found' });
      return;
    }
    if (!['SCHEDULED', 'SEARCHING', 'DRIVER_ASSIGNED'].includes(booking.status)) {
      res.status(400).json({
        error: `Cannot assign driver to a pre-booking in status ${booking.status}`,
      });
      return;
    }

    const drvRes = await pool.query(
      `SELECT u.is_active, dp.kyc_status
       FROM users u
       JOIN driver_profiles dp ON dp.user_id = u.id
       WHERE u.id = $1 AND u.role = 'DRIVER'`,
      [driverId]
    );
    const drv = drvRes.rows[0];
    if (!drv || !drv.is_active || drv.kyc_status !== 'APPROVED') {
      res.status(400).json({ error: 'Selected driver must be active and KYC-approved' });
      return;
    }

    const vehRes = await pool.query(
      `SELECT id FROM vehicles
       WHERE driver_id = $1 AND category_id = $2 AND is_active = TRUE AND is_verified = TRUE
       LIMIT 1`,
      [driverId, booking.category_id]
    );
    if (!vehRes.rows[0]) {
      res.status(400).json({
        error: 'Selected driver does not have a verified, active vehicle matching this pre-booking category',
      });
      return;
    }
    const vehicleId = vehRes.rows[0].id;

    const updRes = await pool.query(
      `UPDATE bookings
       SET driver_id = $1,
           vehicle_id = $2,
           status = 'DRIVER_ASSIGNED',
           reminder_sent_at = NULL,
           updated_at = NOW()
       WHERE id = $3 AND status IN ('SCHEDULED', 'SEARCHING', 'DRIVER_ASSIGNED')
       RETURNING id`,
      [driverId, vehicleId, booking.id]
    );
    if (updRes.rows.length === 0) {
      res.status(409).json({
        error: 'Pre-booking status changed (for example, cancelled by customer) before assignment could complete',
      });
      return;
    }

    // Immediately notify BOTH the assigned driver AND the customer (Socket.IO + free FCM push)
    const infoRes = await pool.query(
      `SELECT b.id, b.customer_id, b.scheduled_at, b.pickup_address, b.start_otp, vc.name AS category_name,
              du.name AS driver_name, du.phone AS driver_phone, du.fcm_token AS driver_fcm_token,
              cu.name AS customer_name, cu.phone AS customer_phone, cu.fcm_token AS customer_fcm_token,
              v.reg_number AS vehicle_reg_number
       FROM bookings b
       JOIN vehicle_categories vc ON vc.id = b.category_id
       JOIN users du ON du.id = b.driver_id
       JOIN users cu ON cu.id = b.customer_id
       LEFT JOIN vehicles v ON v.id = b.vehicle_id
       WHERE b.id = $1`,
      [booking.id]
    );
    const info = infoRes.rows[0];
    if (info) {
      const when = info.scheduled_at
        ? new Date(info.scheduled_at).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })
        : 'Scheduled';
      const title = `New Pre-Booking Assigned (${info.category_name})`;
      const body = `Scheduled for ${when} at ${info.pickup_address} (${info.customer_name})`;

      if (info.driver_fcm_token) {
        void sendPushNotification({
          fcmToken: info.driver_fcm_token,
          title,
          body,
          data: { type: 'PREBOOKING_ASSIGNED', bookingId: info.id },
        });
      }

      if (info.customer_fcm_token) {
        void sendPushNotification({
          fcmToken: info.customer_fcm_token,
          title: `🚗 Driver Assigned for Your ${info.category_name} Pre-Booking`,
          body: `${info.driver_name} (${info.vehicle_reg_number || info.category_name}) is assigned for ${when}.`,
          data: { type: 'DRIVER_ASSIGNED', bookingId: info.id },
        });
      }

      // Notify previous driver if Admin reassigned this pre-booking away from them
      if (booking.previous_driver_id && booking.previous_driver_id !== driverId) {
        const prevDrvRes = await pool.query(`SELECT fcm_token FROM users WHERE id = $1`, [
          booking.previous_driver_id,
        ]);
        const reassignTitle = `🔄 Pre-Booking Reassigned (${info.category_name})`;
        const reassignBody = `Your scheduled pickup at ${info.pickup_address} (${when}) has been reassigned by BookAWheel Admin.`;
        if (prevDrvRes.rows[0]?.fcm_token) {
          void sendPushNotification({
            fcmToken: prevDrvRes.rows[0].fcm_token,
            title: reassignTitle,
            body: reassignBody,
            data: { type: 'PREBOOKING_UNASSIGNED', bookingId: info.id },
          });
        }
        try {
          getIO().to(`user:${booking.previous_driver_id}`).emit('booking:prebooking_unassigned', {
            bookingId: info.id,
            title: reassignTitle,
            body: reassignBody,
          });
          // Evict reassigned driver from the booking's live room so they no longer receive updates or customer PII
          getIO().in(`user:${booking.previous_driver_id}`).socketsLeave(`booking:${info.id}`);
        } catch {
          // Ignore if Socket.IO not initialized
        }
      }

      try {
        const io = getIO();
        const fullBooking = await getBookingById(info.id);
        io.to(`user:${driverId}`).emit('booking:prebooking_assigned', {
          bookingId: info.id,
          title,
          body,
          scheduledAt: info.scheduled_at,
        });
        if (fullBooking) {
          io.to(`booking:${info.id}`).emit('booking:updated', formatBookingRow(fullBooking, false));
          io.to(`user:${info.customer_id}`).emit('booking:updated', formatBookingRow(fullBooking, true));
        }
      } catch {
        // Ignore if Socket.IO not initialized
      }
    }

    res.json({ ok: true, assignedDriverId: driverId });
  } catch (err) {
    next(err);
  }
});

// Manually trigger 30-min pre-booking reminders (also runs automatically every 60s)
router.post('/prebookings/run-reminders', async (_req, res, next) => {
  try {
    const result = await processPrebookingReminders();
    res.json(result);
  } catch (err) {
    next(err);
  }
});

// List ALL vehicle categories (including inactive) for Admin management
router.get('/categories', async (_req, res, next) => {
  try {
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
       ORDER BY vehicle_group DESC, sort_order ASC, name ASC`
    );
    res.json({ categories: result.rows });
  } catch (err) {
    next(err);
  }
});

// Create a brand-new vehicle category (Passenger or Non-Passenger) from Admin Panel
const createCategorySchema = z.object({
  name: z.string().min(2).max(100),
  slug: z.string().min(2).max(60).optional(),
  vehicleGroup: z.enum(['PASSENGER', 'NON_PASSENGER']),
  capacityLabel: z.string().max(60).default(''),
  bookingMode: z.enum(['POINT_TO_POINT', 'PACKAGE', 'HOURLY_SITE']),
  baseFare: z.number().min(0).default(0),
  perKmRate: z.number().min(0).default(0),
  perMinRate: z.number().min(0).default(1),
  perHourRate: z.number().min(0).default(0),
  minHours: z.number().min(0.5).default(1),
  mobilizationFee: z.number().min(0).default(0),
  commissionPct: z.number().min(0).max(50).default(10),
  description: z.string().max(300).default(''),
});

router.post('/categories', async (req, res, next) => {
  try {
    const body = createCategorySchema.parse(req.body);
    const slug = (body.slug || body.name)
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '');

    const result = await pool.query(
      `INSERT INTO vehicle_categories
       (slug, name, vehicle_group, capacity_label, booking_mode, base_fare, per_km_rate, per_min_rate, per_hour_rate, min_hours, mobilization_fee, commission_pct, description)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)
       RETURNING *`,
      [
        slug,
        body.name,
        body.vehicleGroup,
        body.capacityLabel,
        body.bookingMode,
        body.baseFare,
        body.perKmRate,
        body.perMinRate,
        body.perHourRate,
        body.minHours,
        body.mobilizationFee,
        body.commissionPct,
        body.description,
      ]
    );
    res.status(201).json({ category: result.rows[0] });
  } catch (err) {
    next(err);
  }
});

// Update category pricing & active toggle
const updateCategorySchema = z.object({
  vehicleGroup: z.enum(['PASSENGER', 'NON_PASSENGER']).optional(),
  capacityLabel: z.string().max(60).optional(),
  baseFare: z.number().min(0).optional(),
  perKmRate: z.number().min(0).optional(),
  perMinRate: z.number().min(0).optional(),
  perHourRate: z.number().min(0).optional(),
  minHours: z.number().min(0.5).optional(),
  mobilizationFee: z.number().min(0).optional(),
  commissionPct: z.number().min(0).max(50).optional(),
  isActive: z.boolean().optional(),
});

router.patch('/categories/:id', async (req, res, next) => {
  try {
    const body = updateCategorySchema.parse(req.body);
    const result = await pool.query(
      `UPDATE vehicle_categories
       SET vehicle_group = COALESCE($2, vehicle_group),
           capacity_label = COALESCE($3, capacity_label),
           base_fare = COALESCE($4, base_fare),
           per_km_rate = COALESCE($5, per_km_rate),
           per_min_rate = COALESCE($6, per_min_rate),
           per_hour_rate = COALESCE($7, per_hour_rate),
           min_hours = COALESCE($8, min_hours),
           mobilization_fee = COALESCE($9, mobilization_fee),
           commission_pct = COALESCE($10, commission_pct),
           is_active = COALESCE($11, is_active)
       WHERE id = $1
       RETURNING *`,
      [
        req.params.id,
        body.vehicleGroup ?? null,
        body.capacityLabel ?? null,
        body.baseFare ?? null,
        body.perKmRate ?? null,
        body.perMinRate ?? null,
        body.perHourRate ?? null,
        body.minHours ?? null,
        body.mobilizationFee ?? null,
        body.commissionPct ?? null,
        body.isActive ?? null,
      ]
    );
    if (!result.rows[0]) {
      res.status(404).json({ error: 'Category not found' });
      return;
    }
    res.json({ category: result.rows[0] });
  } catch (err) {
    next(err);
  }
});

// Admin: View full Driver profile, 15-min presigned S3 KYC photos (Selfie/License/RC), & Trip History
router.get('/drivers/:id', async (req, res, next) => {
  try {
    const driverId = req.params.id;
    const dRes = await pool.query(
      `SELECT u.id, u.name, u.phone, u.email, u.is_active AS "isActive", u.created_at AS "createdAt",
              dp.license_no AS "licenseNo", dp.license_doc_url AS "licenseDocUrl",
              dp.selfie_url AS "selfieUrl", dp.is_acting_driver AS "isActingDriver",
              dp.transmission_skills AS "transmissionSkills",
              dp.kyc_status AS "kycStatus", dp.is_online AS "isOnline",
              dp.rating_avg::float AS "ratingAvg", dp.total_trips AS "totalTrips",
              dp.billing_model AS "billingModel", dp.commission_due::float AS "commissionDue",
              dp.credit_limit::float AS "creditLimit", dp.subscription_expires_at AS "subscriptionExpiresAt",
              v.id AS "vehicleId", v.category_id AS "categoryId", v.reg_number AS "regNumber",
              v.model AS "vehicleModel", v.rc_doc_url AS "rcDocUrl", v.insurance_doc_url AS "insuranceDocUrl",
              vc.name AS "categoryName"
       FROM users u
       JOIN driver_profiles dp ON dp.user_id = u.id
       LEFT JOIN vehicles v ON v.driver_id = u.id
       LEFT JOIN vehicle_categories vc ON vc.id = v.category_id
       WHERE u.id = $1 AND u.role = 'DRIVER'
       LIMIT 1`,
      [driverId]
    );
    if (!dRes.rows[0]) {
      res.status(404).json({ error: 'Driver not found' });
      return;
    }
    const driver = dRes.rows[0];
    const [selfieUrl, licenseDocUrl, rcDocUrl, insuranceDocUrl, histRes] = await Promise.all([
      signKycUrl(driver.selfieUrl),
      signKycUrl(driver.licenseDocUrl),
      signKycUrl(driver.rcDocUrl),
      signKycUrl(driver.insuranceDocUrl),
      pool.query(
        `SELECT b.id, b.status, b.booking_mode AS "bookingMode",
                b.pickup_address AS "pickupAddress", b.drop_address AS "dropAddress",
                b.work_notes AS "workNotes",
                b.estimated_fare::float AS "estimatedFare",
                b.final_fare::float AS "finalFare",
                b.commission_amount::float AS "commissionAmount",
                b.driver_earning::float AS "driverEarning",
                b.payment_method AS "paymentMethod", b.payment_status AS "paymentStatus",
                b.created_at AS "createdAt", b.completed_at AS "completedAt",
                vc.name AS "categoryName", cu.name AS "customerName", cu.phone AS "customerPhone",
                r.score AS "ratingScore", r.comment AS "ratingComment"
         FROM bookings b
         JOIN vehicle_categories vc ON vc.id = b.category_id
         JOIN users cu ON cu.id = b.customer_id
         LEFT JOIN ratings r ON r.booking_id = b.id
         WHERE b.driver_id = $1
         ORDER BY b.created_at DESC
         LIMIT 50`,
        [driverId]
      ),
    ]);

    res.json({
      driver: {
        ...driver,
        selfieUrl,
        licenseDocUrl,
        rcDocUrl,
        insuranceDocUrl,
      },
      history: histRes.rows,
    });
  } catch (err) {
    next(err);
  }
});

// Admin: Edit Driver & Vehicle details
router.patch('/drivers/:id', async (req, res, next) => {
  try {
    const driverId = req.params.id;
    const body = z
      .object({
        name: z.string().min(2).max(100).optional(),
        phone: z.string().min(10).max(15).optional(),
        email: z.string().email().nullable().optional(),
        isActive: z.boolean().optional(),
        licenseNo: z.string().max(60).optional(),
        isActingDriver: z.boolean().optional(),
        transmissionSkills: z.string().max(40).optional(),
        kycStatus: z.enum(['PENDING', 'APPROVED', 'REJECTED']).optional(),
        billingModel: z.enum(['COMMISSION', 'SUBSCRIPTION']).optional(),
        creditLimit: z.number().min(0).optional(),
        regNumber: z.string().max(40).optional(),
        vehicleModel: z.string().max(100).optional(),
        categoryId: z.string().uuid().optional(),
      })
      .parse(req.body);

    await pool.query(
      `UPDATE users
       SET name = COALESCE($2, name),
           phone = COALESCE($3, phone),
           email = CASE WHEN $4::text IS NOT NULL THEN $4 ELSE email END,
           is_active = COALESCE($5, is_active),
           updated_at = NOW()
       WHERE id = $1 AND role = 'DRIVER'`,
      [driverId, body.name ?? null, body.phone ?? null, body.email ?? null, body.isActive ?? null]
    );

    await pool.query(
      `UPDATE driver_profiles
       SET license_no = COALESCE($2, license_no),
           is_acting_driver = COALESCE($3, is_acting_driver),
           transmission_skills = COALESCE($4, transmission_skills),
           kyc_status = COALESCE($5, kyc_status),
           billing_model = COALESCE($6, billing_model),
           credit_limit = COALESCE($7, credit_limit),
           updated_at = NOW()
       WHERE user_id = $1`,
      [
        driverId,
        body.licenseNo ?? null,
        body.isActingDriver ?? null,
        body.transmissionSkills ?? null,
        body.kycStatus ?? null,
        body.billingModel ?? null,
        body.creditLimit ?? null,
      ]
    );

    if (body.regNumber || body.vehicleModel || body.categoryId || body.kycStatus) {
      await pool.query(
        `UPDATE vehicles
         SET reg_number = COALESCE($2, reg_number),
             model = COALESCE($3, model),
             category_id = COALESCE($4, category_id),
             is_verified = CASE WHEN $5 = 'APPROVED' THEN TRUE WHEN $5 = 'REJECTED' THEN FALSE ELSE is_verified END
         WHERE driver_id = $1`,
        [
          driverId,
          body.regNumber ? body.regNumber.trim().toUpperCase() : null,
          body.vehicleModel ?? null,
          body.categoryId ?? null,
          body.kycStatus ?? null,
        ]
      );
    }

    if (body.isActive === false || body.kycStatus === 'REJECTED') {
      await pool.query(`UPDATE driver_profiles SET is_online = FALSE WHERE user_id = $1`, [driverId]);
      await setDriverOfflineInRedis(driverId).catch(() => null);
      try {
        getIO().in(`user:${driverId}`).disconnectSockets(true);
      } catch {
        // Non-blocking
      }
    }

    res.json({ ok: true, message: 'Driver details updated successfully' });
  } catch (err) {
    next(err);
  }
});

// Admin Rescue: Reset a locked/failed Start-Ride OTP (generates fresh 4-digit OTP & resets otp_attempts = 0)
router.post('/bookings/:id/reset-otp', async (req, res, next) => {
  try {
    const newOtp = String(crypto.randomInt(1000, 9999));
    const upd = await pool.query(
      `UPDATE bookings
       SET start_otp = $2, otp_attempts = 0, updated_at = NOW()
       WHERE id = $1
         AND status IN ('SCHEDULED', 'SEARCHING', 'DRIVER_ASSIGNED', 'DRIVER_ARRIVED')
       RETURNING id, customer_id, driver_id`,
      [req.params.id, newOtp]
    );
    if (!upd.rows[0]) {
      res.status(400).json({ error: 'Booking not found or already started/closed' });
      return;
    }
    const row = upd.rows[0];
    try {
      const fullBooking = await getBookingById(row.id);
      if (fullBooking) {
        getIO().to(`user:${row.customer_id}`).emit('booking:updated', formatBookingRow(fullBooking, true));
      }
    } catch {
      // Non-blocking
    }
    res.json({ ok: true, bookingId: row.id, startOtp: newOtp });
  } catch (err) {
    next(err);
  }
});

// Admin Rescue: Force-cancel any stuck non-final booking & notify both customer and driver
router.post('/bookings/:id/force-cancel', async (req, res, next) => {
  try {
    const reason = (req.body?.reason as string | undefined) || 'Cancelled by BookAWheel Admin';
    const upd = await pool.query(
      `UPDATE bookings
       SET status = 'CANCELLED_BY_CUSTOMER',
           cancel_reason = $2,
           updated_at = NOW()
       WHERE id = $1
         AND status IN ('SCHEDULED', 'SEARCHING', 'DRIVER_ASSIGNED', 'DRIVER_ARRIVED', 'IN_PROGRESS', 'PAUSED')
       RETURNING id, customer_id, driver_id, pickup_address`,
      [req.params.id, reason]
    );
    if (!upd.rows[0]) {
      res.status(400).json({ error: 'Booking not found or already completed/cancelled' });
      return;
    }
    const row = upd.rows[0];
    try {
      const io = getIO();
      const fullBooking = await getBookingById(row.id);
      if (fullBooking) {
        io.to(`user:${row.customer_id}`).emit('booking:updated', formatBookingRow(fullBooking, true));
        if (row.driver_id) {
          io.to(`booking:${row.id}`)
            .to(`user:${row.driver_id}`)
            .emit('booking:updated', formatBookingRow(fullBooking, false));
        } else {
          io.to(`booking:${row.id}`).emit('booking:updated', formatBookingRow(fullBooking, false));
        }
      }
    } catch {
      // Non-blocking
    }
    const ids = [row.customer_id, ...(row.driver_id ? [row.driver_id] : [])];
    const tokens = await pool.query(
      `SELECT fcm_token FROM users WHERE id = ANY($1::uuid[]) AND fcm_token IS NOT NULL`,
      [ids]
    );
    for (const t of tokens.rows) {
      void sendPushNotification({
        fcmToken: t.fcm_token,
        title: '❌ Booking Cancelled by Support',
        body: `Booking for ${row.pickup_address} was closed by BookAWheel Admin (${reason}).`,
        data: { bookingId: row.id, type: 'BOOKING_CANCELLED' },
      });
    }
    res.json({ ok: true, bookingId: row.id, status: 'CANCELLED_BY_CUSTOMER' });
  } catch (err) {
    next(err);
  }
});

// Admin Rescue: Force-close a stuck IN_PROGRESS / PAUSED / COMPLETED ride to PAID (with full commission & ledger settlement)
router.post('/bookings/:id/force-complete', async (req, res, next) => {
  try {
    const body = z
      .object({
        finalFare: z.number().min(0).max(500000).optional(),
      })
      .parse(req.body || {});

    const settled = await withTransaction(async (client) => {
      const lockRes = await client.query(
        `SELECT b.*, vc.commission_pct
         FROM bookings b
         JOIN vehicle_categories vc ON vc.id = b.category_id
         WHERE b.id = $1
         FOR UPDATE OF b`,
        [req.params.id]
      );
      const b = lockRes.rows[0];
      if (!b || !['IN_PROGRESS', 'PAUSED', 'COMPLETED'].includes(b.status)) {
        const err = new Error(
          'Only IN_PROGRESS, PAUSED, or COMPLETED bookings can be force-closed'
        ) as Error & { status?: number };
        err.status = 400;
        throw err;
      }

      const finalFare = Math.round(Number(body.finalFare ?? b.final_fare ?? b.estimated_fare ?? 0));
      let isSubscription = false;
      if (b.driver_id) {
        const profRes = await client.query(
          `SELECT billing_model FROM driver_profiles WHERE user_id = $1 FOR UPDATE`,
          [b.driver_id]
        );
        isSubscription = profRes.rows[0]?.billing_model === 'SUBSCRIPTION';
      }

      const finalCommission = isSubscription
        ? 0
        : Math.round((finalFare * Number(b.commission_pct ?? 0)) / 100);
      const finalDriverEarning = finalFare - finalCommission;

      await client.query(
        `UPDATE bookings
         SET status = 'PAID',
             payment_status = 'PAID',
             final_fare = $2,
             commission_amount = $3,
             driver_earning = $4,
             completed_at = COALESCE(completed_at, NOW()),
             updated_at = NOW()
         WHERE id = $1`,
        [b.id, finalFare, finalCommission, finalDriverEarning]
      );

      if (b.driver_id) {
        if (b.status !== 'COMPLETED') {
          // First-time settlement (was IN_PROGRESS or PAUSED): record trip + earning + commission due
          await client.query(
            `UPDATE driver_profiles
             SET total_trips = total_trips + 1,
                 wallet_balance = wallet_balance + $2,
                 commission_due = commission_due + $3,
                 updated_at = NOW()
             WHERE user_id = $1`,
            [b.driver_id, finalDriverEarning, finalCommission]
          );
          await client.query(
            `INSERT INTO transactions (booking_id, user_id, type, amount, note)
             VALUES ($1, $2, 'TRIP_EARNING', $3, 'Admin force-closed booking earning')`,
            [b.id, b.driver_id, finalDriverEarning]
          );
          if (finalCommission > 0) {
            await client.query(
              `INSERT INTO transactions (booking_id, user_id, type, amount, note)
               VALUES ($1, $2, 'COMMISSION_DEBIT', $3, 'Platform commission due (admin force-close)')`,
              [b.id, b.driver_id, -finalCommission]
            );
          }
        } else {
          // Already COMPLETED: only apply delta if Admin adjusted finalFare (never double-charge!)
          const oldCommission = Number(b.commission_amount ?? 0);
          const oldEarning = Number(b.driver_earning ?? 0);
          const deltaCommission = finalCommission - oldCommission;
          const deltaEarning = finalDriverEarning - oldEarning;

          if (deltaCommission !== 0 || deltaEarning !== 0) {
            await client.query(
              `UPDATE driver_profiles
               SET wallet_balance = wallet_balance + $2,
                   commission_due = commission_due + $3,
                   updated_at = NOW()
               WHERE user_id = $1`,
              [b.driver_id, deltaEarning, deltaCommission]
            );
            if (deltaEarning !== 0) {
              await client.query(
                `INSERT INTO transactions (booking_id, user_id, type, amount, note)
                 VALUES ($1, $2, 'TRIP_EARNING', $3, 'Admin fare adjustment on completed booking')`,
                [b.id, b.driver_id, deltaEarning]
              );
            }
            if (deltaCommission !== 0) {
              await client.query(
                `INSERT INTO transactions (booking_id, user_id, type, amount, note)
                 VALUES ($1, $2, 'COMMISSION_DEBIT', $3, 'Platform commission adjustment (admin force-close)')`,
                [b.id, b.driver_id, -deltaCommission]
              );
            }
          }
        }
      }

      return {
        id: b.id,
        customerId: b.customer_id,
        driverId: b.driver_id,
        finalFare,
        commissionAmount: finalCommission,
        driverEarning: finalDriverEarning,
      };
    });

    try {
      const io = getIO();
      const fullBooking = await getBookingById(settled.id);
      if (fullBooking) {
        io.to(`user:${settled.customerId}`).emit('booking:updated', formatBookingRow(fullBooking, true));
        if (settled.driverId) {
          io.to(`booking:${settled.id}`)
            .to(`user:${settled.driverId}`)
            .emit('booking:updated', formatBookingRow(fullBooking, false));
        } else {
          io.to(`booking:${settled.id}`).emit('booking:updated', formatBookingRow(fullBooking, false));
        }
      }
    } catch {
      // Non-blocking
    }

    res.json({
      ok: true,
      bookingId: settled.id,
      status: 'PAID',
      finalFare: settled.finalFare,
      commissionAmount: settled.commissionAmount,
      driverEarning: settled.driverEarning,
    });
  } catch (err) {
    next(err);
  }
});

// Admin Support: Reset Forgotten PIN for any Customer or Driver (normalizes +91/0, invalidates old sessions)
router.post('/users/reset-pin-by-phone', async (req, res, next) => {
  try {
    const body = z
      .object({
        phone: z.string().min(10).max(20),
        newPin: z.string().min(4).max(32),
      })
      .parse(req.body);

    const normalizedPhone = normalizeIndianPhone(body.phone);
    if (!isValidIndianPhone(normalizedPhone)) {
      res.status(400).json({ error: 'Please enter a valid 10-digit mobile number' });
      return;
    }
    if (isWeakPin(body.newPin)) {
      res.status(400).json({ error: WEAK_PIN_MESSAGE });
      return;
    }

    const hash = await bcrypt.hash(body.newPin.trim(), 10);
    const upd = await pool.query(
      `UPDATE users
       SET password_hash = $2,
           token_version = token_version + 1,
           updated_at = NOW()
       WHERE (phone = $1 OR regexp_replace(phone, '^(\\+?91|0)', '') = $1)
         AND role IN ('CUSTOMER', 'DRIVER')
         AND is_active = TRUE
       RETURNING id, name, phone, role`,
      [normalizedPhone, hash]
    );
    if (!upd.rows[0]) {
      res.status(404).json({ error: 'Active Customer or Driver with that phone number not found' });
      return;
    }
    await clearLoginAttempts(normalizedPhone);
    try {
      getIO().in(`user:${upd.rows[0].id}`).disconnectSockets(true);
    } catch {
      // Non-blocking
    }
    res.json({ ok: true, user: upd.rows[0], message: 'PIN reset successfully and old sessions logged out' });
  } catch (err) {
    next(err);
  }
});

// Live AWS Monthly Budget & Spend Alert status (refreshed hourly via free AWS Budgets API)
router.get('/aws-budget', async (_req, res) => {
  try {
    const budgetPath = '/tmp/aws-budget.json';
    if (!fs.existsSync(budgetPath)) {
      res.json({
        configured: true,
        budgetName: 'BookAWheel-Monthly-20USD',
        limitUsd: 20,
        actualUsd: 0,
        forecastedUsd: 0,
        percentUsed: 0,
        isWarning: false,
        isExceeded: false,
        updatedAt: null,
      });
      return;
    }
    const raw = JSON.parse(fs.readFileSync(budgetPath, 'utf-8')) as {
      Budget?: {
        BudgetName?: string;
        BudgetLimit?: { Amount?: string };
        CalculatedSpend?: {
          ActualSpend?: { Amount?: string };
          ForecastedSpend?: { Amount?: string };
        };
      };
      updatedAt?: string;
    };
    const b = raw.Budget;
    const limitUsd = Number(b?.BudgetLimit?.Amount || 20);
    const actualUsd = Number(b?.CalculatedSpend?.ActualSpend?.Amount || 0);
    const forecastedUsd = Number(b?.CalculatedSpend?.ForecastedSpend?.Amount || 0);
    const percentUsed = limitUsd > 0 ? Math.round((actualUsd / limitUsd) * 100) : 0;

    res.json({
      configured: true,
      budgetName: b?.BudgetName || 'BookAWheel-Monthly-20USD',
      limitUsd,
      actualUsd,
      forecastedUsd,
      percentUsed,
      isWarning: percentUsed >= 80 && actualUsd < limitUsd,
      isExceeded: actualUsd >= limitUsd,
      updatedAt: raw.updatedAt || null,
    });
  } catch {
    res.json({
      configured: false,
      limitUsd: 20,
      actualUsd: 0,
      percentUsed: 0,
      isWarning: false,
      isExceeded: false,
    });
  }
});

export default router;
