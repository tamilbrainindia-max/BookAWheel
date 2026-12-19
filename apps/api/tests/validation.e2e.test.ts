import { before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';

const API = process.env.TEST_API_URL || 'http://localhost:4500';
const DB_TEXT = /syntax|constraint|violates|relation|column|uuid/i;

async function api(path: string, token: string | null, body?: unknown) {
  const res = await fetch(`${API}/api/v1${path}`, {
    method: body === undefined ? 'GET' : 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: res.status, data: (await res.json().catch(() => ({}))) as any };
}

async function register(role: 'CUSTOMER' | 'DRIVER' = 'CUSTOMER') {
  const phone = `7${Math.floor(1e8 + Math.random() * 9e8)}`;
  const res = await api('/auth/register', null, { name: 'Validation Test', phone, pin: '4821', role });
  assert.equal(res.status, 201);
  return { token: res.data.token as string, id: res.data.user.id as string };
}

describe('Input limits and safe error messages', () => {
  let adminToken = '';
  let categoryId = '';
  const inDays = (days: number) => new Date(Date.now() + days * 864e5).toISOString();
  const ride = (extra: object = {}) => ({
    categoryId,
    pickupLat: 8.4426,
    pickupLng: 77.5677,
    pickupAddress: 'Test pickup',
    dropLat: 8.3869,
    dropLng: 77.6147,
    ...extra,
  });

  before(async () => {
    const admin = await api('/auth/login', null, {
      phone: '9999999999',
      pin: process.env.TEST_ADMIN_PIN || '1234',
    });
    assert.equal(admin.status, 200, 'Admin login is needed for these tests (set TEST_ADMIN_PIN)');
    adminToken = admin.data.token;
    const cats = await api('/categories', null);
    categoryId = cats.data.categories.find((c: { slug: string }) => c.slug === 'auto').id;
  });

  it('refuses impossible map locations everywhere they are accepted', async () => {
    const customer = await register();
    for (const bad of [{ pickupLat: 999 }, { pickupLng: -181 }, { dropLat: -90.1 }, { dropLng: 200 }]) {
      assert.equal((await api('/bookings', customer.token, ride(bad))).status, 400);
      assert.equal((await api('/categories/estimate', null, ride(bad))).status, 400);
    }
    const driver = await register('DRIVER');
    assert.equal((await api('/drivers/location', driver.token, { lat: 999, lng: 77 })).status, 400);
  });

  it('accepts pre-bookings from 10 minutes to 90 days ahead only', async () => {
    const customer = await register();
    const book = (scheduledAt: string) =>
      api('/bookings', customer.token, ride({ isScheduled: true, scheduledAt }));
    assert.equal((await book(inDays(3650))).status, 400);
    assert.equal((await book(inDays(91))).status, 400);
    const tooSoon = await book(new Date(Date.now() + 5 * 60_000).toISOString());
    assert.equal(tooSoon.status, 400);
    assert.match(tooSoon.data.error, /10 minutes/);
    assert.equal((await book(inDays(89))).status, 201);
  });

  it('allows 3 active rides and 10 pre-bookings per customer, even for parallel requests', async () => {
    const customer = await register();
    const rides = await Promise.all(
      Array.from({ length: 8 }, () => api('/bookings', customer.token, ride()))
    );
    const created = rides.filter((r) => r.status === 201);
    assert.equal(created.length, 3);
    assert.ok(rides.filter((r) => r.status !== 201).every((r) => r.status === 409));

    const pre = await Promise.all(
      Array.from({ length: 13 }, () =>
        api('/bookings', customer.token, ride({ isScheduled: true, scheduledAt: inDays(2) }))
      )
    );
    assert.equal(pre.filter((r) => r.status === 201).length, 10);

    // Cancelling one frees a place
    const cancel = await api(`/bookings/${created[0].data.booking.id}/cancel`, customer.token, {});
    assert.equal(cancel.status, 200);
    assert.equal((await api('/bookings', customer.token, ride())).status, 201);
  });

  it('answers malformed IDs with a clean 400', async () => {
    const customer = await register();
    const driver = await register('DRIVER');
    const results = [
      await api('/bookings/abc', customer.token),
      await api('/bookings/abc/route', customer.token),
      await api('/bookings/abc/cancel', customer.token, {}),
      await api('/bookings/abc/accept', driver.token, {}),
      await api('/admin/bookings/abc/reset-otp', adminToken, {}),
      await api('/admin/drivers/abc/collect-commission', adminToken, { amount: 5 }),
      await api('/admin/drivers/abc', adminToken),
    ];
    for (const r of results) {
      assert.equal(r.status, 400);
      assert.doesNotMatch(String(r.data.error), DB_TEXT);
    }
    assert.equal((await api(`/bookings/${randomUUID()}`, customer.token)).status, 404);
  });

  it('keeps admin routes closed to other roles when the ID is malformed', async () => {
    const customer = await register();
    assert.equal((await api('/admin/drivers/abc', customer.token)).status, 403);
    assert.equal((await api('/admin/drivers/abc', null)).status, 401);
  });

  it('refuses a subscription for an unknown driver', async () => {
    const res = await api(`/admin/drivers/${randomUUID()}/activate-subscription`, adminToken, {
      days: 7,
      amount: 100,
    });
    assert.equal(res.status, 404);
    assert.equal(res.data.error, 'Driver not found');
  });

  it('never shows database text to users on an unexpected failure', async () => {
    // PostgreSQL cannot store a NUL character, so this reaches the database and fails there
    const customer = await register();
    const res = await api('/bookings', customer.token, ride({ pickupAddress: 'a\u0000b' }));
    assert.equal(res.status, 500);
    assert.equal(res.data.error, 'Something went wrong. Please try again.');
  });
});
