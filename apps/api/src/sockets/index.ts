import { Server as HttpServer } from 'http';
import { Server, Socket } from 'socket.io';
import { DriverLocationPayload, SOCKET_EVENTS } from '@bookawheel/shared';
import { env } from '../config/env';
import { verifyToken, AuthPayload } from '../middleware/auth';
import {
  checkDriverOnlineEligibility,
  isValidCoordinate,
  isDriverAssignedToActiveBooking,
  setDriverOfflineInRedis,
  setDriverOnlineInRedis,
  updateDriverLocation,
} from '../services/tracking.service';
import { pool } from '../config/db';

interface AuthedSocket extends Socket {
  user?: AuthPayload;
}

let ioInstance: Server | null = null;

export function getIO(): Server {
  if (!ioInstance) {
    throw new Error('Socket.IO not initialized');
  }
  return ioInstance;
}

export function initSockets(httpServer: HttpServer): Server {
  const io = new Server(httpServer, {
    cors: {
      origin: env.CORS_ORIGIN === '*' ? true : env.CORS_ORIGIN.split(','),
      credentials: true,
    },
  });

  io.use(async (socket: AuthedSocket, next) => {
    const token =
      (socket.handshake.auth?.token as string | undefined) ||
      socket.handshake.headers.authorization?.replace('Bearer ', '');
    if (!token) {
      return next(new Error('Unauthorized: missing token'));
    }
    try {
      const payload = verifyToken(token);
      const userRes = await pool.query(`SELECT is_active, role, token_version FROM users WHERE id = $1`, [
        payload.userId,
      ]);
      const row = userRes.rows[0];
      if (!row || !row.is_active) {
        return next(new Error('Unauthorized: account suspended or deleted'));
      }
      if (Number(row.token_version ?? 1) !== Number(payload.tokenVersion ?? 1)) {
        return next(new Error('Unauthorized: session invalidated'));
      }
      socket.user = { ...payload, role: row.role, tokenVersion: Number(row.token_version ?? 1) };
      next();
    } catch {
      next(new Error('Unauthorized: invalid token'));
    }
  });

  io.on('connection', (socket: AuthedSocket) => {
    const user = socket.user!;
    // Personal room for direct alerts (e.g. booking requests to driver, status to customer)
    socket.join(`user:${user.userId}`);

    if (user.role === 'ADMIN') {
      socket.on(SOCKET_EVENTS.ADMIN_JOIN_FLEET, () => {
        socket.join('admin:fleet');
      });
    }

    socket.on(SOCKET_EVENTS.BOOKING_JOIN, async (bookingId: string) => {
      if (!bookingId || typeof bookingId !== 'string') return;
      try {
        if (user.role === 'ADMIN') {
          socket.join(`booking:${bookingId}`);
          return;
        }
        const bRes = await pool.query(
          `SELECT id FROM bookings WHERE id = $1 AND (customer_id = $2 OR driver_id = $2) LIMIT 1`,
          [bookingId, user.userId]
        );
        if (bRes.rows.length > 0) {
          socket.join(`booking:${bookingId}`);
        }
      } catch {
        // Ignore malformed UUIDs or DB errors
      }
    });

    socket.on(SOCKET_EVENTS.BOOKING_LEAVE, (bookingId: string) => {
      if (bookingId) socket.leave(`booking:${bookingId}`);
    });

    if (user.role === 'DRIVER') {
      socket.on(
        SOCKET_EVENTS.DRIVER_GO_ONLINE,
        async (data: { categoryId: string; lat: number; lng: number }) => {
          try {
            if (!isValidCoordinate(data?.lat, data?.lng)) return;
            const elig = await checkDriverOnlineEligibility(user.userId, data.categoryId);
            if (!elig.ok) {
              socket.emit('driver:error', { error: elig.error, status: elig.status });
              return;
            }
            await pool.query(
              `UPDATE driver_profiles SET is_online = TRUE, last_seen_at = NOW() WHERE user_id = $1`,
              [user.userId]
            );
            await setDriverOnlineInRedis(user.userId, data.categoryId, data.lat, data.lng);
            io.to('admin:fleet').emit(SOCKET_EVENTS.ADMIN_FLEET_LOCATION, {
              driverId: user.userId,
              categoryId: data.categoryId,
              lat: data.lat,
              lng: data.lng,
              heading: 0,
              speed: 0,
              timestamp: Date.now(),
            });
          } catch (err) {
            console.error('[Socket] driver:go_online error:', err);
          }
        }
      );

      socket.on(SOCKET_EVENTS.DRIVER_GO_OFFLINE, async (data?: { categoryId?: string }) => {
        try {
          await pool.query(`UPDATE driver_profiles SET is_online = FALSE WHERE user_id = $1`, [
            user.userId,
          ]);
          await setDriverOfflineInRedis(user.userId, data?.categoryId);
        } catch (err) {
          console.error('[Socket] driver:go_offline error:', err);
        }
      });

      socket.on(SOCKET_EVENTS.DRIVER_LOCATION_UPDATE, async (data: Omit<DriverLocationPayload, 'driverId'>) => {
        try {
          if (!isValidCoordinate(data?.lat, data?.lng)) return;
          let verifiedBookingId: string | undefined = undefined;
          if (data.bookingId) {
            const ownsBooking = await isDriverAssignedToActiveBooking(user.userId, data.bookingId);
            if (ownsBooking) verifiedBookingId = data.bookingId;
          }

          const elig = await checkDriverOnlineEligibility(user.userId);
          if (!elig.ok && !verifiedBookingId) return;

          const payload: DriverLocationPayload = {
            driverId: user.userId,
            categoryId: elig.ok ? data.categoryId : undefined,
            bookingId: verifiedBookingId,
            lat: data.lat,
            lng: data.lng,
            heading: data.heading ?? 0,
            speed: data.speed ?? 0,
            timestamp: data.timestamp ?? Date.now(),
          };

          await updateDriverLocation(payload);
          if (verifiedBookingId) {
            io.to(`booking:${verifiedBookingId}`).emit(
              SOCKET_EVENTS.BOOKING_DRIVER_LOCATION,
              payload
            );
          }
          io.to('admin:fleet').emit(SOCKET_EVENTS.ADMIN_FLEET_LOCATION, payload);
        } catch (err) {
          console.error('[Socket] driver:location_update error:', err);
        }
      });
    }
  });

  ioInstance = io;
  return io;
}
