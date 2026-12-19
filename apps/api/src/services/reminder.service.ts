import { pool } from '../config/db';
import { getIO } from '../sockets';
import { sendPushNotification, sendPushToUser } from './push.service';
import { deleteKycObjectFromS3 } from './s3.service';

export interface ReminderResult {
  processed: number;
  bookingIds: string[];
}

/**
 * Finds all assigned pre-bookings starting within the next 30 minutes that have not
 * had a reminder sent yet, marks reminder_sent_at atomically, and dispatches
 * both FCM Push Notification and live Socket.IO alert.
 */
export async function processPrebookingReminders(): Promise<ReminderResult> {
  const res = await pool.query(
    `WITH due AS (
       SELECT b.id
       FROM bookings b
       WHERE b.is_scheduled = TRUE
         AND b.status = 'DRIVER_ASSIGNED'
         AND b.driver_id IS NOT NULL
         AND b.reminder_sent_at IS NULL
         AND b.scheduled_at <= NOW() + INTERVAL '30 minutes'
         AND b.scheduled_at >= NOW() - INTERVAL '15 minutes'
       FOR UPDATE SKIP LOCKED
     )
     UPDATE bookings b
     SET reminder_sent_at = NOW(), updated_at = NOW()
     FROM due, vehicle_categories vc, users du, users cu
     WHERE b.id = due.id
       AND vc.id = b.category_id
       AND du.id = b.driver_id
       AND cu.id = b.customer_id
     RETURNING b.id, b.driver_id, b.customer_id, b.scheduled_at, b.pickup_address,
               vc.name AS category_name,
               du.fcm_token AS driver_fcm_token, du.name AS driver_name,
               cu.name AS customer_name, cu.phone AS customer_phone`
  );

  const bookingIds: string[] = [];
  for (const row of res.rows) {
    bookingIds.push(row.id);
    const timeStr = new Date(row.scheduled_at).toLocaleTimeString('en-IN', {
      hour: '2-digit',
      minute: '2-digit',
      timeZone: 'Asia/Kolkata',
    });
    const title = `Upcoming ${row.category_name} Pre-Booking (${timeStr})`;
    const body = `Pickup at ${row.pickup_address} for ${row.customer_name} (${row.customer_phone})`;

    // 1. Send Free Firebase Push Notification (FCM)
    await sendPushNotification({
      fcmToken: row.driver_fcm_token,
      title,
      body,
      data: {
        type: 'PREBOOKING_REMINDER',
        bookingId: row.id,
        scheduledAt: new Date(row.scheduled_at).toISOString(),
      },
    });

    // 2. Emit live Socket.IO alert to Driver, Customer, and Admin
    try {
      const io = getIO();
      const alertPayload = {
        bookingId: row.id,
        title,
        body,
        scheduledAt: row.scheduled_at,
        pickupAddress: row.pickup_address,
        categoryName: row.category_name,
        driverName: row.driver_name,
        customerName: row.customer_name,
      };
      io.to(`user:${row.driver_id}`).emit('booking:prebooking_reminder', alertPayload);
      io.to(`user:${row.customer_id}`).emit('booking:prebooking_reminder', alertPayload);
      io.to('admin:fleet').emit('booking:prebooking_reminder', alertPayload);
    } catch {
      // Socket.IO may not be initialized in standalone test runs
    }
  }

  if (bookingIds.length > 0) {
    console.log(`[PreBooking Reminder] Sent ${bookingIds.length} reminder(s):`, bookingIds);
  }

  return { processed: bookingIds.length, bookingIds };
}

export async function expireStaleSearchingBookings(): Promise<number> {
  const res = await pool.query(
    `UPDATE bookings
     SET status = 'EXPIRED',
         cancel_reason = CASE
           WHEN status = 'SCHEDULED' THEN 'Pre-booking expired (missed scheduled time)'
           ELSE 'No driver accepted within 15 minutes'
         END,
         updated_at = NOW()
     WHERE (
         status = 'SEARCHING'
         AND is_scheduled = FALSE
         AND updated_at < NOW() - INTERVAL '15 minutes'
       )
       OR (
         status = 'SCHEDULED'
         AND is_scheduled = TRUE
         AND scheduled_at IS NOT NULL
         AND scheduled_at < NOW() - INTERVAL '30 minutes'
       )
     RETURNING id, customer_id, is_scheduled`
  );
  for (const row of res.rows) {
    void sendPushToUser(row.customer_id, {
      title: '⌛ Booking Expired',
      body: row.is_scheduled
        ? 'No driver was available for your pre-booking. Please book again or contact support.'
        : 'No driver accepted your booking in time. Please try again.',
      data: { bookingId: row.id, type: 'BOOKING_EXPIRED' },
    });
  }
  if (res.rows.length > 0) {
    try {
      const io = getIO();
      for (const row of res.rows) {
        io.to(`booking:${row.id}`).emit('booking:updated', {
          id: row.id,
          status: 'EXPIRED',
        });
      }
    } catch {
      // Non-blocking
    }
  }
  return res.rows.length;
}

export async function processPendingS3Deletions(): Promise<number> {
  const res = await pool.query(
    `SELECT id, s3_url
     FROM pending_s3_deletions
     WHERE attempts < 72
     ORDER BY created_at ASC
     LIMIT 20`
  );
  let deleted = 0;
  for (const row of res.rows) {
    const ok = await deleteKycObjectFromS3(row.s3_url);
    if (ok) {
      await pool.query(`DELETE FROM pending_s3_deletions WHERE id = $1`, [row.id]);
      deleted += 1;
    } else {
      await pool.query(
        `UPDATE pending_s3_deletions
         SET attempts = attempts + 1, updated_at = NOW()
         WHERE id = $1`,
        [row.id]
      );
    }
  }
  return deleted;
}

export function startPrebookingReminderScheduler() {
  // Check every 60 seconds for pre-bookings starting within 30 minutes & stale bookings
  setInterval(() => {
    void processPrebookingReminders().catch((err) => {
      console.error('[PreBooking Reminder] Job error:', err);
    });
    void expireStaleSearchingBookings().catch((err) => {
      console.error('[Booking Expiry] Job error:', err);
    });
  }, 60_000);

  // Retry failed S3 KYC deletions hourly (up to 72 attempts / 3 days)
  setInterval(() => {
    void processPendingS3Deletions().catch((err) => {
      console.error('[S3 Retry Delete] Job error:', err);
    });
  }, 3_600_000);

  console.log('[PreBooking Reminder] Scheduler started (60s reminders/expiry + hourly S3 deletion retry)');
}
