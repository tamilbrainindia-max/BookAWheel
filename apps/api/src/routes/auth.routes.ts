import { Router } from 'express';
import bcrypt from 'bcryptjs';
import { z } from 'zod';
import { pool, withTransaction } from '../config/db';
import { getIO } from '../sockets';
import { authenticate, isValidIndianPhone, normalizeIndianPhone, signToken } from '../middleware/auth';
import { requestLoginOtp, verifyLoginOtp } from '../services/whatsappOtp.service';
import { deleteKycObjectFromS3 } from '../services/s3.service';
import { setDriverOfflineInRedis } from '../services/tracking.service';
import {
  clearLoginAttempts,
  isWeakPin,
  registerLoginAttempt,
  WEAK_PIN_MESSAGE,
} from '../services/loginGuard.service';

const router = Router();

const registerSchema = z.object({
  phone: z.string().min(10).max(20),
  name: z.string().min(2).max(120),
  email: z.string().email().optional().or(z.literal('')),
  pin: z.string().min(4).max(32),
  role: z.enum(['CUSTOMER', 'DRIVER']).default('CUSTOMER'),
});

const loginSchema = z.object({
  phone: z.string().min(10).max(20),
  pin: z.string().min(4).max(32),
});

router.post('/register', async (req, res, next) => {
  try {
    const body = registerSchema.parse(req.body);
    const normalizedPhone = normalizeIndianPhone(body.phone);
    if (!isValidIndianPhone(normalizedPhone)) {
      res.status(400).json({ error: 'Please enter a valid 10-digit mobile number' });
      return;
    }
    if (isWeakPin(body.pin)) {
      res.status(400).json({ error: WEAK_PIN_MESSAGE });
      return;
    }
    const passwordHash = await bcrypt.hash(body.pin, 10);

    const user = await withTransaction(async (client) => {
      const existing = await client.query(
        `SELECT id FROM users WHERE phone = $1 OR regexp_replace(phone, '^(\\+?91|0)', '') = $1`,
        [normalizedPhone]
      );
      if (existing.rows.length > 0) {
        const err = new Error('Phone number already registered') as Error & { status?: number };
        err.status = 409;
        throw err;
      }

      const inserted = await client.query(
        `INSERT INTO users (phone, name, email, password_hash, role)
         VALUES ($1, $2, $3, $4, $5)
         RETURNING id, phone, name, email, role, token_version, created_at`,
        [normalizedPhone, body.name, body.email || null, passwordHash, body.role]
      );
      const created = inserted.rows[0];

      if (body.role === 'DRIVER') {
        await client.query(`INSERT INTO driver_profiles (user_id) VALUES ($1)`, [created.id]);
      }

      return created;
    });

    if (user.role === 'DRIVER') {
      try {
        getIO().to('admin:fleet').emit('admin:new_driver', {
          driverId: user.id,
          name: user.name,
          phone: user.phone,
          createdAt: user.created_at,
        });
      } catch {
        // Non-blocking if sockets not initialized
      }
    }

    const token = signToken({
      userId: user.id,
      role: user.role,
      phone: user.phone,
      tokenVersion: Number(user.token_version ?? 1),
    });
    res.status(201).json({ token, user });
  } catch (err) {
    next(err);
  }
});

router.post('/login', async (req, res, next) => {
  try {
    const body = loginSchema.parse(req.body);
    const normalizedPhone = normalizeIndianPhone(body.phone);
    if (!isValidIndianPhone(normalizedPhone)) {
      res.status(400).json({ error: 'Please enter a valid 10-digit mobile number' });
      return;
    }
    const guard = await registerLoginAttempt(normalizedPhone);
    if (guard.locked) {
      const minutes = Math.max(1, Math.ceil(guard.retryAfterSec / 60));
      res.setHeader('Retry-After', String(guard.retryAfterSec));
      res.status(429).json({
        error: `Too many wrong PIN attempts for this number. Please try again in ${minutes} minute${minutes === 1 ? '' : 's'}.`,
      });
      return;
    }

    const result = await pool.query(
      `SELECT id, phone, name, email, role, password_hash, is_active, token_version
       FROM users
       WHERE phone = $1 OR regexp_replace(phone, '^(\\+?91|0)', '') = $1
       LIMIT 1`,
      [normalizedPhone]
    );

    const user = result.rows[0];
    if (!user || !(await bcrypt.compare(body.pin, user.password_hash))) {
      res.status(401).json({ error: 'Invalid phone number or PIN' });
      return;
    }
    await clearLoginAttempts(normalizedPhone);
    if (!user.is_active) {
      res.status(403).json({ error: 'Account is suspended. Contact support.' });
      return;
    }

    const token = signToken({
      userId: user.id,
      role: user.role,
      phone: user.phone,
      tokenVersion: Number(user.token_version ?? 1),
    });
    res.json({
      token,
      user: {
        id: user.id,
        phone: user.phone,
        name: user.name,
        email: user.email,
        role: user.role,
      },
    });
  } catch (err) {
    next(err);
  }
});

