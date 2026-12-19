import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

const API = process.env.TEST_API_URL || 'http://localhost:4500';

async function api<T>(path: string, token: string | null, options: RequestInit = {}): Promise<{
  status: number;
  data: T;
}> {
  const res = await fetch(`${API}${path}`, {
    ...options,
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(options.headers || {}),
    },
  });
  const data = (await res.json().catch(() => ({}))) as T;
  return { status: res.status, data };
}

function randomPhone(prefix: string) {
  return `${prefix}${Math.floor(1000000 + Math.random() * 9000000)}`;
}

describe('BookAWheel End-to-End API Integration Tests', () => {
  let adminToken = '';
  let customerToken = '';
  let autoDriverToken = '';
  let autoDriverId = '';
  let jcbDriverToken = '';
  let jcbDriverId = '';
  let autoCatId = '';
  let jcbCatId = '';
  let autoBookingId = '';
  let autoStartOtp = '';

  it('1. Health check and seeded categories are live', async () => {
    const health = await api<{ status: string; db: string }>('/health', null);
    assert.equal(health.status, 200);
    assert.equal(health.data.status, 'ok');
    assert.equal(health.data.db, 'connected');

    const cats = await api<{ categories: Array<{ id: string; slug: string }> }>(
      '/api/v1/categories',
      null
    );
    assert.equal(cats.status, 200);
    autoCatId = cats.data.categories.find((c) => c.slug === 'auto')!.id;
    jcbCatId = cats.data.categories.find((c) => c.slug === 'jcb')!.id;
    assert.ok(autoCatId && jcbCatId);
  });

  it('2. Admin login + register fresh Customer, Auto Driver, and JCB Operator', async () => {
    const admin = await api<{ token: string }>('/api/v1/auth/login', null, {
      method: 'POST',
      body: JSON.stringify({ phone: '9999999999', pin: process.env.TEST_ADMIN_PIN || '1234' }),
    });
    assert.equal(admin.status, 200);
    adminToken = admin.data.token;

    const cust = await api<{ token: string }>('/api/v1/auth/register', null, {
      method: 'POST',
      body: JSON.stringify({ name: 'Test Customer', phone: randomPhone('811'), pin: '4821', role: 'CUSTOMER' }),
    });
    assert.equal(cust.status, 201);
    customerToken = cust.data.token;

    const d1 = await api<{ token: string; user: { id: string } }>('/api/v1/auth/register', null, {
      method: 'POST',
      body: JSON.stringify({ name: 'Test Auto Driver', phone: randomPhone('822'), pin: '4821', role: 'DRIVER' }),
    });
    assert.equal(d1.status, 201);
    autoDriverToken = d1.data.token;
    autoDriverId = d1.data.user.id;

    const d2 = await api<{ token: string; user: { id: string } }>('/api/v1/auth/register', null, {
      method: 'POST',
      body: JSON.stringify({ name: 'Test JCB Operator', phone: randomPhone('833'), pin: '4821', role: 'DRIVER' }),
    });
    assert.equal(d2.status, 201);
    jcbDriverToken = d2.data.token;
    jcbDriverId = d2.data.user.id;
  });

  it('3. Drivers submit KYC & Admin approves Auto on COMMISSION (limit ₹100) and JCB on SUBSCRIPTION (0% comm)', async () => {
    const kycBucket = process.env.S3_KYC_BUCKET || 'bookawheel-kyc-038740786516';
    const kyc1 = await api('/api/v1/drivers/kyc', autoDriverToken, {
      method: 'POST',
      body: JSON.stringify({
        licenseNo: 'TN-TEST-01',
        selfieUrl: `s3://${kycBucket}/drivers/${autoDriverId}/selfie.png`,
        licenseDocUrl: `s3://${kycBucket}/drivers/${autoDriverId}/license.png`,
        rcDocUrl: `s3://${kycBucket}/drivers/${autoDriverId}/rc.png`,
        categoryId: autoCatId,
        regNumber: `TN-01-TA-${Math.floor(1000 + Math.random() * 8999)}`,
        model: 'Bajaj RE',
      }),
    });
    assert.equal(kyc1.status, 201);

    const kyc2 = await api('/api/v1/drivers/kyc', jcbDriverToken, {
      method: 'POST',
      body: JSON.stringify({
        licenseNo: 'TN-TEST-02',
        selfieUrl: `s3://${kycBucket}/drivers/${jcbDriverId}/selfie.png`,
        licenseDocUrl: `s3://${kycBucket}/drivers/${jcbDriverId}/license.png`,
        rcDocUrl: `s3://${kycBucket}/drivers/${jcbDriverId}/rc.png`,
        categoryId: jcbCatId,
        regNumber: `TN-01-TJ-${Math.floor(1000 + Math.random() * 8999)}`,
        model: 'JCB 3DX',
      }),
    });
    assert.equal(kyc2.status, 201);

    // Approve Auto Driver on COMMISSION with low ₹100 credit limit
    const appr1 = await api(`/api/v1/admin/drivers/${autoDriverId}/kyc`, adminToken, {
      method: 'PATCH',
      body: JSON.stringify({ status: 'APPROVED', billingModel: 'COMMISSION', creditLimit: 100 }),
    });
    assert.equal(appr1.status, 200);

    // Approve JCB Operator on SUBSCRIPTION (7-day 0% commission pass)
    const appr2 = await api(`/api/v1/admin/drivers/${jcbDriverId}/kyc`, adminToken, {
      method: 'PATCH',
      body: JSON.stringify({ status: 'APPROVED', billingModel: 'SUBSCRIPTION', subscriptionDays: 7, subscriptionFee: 149 }),
    });
    assert.equal(appr2.status, 200);
  });

  it('4. Auto Booking: Start-Ride OTP visible ONLY to Customer, hidden from Driver, verified on start', async () => {
    // Customer books Auto ride (~10 km -> fare > ₹180)
    const created = await api<{ booking: any }>('/api/v1/bookings', customerToken, {
      method: 'POST',
      body: JSON.stringify({
        categoryId: autoCatId,
        pickupLat: 8.4418,
        pickupLng: 77.6054,
        pickupAddress: 'Eruvadi Bus Stand',
        dropLat: 8.3800,
        dropLng: 77.6150,
        dropAddress: 'Valliyoor Junction',
        paymentMethod: 'CASH',
      }),
    });
    assert.equal(created.status, 201);
    autoBookingId = created.data.booking.id;
    autoStartOtp = created.data.booking.startOtp;
    assert.match(autoStartOtp, /^\d{4}$/, 'Customer must receive a 4-digit Start-Ride OTP');

    // Driver accepts -> must NOT receive startOtp
    const acc = await api<{ booking: any }>(`/api/v1/bookings/${autoBookingId}/accept`, autoDriverToken, {
      method: 'POST',
    });
    assert.equal(acc.status, 200);
    assert.equal(acc.data.booking.startOtp, undefined, 'Driver must NEVER see startOtp in API response');

    // Driver marks arrived
    const arr = await api(`/api/v1/bookings/${autoBookingId}/arrive`, autoDriverToken, { method: 'POST' });
    assert.equal(arr.status, 200);

    // Wrong OTP must fail
    const badOtp = await api(`/api/v1/bookings/${autoBookingId}/start`, autoDriverToken, {
      method: 'POST',
      body: JSON.stringify({ otp: autoStartOtp === '0000' ? '1111' : '0000' }),
    });
    assert.equal(badOtp.status, 400);

    // Valid OTP starts ride
    const started = await api<{ booking: any }>(`/api/v1/bookings/${autoBookingId}/start`, autoDriverToken, {
      method: 'POST',
      body: JSON.stringify({ otp: autoStartOtp }),
    });
    assert.equal(started.status, 200);
    assert.equal(started.data.booking.status, 'IN_PROGRESS');
  });

  it('5. Complete Auto ride -> commissionDue increases -> Admin collects settlement -> resets to 0', async () => {
    const done = await api<{ booking: any }>(`/api/v1/bookings/${autoBookingId}/complete`, autoDriverToken, {
      method: 'POST',
    });
    assert.equal(done.status, 200);
    assert.ok(done.data.booking.finalFare > 0);
    assert.ok(done.data.booking.commissionAmount > 0);

    // Confirm cash payment
    const paid = await api(`/api/v1/bookings/${autoBookingId}/confirm-payment`, autoDriverToken, {
      method: 'POST',
    });
    assert.equal(paid.status, 200);

    // Check Driver's Payment Pending (commissionDue)
    const earnBefore = await api<{ commissionDue: number }>('/api/v1/drivers/earnings', autoDriverToken);
    assert.equal(earnBefore.status, 200);
    assert.equal(earnBefore.data.commissionDue, done.data.booking.commissionAmount);

    // Admin collects the pending commission
    const collect = await api(`/api/v1/admin/drivers/${autoDriverId}/collect-commission`, adminToken, {
      method: 'POST',
      body: JSON.stringify({ amount: earnBefore.data.commissionDue, paymentRef: 'UPI-TEST-123456' }),
    });
    assert.equal(collect.status, 200);

    const earnAfter = await api<{ commissionDue: number }>('/api/v1/drivers/earnings', autoDriverToken);
    assert.equal(earnAfter.data.commissionDue, 0);
  });

  it('6. JCB HOURLY_SITE booking with Pause/Resume + 0% Commission for Subscription driver', async () => {
    const created = await api<{ booking: any }>('/api/v1/bookings', customerToken, {
      method: 'POST',
      body: JSON.stringify({
        categoryId: jcbCatId,
        pickupLat: 8.4418,
        pickupLng: 77.6054,
        pickupAddress: 'Eruvadi Construction Site',
        estimatedHours: 2,
        workNotes: 'Foundation trenching',
        paymentMethod: 'CASH',
      }),
    });
    assert.equal(created.status, 201);
    const jcbBookingId = created.data.booking.id;
    const otp = created.data.booking.startOtp;

    assert.equal((await api(`/api/v1/bookings/${jcbBookingId}/accept`, jcbDriverToken, { method: 'POST' })).status, 200);
    assert.equal((await api(`/api/v1/bookings/${jcbBookingId}/arrive`, jcbDriverToken, { method: 'POST' })).status, 200);
    assert.equal(
      (await api(`/api/v1/bookings/${jcbBookingId}/start`, jcbDriverToken, {
        method: 'POST',
        body: JSON.stringify({ otp }),
      })).status,
      200
    );
    assert.equal((await api(`/api/v1/bookings/${jcbBookingId}/pause`, jcbDriverToken, { method: 'POST' })).status, 200);
    assert.equal((await api(`/api/v1/bookings/${jcbBookingId}/resume`, jcbDriverToken, { method: 'POST' })).status, 200);

    const done = await api<{ booking: any }>(`/api/v1/bookings/${jcbBookingId}/complete`, jcbDriverToken, {
      method: 'POST',
    });
    assert.equal(done.status, 200);
    assert.equal(done.data.booking.commissionAmount, 0, 'Subscription driver must pay 0% commission');
    assert.equal(done.data.booking.driverEarning, done.data.booking.finalFare);
  });

  it('7. Ride History returns bookings for both Customer and Driver', async () => {
    const cHist = await api<{ bookings: any[] }>('/api/v1/bookings', customerToken);
    assert.equal(cHist.status, 200);
    assert.ok(cHist.data.bookings.length >= 2);

    const dHist = await api<{ bookings: any[] }>('/api/v1/bookings', autoDriverToken);
    assert.equal(dHist.status, 200);
    assert.ok(dHist.data.bookings.length >= 1);
  });

  it('8. Separate Pre-Booking 5-hour rule: >5h is Admin-only, <=5h opens to Drivers automatically', async () => {
    // Case A: Pre-booking 24 hours from now (> 5h -> Admin ONLY, hidden from drivers)
    const tomorrowIso = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();
    const createdFar = await api<{ booking: any; dispatchedToDrivers: number }>(
      '/api/v1/bookings',
      customerToken,
      {
        method: 'POST',
        body: JSON.stringify({
          categoryId: jcbCatId,
          pickupLat: 8.4418,
          pickupLng: 77.6054,
          pickupAddress: 'Eruvadi Farm Site (Tomorrow)',
          estimatedHours: 3,
          workNotes: 'Tomorrow afternoon clearing',
          paymentMethod: 'CASH',
          isScheduled: true,
          scheduledAt: tomorrowIso,
        }),
      }
    );
    assert.equal(createdFar.status, 201);
    assert.equal(createdFar.data.booking.status, 'SCHEDULED');
    assert.equal(createdFar.data.dispatchedToDrivers, 0);
    const farPbId = createdFar.data.booking.id;

    // Must NOT appear in instant open queue OR driver /scheduled/open (>5h away)
    const instantOpen = await api<{ bookings: any[] }>('/api/v1/bookings/open/available', jcbDriverToken);
    assert.equal(instantOpen.data.bookings.some((b) => b.id === farPbId), false);
    const schedOpenFar = await api<{ bookings: any[] }>('/api/v1/bookings/scheduled/open', jcbDriverToken);
    assert.equal(schedOpenFar.data.bookings.some((b) => b.id === farPbId), false, 'Driver must NOT see >5h pre-booking');

    // Driver trying to accept >5h pre-booking directly must be rejected with 403
    const driverEarlyAccept = await api(`/api/v1/bookings/${farPbId}/accept`, jcbDriverToken, {
      method: 'POST',
    });
    assert.equal(driverEarlyAccept.status, 403);

    // MUST appear in Admin's dedicated /admin/prebookings queue & Admin CAN assign it
    const adminPb = await api<{ prebookings: any[] }>('/api/v1/admin/prebookings', adminToken);
    assert.equal(adminPb.data.prebookings.some((b) => b.id === farPbId), true);
    const assigned = await api(`/api/v1/admin/prebookings/${farPbId}/assign`, adminToken, {
      method: 'POST',
      body: JSON.stringify({ driverId: jcbDriverId }),
    });
    assert.equal(assigned.status, 200);

    // Case B: Pre-booking 3 hours from now (<= 5h -> automatically visible to drivers & claimable!)
    const in3HoursIso = new Date(Date.now() + 3 * 60 * 60 * 1000).toISOString();
    const createdNear = await api<{ booking: any }>('/api/v1/bookings', customerToken, {
      method: 'POST',
      body: JSON.stringify({
        categoryId: jcbCatId,
        pickupLat: 8.4418,
        pickupLng: 77.6054,
        pickupAddress: 'Eruvadi Near-Window Site',
        estimatedHours: 2,
        paymentMethod: 'CASH',
        isScheduled: true,
        scheduledAt: in3HoursIso,
      }),
    });
    assert.equal(createdNear.status, 201);
    const nearPbId = createdNear.data.booking.id;

    const schedOpenNear = await api<{ bookings: any[] }>('/api/v1/bookings/scheduled/open', jcbDriverToken);
    assert.equal(schedOpenNear.data.bookings.some((b) => b.id === nearPbId), true, 'Driver MUST see <=5h unassigned pre-booking');

    const driverClaim = await api<{ booking: any }>(`/api/v1/bookings/${nearPbId}/accept`, jcbDriverToken, {
      method: 'POST',
    });
    assert.equal(driverClaim.status, 200);
    assert.equal(driverClaim.data.booking.status, 'DRIVER_ASSIGNED');
  });

  it('9. Customer rates driver (1-5 stars) -> blocks duplicate rating -> updates driver ratingAvg', async () => {
    const rated = await api<{ ok: boolean; score: number; driverRatingAvg: number }>(
      `/api/v1/bookings/${autoBookingId}/rate`,
      customerToken,
      {
        method: 'POST',
        body: JSON.stringify({ score: 4, comment: 'Smooth and polite auto ride' }),
      }
    );
    assert.equal(rated.status, 201);
    assert.equal(rated.data.score, 4);
    assert.equal(rated.data.driverRatingAvg, 4);

    // Duplicate rating on same booking must be rejected with 409
    const dup = await api(`/api/v1/bookings/${autoBookingId}/rate`, customerToken, {
      method: 'POST',
      body: JSON.stringify({ score: 5 }),
    });
    assert.equal(dup.status, 409);

    // Driver's /earnings reflects updated ratingAvg = 4
    const earn = await api<{ ratingAvg: number }>('/api/v1/drivers/earnings', autoDriverToken);
    assert.equal(earn.status, 200);
    assert.equal(earn.data.ratingAvg, 4);
  });

  it('10. 30-min Pre-Booking Reminder Job fires FCM/Socket reminder once and deduplicates', async () => {
    // Register mock FCM token for JCB driver
    const fcm = await api('/api/v1/auth/fcm-token', jcbDriverToken, {
      method: 'POST',
      body: JSON.stringify({ fcmToken: 'mock_device_fcm_token_1234567890' }),
    });
    assert.equal(fcm.status, 200);

    // Create a pre-booking starting in 20 minutes (inside the 30-min reminder window)
    const in20Min = new Date(Date.now() + 20 * 60 * 1000).toISOString();
    const created = await api<{ booking: any }>('/api/v1/bookings', customerToken, {
      method: 'POST',
      body: JSON.stringify({
        categoryId: jcbCatId,
        pickupLat: 8.4418,
        pickupLng: 77.6054,
        pickupAddress: 'Eruvadi Urgent Site',
        estimatedHours: 1,
        paymentMethod: 'CASH',
        isScheduled: true,
        scheduledAt: in20Min,
      }),
    });
    assert.equal(created.status, 201);
    const soonPbId = created.data.booking.id;

    // Assign JCB operator
    const assigned = await api(`/api/v1/admin/prebookings/${soonPbId}/assign`, adminToken, {
      method: 'POST',
      body: JSON.stringify({ driverId: jcbDriverId }),
    });
    assert.equal(assigned.status, 200);

    // Trigger reminder job -> must process soonPbId
    const run1 = await api<{ processed: number; bookingIds: string[] }>(
      '/api/v1/admin/prebookings/run-reminders',
      adminToken,
      { method: 'POST' }
    );
    assert.equal(run1.status, 200);
    assert.equal(run1.data.bookingIds.includes(soonPbId), true);

    // Run a second time -> must NOT double-send (deduplicated via reminder_sent_at)
    const run2 = await api<{ processed: number; bookingIds: string[] }>(
      '/api/v1/admin/prebookings/run-reminders',
      adminToken,
      { method: 'POST' }
    );
    assert.equal(run2.status, 200);
    assert.equal(run2.data.bookingIds.includes(soonPbId), false);
  });
});
