import http from 'http';
import path from 'path';
import express, { Request, Response, NextFunction } from 'express';
import cors from 'cors';
import helmet from 'helmet';
import rateLimit from 'express-rate-limit';
import { ZodError } from 'zod';
import { env } from './config/env';
import { pool } from './config/db';
import { redis } from './config/redis';
import { verifyToken } from './middleware/auth';
import { initSockets } from './sockets';
import { startPrebookingReminderScheduler } from './services/reminder.service';
import authRoutes from './routes/auth.routes';
import categoriesRoutes from './routes/categories.routes';
import bookingsRoutes from './routes/bookings.routes';
import driversRoutes from './routes/drivers.routes';
import adminRoutes from './routes/admin.routes';
import mapsRoutes from './routes/maps.routes';

/** Signed-in user ID when the request carries a validly signed token, otherwise null. */
function signedInUserId(req: Request): string | null {
  const header = req.headers.authorization;
  if (!header?.startsWith('Bearer ')) return null;
  try {
    return verifyToken(header.slice(7)).userId;
  } catch {
    return null;
  }
}

const app = express();
app.set('trust proxy', 1);
const server = http.createServer(app);

// Initialize real-time Socket.IO tracking & dispatch server
initSockets(server);

app.use(helmet({ crossOriginResourcePolicy: { policy: 'cross-origin' } }));
app.use(
  cors({
    origin: env.CORS_ORIGIN === '*' ? true : env.CORS_ORIGIN.split(','),
    credentials: true,
  })
);
app.use(express.json({ limit: '2mb' }));
app.use('/uploads', express.static(path.join(process.cwd(), 'uploads')));

// Per-IP ceiling only: guessing one account's PIN is stopped per phone number in loginGuard.service.
// Kept above 10 because many mobile customers share one carrier IP address.
app.use(
  '/api/v1/auth/login',
  rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 30,
    skipSuccessfulRequests: true,
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: 'Too many failed login attempts. Please wait 15 minutes and try again.' },
  })
);

// Count signed-in requests per user, so customers behind one mobile-network IP don't block each other
app.use(
  '/api/',
  rateLimit({
    windowMs: 60 * 1000,
    max: 180,
    keyGenerator: (req) => {
      const userId = signedInUserId(req);
      return userId ? `user:${userId}` : `ip:${req.ip ?? 'unknown'}`;
    },
    message: { error: 'Too many requests. Please wait a moment and try again.' },
    standardHeaders: true,
    legacyHeaders: false,
  })
);

app.get('/health', async (_req, res) => {
  try {
    await pool.query('SELECT 1');
    const redisStatus = redis.status;
    res.json({ status: 'ok', service: 'bookawheel-api', db: 'connected', redis: redisStatus });
  } catch (err) {
    console.error('[Health] Database check failed:', err);
    res.status(503).json({ status: 'degraded', error: 'Database unavailable' });
  }
});

app.use('/api/v1/auth', authRoutes);
app.use('/api/v1/categories', categoriesRoutes);
app.use('/api/v1/bookings', bookingsRoutes);
app.use('/api/v1/drivers', driversRoutes);
app.use('/api/v1/admin', adminRoutes);
app.use('/api/v1/maps', mapsRoutes);

app.use((err: Error & { status?: number; code?: string }, _req: Request, res: Response, _next: NextFunction) => {
  if (err instanceof ZodError) {
    res.status(400).json({ error: 'Validation failed', details: err.flatten().fieldErrors });
    return;
  }
  if (err.name === 'MulterError') {
    const tooLarge = err.code === 'LIMIT_FILE_SIZE';
    res
      .status(tooLarge ? 413 : 400)
      .json({ error: tooLarge ? 'Image is too large. The limit is 5 MB.' : 'Invalid file upload' });
    return;
  }
  if (!err.status || err.status >= 500) {
    console.error('[API Error]', err);
  }
  // Errors without a status come from the database or a bug, so their text must not reach users
  if (!err.status) {
    res.status(500).json({ error: 'Something went wrong. Please try again.' });
    return;
  }
  res.status(err.status).json({ error: err.message || 'Request failed' });
});

server.listen(env.PORT, () => {
  console.log(`[BookAWheel API] Running on http://localhost:${env.PORT}`);
  startPrebookingReminderScheduler();
});