router.get('/me', authenticate, async (req, res, next) => {
  try {
    const userRes = await pool.query(
      `SELECT id, phone, name, email, role, is_active, created_at FROM users WHERE id = $1`,
      [req.user!.userId]
    );
    const user = userRes.rows[0];
    if (!user) {
      res.status(404).json({ error: 'User not found' });
      return;
    }

    if (user.role === 'DRIVER') {
      const profileRes = await pool.query(
        `SELECT dp.*,
                ST_Y(dp.current_location::geometry) AS lat,
                ST_X(dp.current_location::geometry) AS lng
         FROM driver_profiles dp WHERE dp.user_id = $1`,
        [user.id]
      );
      const vehiclesRes = await pool.query(
        `SELECT v.*, vc.name AS category_name, vc.slug AS category_slug, vc.booking_mode
         FROM vehicles v
         JOIN vehicle_categories vc ON vc.id = v.category_id
         WHERE v.driver_id = $1`,
        [user.id]
      );
      res.json({ user, driverProfile: profileRes.rows[0] ?? null, vehicles: vehiclesRes.rows });
      return;
    }

    res.json({ user });
  } catch (err) {
    next(err);
  }
});

// Request 6-digit Login OTP via Meta WhatsApp Cloud API (or ₹0 dev mock when unconfigured)
router.post('/request-otp', async (req, res, next) => {
  try {
    const { phone } = z.object({ phone: z.string().min(10).max(20) }).parse(req.body);
    const normalizedPhone = normalizeIndianPhone(phone);
    if (!isValidIndianPhone(normalizedPhone)) {
      res.status(400).json({ error: 'Please enter a valid 10-digit mobile number' });
      return;
    }
    const result = await requestLoginOtp(normalizedPhone);
    res.json({ ok: true, ...result });
  } catch (err) {
    next(err);
  }
});

// Verify 6-digit WhatsApp OTP -> logs in existing user or auto-registers new Customer/Driver
router.post('/verify-otp', async (req, res, next) => {
  try {
    const body = z
      .object({
        phone: z.string().min(10).max(15),
        otp: z.string().length(6),
        name: z.string().min(2).max(120).optional(),
        role: z.enum(['CUSTOMER', 'DRIVER']).default('CUSTOMER'),
      })
      .parse(req.body);

    const phone = normalizeIndianPhone(body.phone);
    if (!isValidIndianPhone(phone)) {
      res.status(400).json({ error: 'Please enter a valid 10-digit mobile number' });
      return;
    }
    await verifyLoginOtp(phone, body.otp);

    const existingRes = await pool.query(
      `SELECT id, phone, name, email, role, is_active, token_version
       FROM users
       WHERE phone = $1 OR regexp_replace(phone, '^(\\+?91|0)', '') = $1
       LIMIT 1`,
      [phone]
    );

    let user = existingRes.rows[0];
    if (!user) {
      if (!body.name) {
        res.status(404).json({
          error: 'New user — please provide your name to complete registration',
          needsRegistration: true,
        });
        return;
      }
      const randomPinHash = await bcrypt.hash(Math.random().toString(36).slice(2), 10);
      user = await withTransaction(async (client) => {
        const inserted = await client.query(
          `INSERT INTO users (phone, name, password_hash, role)
           VALUES ($1, $2, $3, $4)
           RETURNING id, phone, name, email, role, is_active, token_version`,
          [phone, body.name!.trim(), randomPinHash, body.role]
        );
        const created = inserted.rows[0];
        if (body.role === 'DRIVER') {
          await client.query(`INSERT INTO driver_profiles (user_id) VALUES ($1)`, [created.id]);
        }
        return created;
      });
    }

    if (!user.is_active) {
      res.status(403).json({ error: 'Account is suspended. Contact support.' });
      return;
    }
    if (user.role === 'ADMIN') {
      res.status(403).json({ error: 'Admin accounts must sign in using PIN.' });
      return;
    }

    const token = signToken({
      userId: user.id,
      role: user.role,
      phone: user.phone,
      tokenVersion: Number(user.token_version ?? 1),
    });
    res.json({
      token,
      user: {
        id: user.id,
        phone: user.phone,
        name: user.name,
        email: user.email,
        role: user.role,
      },
    });
  } catch (err) {
    next(err);
  }
});

