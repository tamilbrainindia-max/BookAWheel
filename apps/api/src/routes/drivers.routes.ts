import fs from 'fs';
import path from 'path';
import { Router } from 'express';
import multer from 'multer';
import { z } from 'zod';
import { SOCKET_EVENTS } from '@bookawheel/shared';
import { pool } from '../config/db';
import { getIO } from '../sockets';
import { authenticate, requireRole } from '../middleware/auth';
import {
  setDriverOfflineInRedis,
  setDriverOnlineInRedis,
  updateDriverLocation,
} from '../services/tracking.service';
import { getIO } from '../sockets';

const router = Router();

// 100% Free local upload storage (easily swappable to Cloudflare R2 later)
const uploadDir = path.join(process.cwd(), 'uploads');
fs.mkdirSync(uploadDir, { recursive: true });

const storage = multer.diskStorage({
  destination: (_req, _file, cb) => cb(null, uploadDir),
  filename: (_req, file, cb) => {
    const ext = path.extname(file.originalname) || '.jpg';
    cb(null, `${Date.now()}-${Math.round(Math.random() * 1e6)}${ext}`);
  },
});
const upload = multer({ storage, limits: { fileSize: 5 * 1024 * 1024 } });

// Upload KYC document (License / RC / Insurance)
router.post(
  '/upload-doc',
  authenticate,
  requireRole('DRIVER'),
  upload.single('file'),
  (req, res) => {
    if (!req.file) {
      res.status(400).json({ error: 'No file uploaded' });
      return;
    }
    res.json({ url: `/uploads/${req.file.filename}` });
  }
);

// Submit KYC & Register Vehicle
const vehicleSchema = z.object({
  licenseNo: z.string().min(4),
  licenseDocUrl: z.string().optional(),
  categoryId: z.string().uuid(),
  regNumber: z.string().min(4),
  model: z.string().min(2),
  capacity: z.string().optional(),
  rcDocUrl: z.string().optional(),
  insuranceDocUrl: z.string().optional(),
});

router.post('/kyc', authenticate, requireRole('DRIVER'), async (req, res, next) => {
  try {
    const body = vehicleSchema.parse(req.body);
    const driverId = req.user!.userId;

    await pool.query(
      `UPDATE driver_profiles
       SET license_no = $2, license_doc_url = COALESCE($3, license_doc_url), kyc_status = 'PENDING', updated_at = NOW()
       WHERE user_id = $1`,
      [driverId, body.licenseNo, body.licenseDocUrl ?? null]
    );

    const vehicleRes = await pool.query(
      `INSERT INTO vehicles (driver_id, category_id, reg_number, model, capacity, rc_doc_url, insurance_doc_url)
       VALUES ($1, $2, $3, $4, $5, $6, $7)
       ON CONFLICT (reg_number) DO UPDATE
       SET model = EXCLUDED.model, capacity = EXCLUDED.capacity, category_id = EXCLUDED.category_id
       RETURNING *`,
      [
        driverId,
        body.categoryId,
        body.regNumber.toUpperCase(),
        body.model,
        body.capacity ?? null,
        body.rcDocUrl ?? null,
        body.insuranceDocUrl ?? null,
      ]
    );

    try {
      const uRes = await pool.query('SELECT name, phone FROM users WHERE id = $1', [driverId]);
      getIO().to('admin:fleet').emit('admin:new_driver_kyc', {
        driverId,
        name: uRes.rows[0]?.name || 'Driver',
        phone: uRes.rows[0]?.phone || '',
        regNumber: body.regNumber.toUpperCase(),
        model: body.model,
        submittedAt: new Date().toISOString(),
      });
    } catch {
      // Non-blocking
    }

    res.status(201).json({ message: 'KYC submitted for admin approval', vehicle: vehicleRes.rows[0] });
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
        lat: z.number().optional(),
        lng: z.number().optional(),
      })
      .parse(req.body);

    const driverId = req.user!.userId;
    if (body.isOnline) {
      const profRes = await pool.query(
        `SELECT billing_model, commission_due::float, credit_limit::float, subscription_expires_at
         FROM driver_profiles WHERE user_id = $1`,
        [driverId]
      );
      const p = profRes.rows[0];
      if (p?.billing_model === 'COMMISSION' && p.commission_due >= p.credit_limit) {
        res.status(402).json({
          error: `Commission due (₹${p.commission_due}) reached your ₹${p.credit_limit} limit. Pay Admin to go online.`,
        });
        return;
      }
      if (
        p?.billing_model === 'SUBSCRIPTION' &&
        (!p.subscription_expires_at || new Date(p.subscription_expires_at).getTime() < Date.now())
      ) {
        res.status(402).json({
          error: 'Your Subscription Pass expired. Please renew with Admin to go online.',
        });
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
        lat: z.number(),
        lng: z.number(),
        heading: z.number().default(0),
        speed: z.number().default(0),
        categoryId: z.string().uuid().optional(),
        bookingId: z.string().uuid().optional(),
        timestamp: z.number().optional(),
      })
      .parse(req.body);

    const payload = {
      driverId: req.user!.userId,
      ...body,
      timestamp: body.timestamp ?? Date.now(),
    };

    await updateDriverLocation(payload);
    const io = getIO();
    if (payload.bookingId) {
      io.to(`booking:${payload.bookingId}`).emit(SOCKET_EVENTS.BOOKING_DRIVER_LOCATION, payload);
    }
    io.to('admin:fleet').emit(SOCKET_EVENTS.ADMIN_FLEET_LOCATION, payload);

    res.json({ ok: true });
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
       WHERE driver_id = $1 AND status IN ('COMPLETED', 'PAID') AND completed_at >= CURRENT_DATE`,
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
