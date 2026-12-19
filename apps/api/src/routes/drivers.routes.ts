import { Router } from 'express';
import multer from 'multer';
import { z } from 'zod';
import { SOCKET_EVENTS } from '@bookawheel/shared';
import { pool } from '../config/db';
import { authenticate, requireRole } from '../middleware/auth';
import { latSchema, lngSchema } from '../middleware/validate';
import {
  checkDriverOnlineEligibility,
  isDriverAssignedToActiveBooking,
  setDriverOfflineInRedis,
  setDriverOnlineInRedis,
  updateDriverLocation,
} from '../services/tracking.service';
import { uploadKycImageToS3, S3_KYC_BUCKET } from '../services/s3.service';
import { getIO } from '../sockets';

const router = Router();

const ALLOWED_MIMES = new Set(['image/jpeg', 'image/jpg', 'image/png', 'image/webp']);
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    if (ALLOWED_MIMES.has(file.mimetype.toLowerCase())) cb(null, true);
    else cb(Object.assign(new Error('Only JPEG, PNG, or WebP images are allowed'), { status: 400 }));
  },
});

// Upload KYC document or Selfie directly to private S3 bucket (bookawheel-kyc-038740786516)
router.post(
  '/upload-doc',
  authenticate,
  requireRole('DRIVER'),
  upload.single('file'),
  async (req, res, next) => {
    try {
      if (!req.file) {
        res.status(400).json({ error: 'No image file uploaded' });
        return;
      }
      const rawType = String(req.body?.docType || req.query?.docType || 'license').toLowerCase();
      const docType = (['selfie', 'license', 'rc', 'insurance'].includes(rawType)
        ? rawType
        : 'license') as 'selfie' | 'license' | 'rc' | 'insurance';

      const { s3Uri, previewUrl } = await uploadKycImageToS3(
        req.user!.userId,
        docType,
        req.file.buffer,
        req.file.mimetype
      );
      res.json({ url: s3Uri, previewUrl, docType });
    } catch (err) {
      next(err);
    }
  }
);

function isOwnKycUrl(url: string | undefined, driverId: string): boolean {
  if (!url) return true; // optional fields (RC, insurance) may be empty
  const prefix = `s3://${S3_KYC_BUCKET}/drivers/${driverId}/`;
  return url.startsWith(prefix) && !url.includes('..');
}

// Submit KYC & Register Vehicle (supports both Vehicle Owner+Driver and Acting Driver without vehicle)
const kycSchema = z.object({
  isActingDriver: z.boolean().optional().default(false),
  licenseNo: z.string().min(4),
  selfieUrl: z.string().min(5, 'Driver selfie is required'),
  licenseDocUrl: z.string().min(5, 'Driving license photo is required'),
  transmissionSkills: z.string().max(40).optional(),
  categoryId: z.string().uuid().optional(),
  regNumber: z.string().optional(),
  model: z.string().optional(),
  capacity: z.string().optional(),
  rcDocUrl: z.string().optional(),
  insuranceDocUrl: z.string().optional(),
});

