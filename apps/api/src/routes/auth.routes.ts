import { Router } from 'express';
import bcrypt from 'bcryptjs';
import { z } from 'zod';
import { pool, withTransaction } from '../config/db';
import { getIO } from '../sockets';
import { authenticate, signToken } from '../middleware/auth';
import { requestLoginOtp, verifyLoginOtp } from '../services/whatsappOtp.service';

const router = Router();

const registerSchema = z.object({
  phone: z.string().min(10).max(15),
  name: z.string().min(2).max(120),
  email: z.string().email().optional().or(z.literal('')),
  pin: z.string().min(4).max(32),
  role: z.enum(['CUSTOMER', 'DRIVER']).default('CUSTOMER'),
});

const loginSchema = z.object({
  phone: z.string().min(10).max(15),
  pin: z.string().min(4).max(32),
});

router.post('/register', async (req, res, next) => {
  try {
    const body = registerSchema.parse(req.body);
    const passwordHash = await bcrypt.hash(body.pin, 10);

    const user = await withTransaction(async (client) => {
      const existing = await client.query('SELECT id FROM users WHERE phone = $1', [body.phone]);
      if (existing.rows.length > 0) {
        const err = new Error('Phone number already registered') as Error & { status?: number };
        err.status = 409;
        throw err;
      }

      const inserted = await client.query(
        `INSERT INTO users (phone, name, email, password_hash, role)
         VALUES ($1, $2, $3, $4, $5)
         RETURNING id, phone, name, email, role, created_at`,
        [body.phone, body.name, body.email || null, passwordHash, body.role]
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

    const token = signToken({ userId: user.id, role: user.role, phone: user.phone });
    res.status(201).json({ token, user });
  } catch (err) {
    next(err);
  }
});

router.post('/login', async (req, res, next) => {
  try {
    const body = loginSchema.parse(req.body);
    const result = await pool.query(
      `SELECT id, phone, name, email, role, password_hash, is_active FROM users WHERE phone = $1`,
      [body.phone]
    );

    const user = result.rows[0];
    if (!user || !(await bcrypt.compare(body.pin, user.password_hash))) {
      res.status(401).json({ error: 'Invalid phone number or PIN' });
      return;
    }
    if (!user.is_active) {
      res.status(403).json({ error: 'Account is suspended. Contact support.' });
      return;
    }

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

    const token = signToken({ userId: user.id, role: user.role, phone: user.phone });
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
    const { phone } = z.object({ phone: z.string().min(10).max(15) }).parse(req.body);
    const result = await requestLoginOtp(phone.trim());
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

    const phone = body.phone.trim();
    await verifyLoginOtp(phone, body.otp);

    const existingRes = await pool.query(
      `SELECT id, phone, name, email, role, is_active FROM users WHERE phone = $1`,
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
           RETURNING id, phone, name, email, role, is_active`,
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

    const token = signToken({ userId: user.id, role: user.role, phone: user.phone });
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

    await withTransaction(async (client) => {
      const anonPhone = `del_${userId.slice(0, 8)}`;
      await client.query(
        `UPDATE users
         SET name = 'Deleted User',
             phone = $2,
             email = NULL,
             fcm_token = NULL,
             is_active = FALSE,
             updated_at = NOW()
         WHERE id = $1`,
        [userId, anonPhone]
      );
      await client.query(
        `UPDATE driver_profiles
         SET is_online = FALSE,
             license_no = NULL,
             license_doc_url = NULL,
             current_location = NULL,
             updated_at = NOW()
         WHERE user_id = $1`,
        [userId]
      );
      await client.query(`UPDATE vehicles SET is_active = FALSE WHERE driver_id = $1`, [userId]);
    });

    res.json({ ok: true, message: 'Account and personal data deleted successfully.' });
  } catch (err) {
    next(err);
  }
});

export default router;