// Save device FCM token for free Firebase push notifications (Driver & Customer apps)
router.post('/fcm-token', authenticate, async (req, res, next) => {
  try {
    const { fcmToken } = z.object({ fcmToken: z.string().min(10).max(500) }).parse(req.body);
    await pool.query(`UPDATE users SET fcm_token = $2, updated_at = NOW() WHERE id = $1`, [
      req.user!.userId,
      fcmToken,
    ]);
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

// Google Play Compliance: Self-service Account & PII Deletion for Customer / Driver
router.delete('/me', authenticate, async (req, res, next) => {
  try {
    const userId = req.user!.userId;
    if (req.user!.role === 'ADMIN') {
      res.status(403).json({ error: 'Admin accounts cannot be self-deleted' });
      return;
    }

    const active = await pool.query(
      `SELECT id FROM bookings
       WHERE (customer_id = $1 OR driver_id = $1)
         AND status IN ('DRIVER_ASSIGNED', 'DRIVER_ARRIVED', 'IN_PROGRESS', 'PAUSED')
       LIMIT 1`,
      [userId]
    );
    if (active.rows.length > 0) {
      res.status(400).json({ error: 'Complete or cancel your active booking before deleting your account.' });
      return;
    }

    // Collect all stored S3 KYC/document URLs BEFORE wiping DB records so we permanently delete them from S3
    const [dpDocs, vehDocs] = await Promise.all([
      pool.query(`SELECT selfie_url, license_doc_url FROM driver_profiles WHERE user_id = $1`, [userId]),
      pool.query(`SELECT rc_doc_url, insurance_doc_url FROM vehicles WHERE driver_id = $1`, [userId]),
    ]);
    const s3UrlsToDelete: string[] = [];
    if (dpDocs.rows[0]?.selfie_url) s3UrlsToDelete.push(dpDocs.rows[0].selfie_url);
    if (dpDocs.rows[0]?.license_doc_url) s3UrlsToDelete.push(dpDocs.rows[0].license_doc_url);
    for (const v of vehDocs.rows) {
      if (v.rc_doc_url) s3UrlsToDelete.push(v.rc_doc_url);
      if (v.insurance_doc_url) s3UrlsToDelete.push(v.insurance_doc_url);
    }

    let cancelledOpenIds: string[] = [];
    await withTransaction(async (client) => {
      const anonPhone = `del_${userId.slice(0, 8)}`;
      await client.query(
        `UPDATE users
         SET name = 'Deleted User',
             phone = $2,
             email = NULL,
             fcm_token = NULL,
             is_active = FALSE,
             token_version = token_version + 1,
             updated_at = NOW()
         WHERE id = $1`,
        [userId, anonPhone]
      );
      // Cancel any open SEARCHING or SCHEDULED bookings owned by this deleted customer so drivers never accept them
      const cancelledOpen = await client.query(
        `UPDATE bookings
         SET status = 'CANCELLED_BY_CUSTOMER',
             cancel_reason = 'Customer deleted account',
             updated_at = NOW()
         WHERE customer_id = $1
           AND status IN ('SCHEDULED', 'SEARCHING')
         RETURNING id`,
        [userId]
      );
      cancelledOpenIds = cancelledOpen.rows.map((r: { id: string }) => r.id);
      await client.query(
        `UPDATE driver_profiles
         SET is_online = FALSE,
             license_no = NULL,
             license_doc_url = NULL,
             selfie_url = NULL,
             transmission_skills = NULL,
             current_location = NULL,
             updated_at = NOW()
         WHERE user_id = $1`,
        [userId]
      );
      await client.query(
        `UPDATE vehicles
         SET reg_number = 'DEL-' || LEFT(id::text, 8),
             model = 'Deleted',
             rc_doc_url = NULL,
             insurance_doc_url = NULL,
             is_verified = FALSE,
             is_active = FALSE
         WHERE driver_id = $1`,
        [userId]
      );
    });

    // Permanently delete all KYC selfies & vehicle documents from private S3 bucket; queue any failure for retry
    let deletedDocuments = 0;
    const failedS3Urls: string[] = [];
    for (const u of s3UrlsToDelete) {
      const ok = await deleteKycObjectFromS3(u);
      if (ok) {
        deletedDocuments += 1;
      } else {
        failedS3Urls.push(u);
        await pool
          .query(
            `INSERT INTO pending_s3_deletions (user_id, s3_url, last_error)
             VALUES ($1, $2, 'Initial S3 delete failed during account deletion')`,
            [userId, u]
          )
          .catch(() => null);
      }
    }
    await setDriverOfflineInRedis(userId).catch(() => null);

    try {
      const io = getIO();
      for (const bid of cancelledOpenIds) {
        io.to(`booking:${bid}`).emit('booking:updated', {
          id: bid,
          status: 'CANCELLED_BY_CUSTOMER',
          cancelReason: 'Customer deleted account',
        });
      }
      io.in(`user:${userId}`).disconnectSockets(true);
    } catch {
      // Non-blocking
    }

    res.json({
      ok: true,
      deletedDocuments,
      failedDocuments: failedS3Urls.length,
      cancelledOpenBookings: cancelledOpenIds.length,
      message:
        failedS3Urls.length === 0
          ? 'Account, personal data, and uploaded KYC documents deleted permanently.'
          : 'Account deleted; remaining document files queued for retry deletion.',
    });
  } catch (err) {
    next(err);
  }
});

export default router;