router.post('/kyc', authenticate, requireRole('DRIVER'), async (req, res, next) => {
  try {
    const body = kycSchema.parse(req.body);
    const driverId = req.user!.userId;

    const docUrls = [body.selfieUrl, body.licenseDocUrl, body.rcDocUrl, body.insuranceDocUrl];
    if (!docUrls.every((u) => isOwnKycUrl(u, driverId))) {
      res.status(400).json({ error: 'Invalid document link. Please re-upload your documents in the app.' });
      return;
    }

    if (!body.isActingDriver) {
      if (!body.categoryId || !body.regNumber || body.regNumber.trim().length < 4 || !body.model) {
        res.status(400).json({
          error: 'Vehicle category, registration number, and model are required for vehicle drivers.',
        });
        return;
      }
      if (!body.rcDocUrl) {
        res.status(400).json({ error: 'RC Book photo upload is required for vehicle drivers.' });
        return;
      }
    }

    const uRes = await pool.query('SELECT name, phone FROM users WHERE id = $1', [driverId]);
    const userName = uRes.rows[0]?.name || 'Driver';
    const userPhone = uRes.rows[0]?.phone || '';

    let resolvedCategoryId = body.categoryId;
    let resolvedReg = (body.regNumber || '').trim().toUpperCase();
    let resolvedModel = (body.model || '').trim();

    if (body.isActingDriver) {
      const actCat = await pool.query(
        `SELECT id FROM vehicle_categories WHERE slug = 'acting-driver' LIMIT 1`
      );
      if (!actCat.rows[0]) {
        res.status(500).json({ error: 'Acting Driver category is not configured yet' });
        return;
      }
      resolvedCategoryId = actCat.rows[0].id;
      resolvedReg = `ACTING-${driverId.slice(0, 8).toUpperCase()}`;
      resolvedModel = `Acting Driver (${body.transmissionSkills || 'Manual & Automatic'})`;
    }

    // Prevent vehicle takeover BEFORE mutating driver_profiles so a mistyped reg_number
    // never resets an already-approved driver's KYC status to PENDING.
    const existingVeh = await pool.query(
      `SELECT driver_id FROM vehicles WHERE reg_number = $1 LIMIT 1`,
      [resolvedReg]
    );
    if (existingVeh.rows[0] && existingVeh.rows[0].driver_id !== driverId) {
      res.status(409).json({
        error: 'This vehicle registration number is already registered to another driver.',
      });
      return;
    }

    await pool.query(
      `UPDATE driver_profiles
       SET license_no = $2,
           license_doc_url = COALESCE($3, license_doc_url),
           selfie_url = COALESCE($4, selfie_url),
           is_acting_driver = $5,
           transmission_skills = COALESCE($6, transmission_skills),
           kyc_status = 'PENDING',
           updated_at = NOW()
       WHERE user_id = $1`,
      [
        driverId,
        body.licenseNo.trim(),
        body.licenseDocUrl,
        body.selfieUrl,
        body.isActingDriver,
        body.transmissionSkills ?? null,
      ]
    );

    const vehicleRes = await pool.query(
      `INSERT INTO vehicles (driver_id, category_id, reg_number, model, capacity, rc_doc_url, insurance_doc_url)
       VALUES ($1, $2, $3, $4, $5, $6, $7)
       ON CONFLICT (reg_number) DO UPDATE
       SET model = EXCLUDED.model,
           capacity = EXCLUDED.capacity,
           category_id = EXCLUDED.category_id,
           rc_doc_url = COALESCE(EXCLUDED.rc_doc_url, vehicles.rc_doc_url),
           insurance_doc_url = COALESCE(EXCLUDED.insurance_doc_url, vehicles.insurance_doc_url)
       WHERE vehicles.driver_id = $1
       RETURNING *`,
      [
        driverId,
        resolvedCategoryId,
        resolvedReg,
        resolvedModel,
        body.capacity ?? (body.isActingDriver ? body.transmissionSkills || 'All Cars' : null),
        body.rcDocUrl ?? null,
        body.insuranceDocUrl ?? null,
      ]
    );

    try {
      getIO().to('admin:fleet').emit('admin:new_driver_kyc', {
        driverId,
        name: userName,
        phone: userPhone,
        isActingDriver: body.isActingDriver,
        regNumber: resolvedReg,
        model: resolvedModel,
        submittedAt: new Date().toISOString(),
      });
    } catch {
      // Non-blocking
    }

    res.status(201).json({
      message: 'KYC & documents uploaded to S3 for admin approval',
      vehicle: vehicleRes.rows[0],
    });
  } catch (err) {
    next(err);
  }
});

// Toggle Online / Offline via REST (in addition to Socket.IO)
router.post('/status', authenticate, requireRole('DRIVER'), async (req, res, next) => {
  try {
    const body = z
      .object({
        isOnline: z.boolean(),
        categoryId: z.string().uuid().optional(),
        lat: latSchema.optional(),
        lng: lngSchema.optional(),
      })
      .parse(req.body);

    const driverId = req.user!.userId;
    if (body.isOnline) {
      const elig = await checkDriverOnlineEligibility(driverId, body.categoryId);
      if (!elig.ok) {
        res.status(elig.status).json({ error: elig.error });
        return;
      }
    }

    await pool.query(
      `UPDATE driver_profiles SET is_online = $2, last_seen_at = NOW() WHERE user_id = $1`,
      [driverId, body.isOnline]
    );

    if (body.isOnline && body.categoryId && body.lat !== undefined && body.lng !== undefined) {
      await setDriverOnlineInRedis(driverId, body.categoryId, body.lat, body.lng);
    } else if (!body.isOnline) {
      await setDriverOfflineInRedis(driverId, body.categoryId);
    }

    res.json({ isOnline: body.isOnline });
  } catch (err) {
    next(err);
  }
});

// REST fallback for background GPS location updates (when mobile socket is sleeping)
router.post('/location', authenticate, requireRole('DRIVER'), async (req, res, next) => {
  try {
    const body = z
      .object({
        lat: latSchema,
        lng: lngSchema,
        heading: z.number().default(0),
        speed: z.number().default(0),
        categoryId: z.string().uuid().optional(),
        bookingId: z.string().uuid().optional(),
        timestamp: z.number().optional(),
      })
      .parse(req.body);

    const driverId = req.user!.userId;
    let verifiedBookingId: string | undefined = undefined;
    if (body.bookingId) {
      const ownsBooking = await isDriverAssignedToActiveBooking(driverId, body.bookingId);
      if (ownsBooking) {
        verifiedBookingId = body.bookingId;
      }
    }

    const elig = await checkDriverOnlineEligibility(driverId);
    // Keep live tracking alive for an active trip even if subscription/limit expires mid-ride,
    // but only publish to the Redis dispatch pool when fully eligible.
    if (!elig.ok && !verifiedBookingId) {
      res.status(elig.status).json({ error: elig.error });
      return;
    }

    const payload = {
      driverId,
      lat: body.lat,
      lng: body.lng,
      heading: body.heading,
      speed: body.speed,
      categoryId: elig.ok ? body.categoryId : undefined,
      bookingId: verifiedBookingId,
      timestamp: body.timestamp ?? Date.now(),
    };

    await updateDriverLocation(payload);
    const io = getIO();
    if (verifiedBookingId) {
      io.to(`booking:${verifiedBookingId}`).emit(SOCKET_EVENTS.BOOKING_DRIVER_LOCATION, payload);
    }
    io.to('admin:fleet').emit(SOCKET_EVENTS.ADMIN_FLEET_LOCATION, payload);

    res.json({ ok: true, bookingTracked: Boolean(verifiedBookingId) });
  } catch (err) {
    next(err);
  }
});

// Driver earnings & wallet summary
router.get('/earnings', authenticate, requireRole('DRIVER'), async (req, res, next) => {
  try {
    const driverId = req.user!.userId;
    const summaryRes = await pool.query(
      `SELECT wallet_balance::float AS "walletBalance",
              total_trips AS "totalTrips",
              rating_avg::float AS "ratingAvg",
              billing_model AS "billingModel",
              commission_due::float AS "commissionDue",
              credit_limit::float AS "creditLimit",
              subscription_expires_at AS "subscriptionExpiresAt"
       FROM driver_profiles WHERE user_id = $1`,
      [driverId]
    );
    const todayRes = await pool.query(
      `SELECT COALESCE(SUM(driver_earning), 0)::float AS "todayEarnings", COUNT(*)::int AS "todayTrips"
       FROM bookings
       WHERE driver_id = $1 AND status IN ('COMPLETED', 'PAID') 
         -- "Today" starts at midnight in India, whatever timezone the database uses
         AND completed_at >= date_trunc('day', NOW() AT TIME ZONE 'Asia/Kolkata') AT TIME ZONE 'Asia/Kolkata'`,
      [driverId]
    );
    res.json({
      ...(summaryRes.rows[0] ?? { walletBalance: 0, totalTrips: 0, ratingAvg: 5 }),
      ...(todayRes.rows[0] ?? { todayEarnings: 0, todayTrips: 0 }),
    });
  } catch (err) {
    next(err);
  }
});

export default router;
