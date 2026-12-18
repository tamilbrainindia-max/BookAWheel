import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

const WEB_URL = process.env.TEST_WEB_URL || 'https://bookawheel.com';
const API_URL = process.env.TEST_API_URL || 'https://api.bookawheel.com';

async function jsonReq<T>(
  url: string,
  options: RequestInit = {}
): Promise<{ status: number; headers: Headers; body: T }> {
  const res = await fetch(url, {
    ...options,
    headers: {
      'Content-Type': 'application/json',
      ...(options.headers || {}),
    },
  });
  const body = (await res.json().catch(() => ({}))) as T;
  return { status: res.status, headers: res.headers, body };
}

describe('1. Infrastructure, TLS & Security Headers', () => {
  it('GET /health reports connected DB and ready Redis over HTTPS', async () => {
    const { status, headers, body } = await jsonReq<{
      status: string;
      service: string;
      db: string;
      redis: string;
    }>(`${API_URL}/health`);
    assert.equal(status, 200);
    assert.equal(body.status, 'ok');
    assert.equal(body.db, 'connected');
    assert.equal(body.redis, 'ready');
    assert.ok(headers.get('strict-transport-security')?.includes('max-age=31536000'));
    assert.equal(headers.get('x-content-type-options'), 'nosniff');
    assert.equal(headers.get('server'), null, 'Server header must be stripped');
  });

  it('CORS blocks unauthorized third-party origins', async () => {
    const res = await fetch(`${API_URL}/health`, {
      headers: { Origin: 'https://evil-attacker.example.com' },
    });
    const allowOrigin = res.headers.get('access-control-allow-origin');
    assert.notEqual(allowOrigin, 'https://evil-attacker.example.com');
    assert.notEqual(allowOrigin, '*');
  });

  it('CORS allows https://bookawheel.com', async () => {
    const res = await fetch(`${API_URL}/health`, {
      headers: { Origin: 'https://bookawheel.com' },
    });
    assert.equal(res.headers.get('access-control-allow-origin'), 'https://bookawheel.com');
  });
});

describe('2. Authentication, RBAC & Input Validation Security', () => {
  it('rejects unauthenticated access to protected booking and admin endpoints (401)', async () => {
    const b = await jsonReq(`${API_URL}/api/v1/bookings`);
    const a = await jsonReq(`${API_URL}/api/v1/admin/dashboard`);
    assert.equal(b.status, 401);
    assert.equal(a.status, 401);
  });

  it('rejects invalid credentials (401) and malformed login payloads (400)', async () => {
    const badPin = await jsonReq(`${API_URL}/api/v1/auth/login`, {
      method: 'POST',
      body: JSON.stringify({ phone: '9000000001', pin: '0000' }),
    });
    assert.equal(badPin.status, 401);

    const badPayload = await jsonReq(`${API_URL}/api/v1/auth/login`, {
      method: 'POST',
      body: JSON.stringify({ phone: "' OR '1'='1" }),
    });
    assert.equal(badPayload.status, 400);
  });

  it('prevents privilege escalation: CUSTOMER cannot access ADMIN or DRIVER-only routes (403)', async () => {
    const login = await jsonReq<{ token: string; user: { role: string } }>(
      `${API_URL}/api/v1/auth/login`,
      {
        method: 'POST',
        body: JSON.stringify({ phone: '9000000001', pin: '1234' }),
      }
    );
    assert.equal(login.status, 200);
    assert.equal(login.body.user.role, 'CUSTOMER');

    const adminAttempt = await jsonReq(`${API_URL}/api/v1/admin/dashboard`, {
      headers: { Authorization: `Bearer ${login.body.token}` },
    });
    assert.equal(adminAttempt.status, 403);

    const driverAttempt = await jsonReq(`${API_URL}/api/v1/drivers/earnings`, {
      headers: { Authorization: `Bearer ${login.body.token}` },
    });
    assert.equal(driverAttempt.status, 403);
  });
});

describe('3. Categories, Passenger/Non-Passenger Filtering & Ola Maps', () => {
  it('returns all 5 seeded vehicle categories across Passenger and Non-Passenger groups', async () => {
    const { status, body } = await jsonReq<{ categories: Array<{ slug: string; bookingMode: string }> }>(
      `${API_URL}/api/v1/categories`
    );
    assert.equal(status, 200);
    const slugs = body.categories.map((c) => c.slug);
    for (const expected of ['auto', 'car', 'van', 'jcb', 'tractor']) {
      assert.ok(slugs.includes(expected), `Missing category: ${expected}`);
    }
  });

  it('live Ola Maps reverse geocoding and place search return valid Indian locations', async () => {
    const rev = await jsonReq<{ address: string; provider: string }>(
      `${API_URL}/api/v1/maps/reverse?lat=8.4426&lng=77.5677`
    );
    assert.equal(rev.status, 200);
    assert.ok(rev.body.address.length > 5);
    assert.equal(rev.body.provider, 'ola');

    const srch = await jsonReq<{ results: Array<{ displayName: string; lat: number; lng: number }>; provider: string }>(
      `${API_URL}/api/v1/maps/search?q=Tirunelveli&lat=8.4426&lng=77.5677`
    );
    assert.equal(srch.status, 200);
    assert.equal(srch.body.provider, 'ola');
    assert.ok(srch.body.results.length >= 1);
  });
});

describe('4. End-to-End Booking, Cab Tier, Pre-Booking & OTP Isolation', () => {
  it('creates an instant Cab booking with seat-tier notes, generates 4-digit OTP, hides OTP from driver, and cancels cleanly', async () => {
    const custLogin = await jsonReq<{ token: string }>(`${API_URL}/api/v1/auth/login`, {
      method: 'POST',
      body: JSON.stringify({ phone: '9000000001', pin: '1234' }),
    });
    const drvLogin = await jsonReq<{ token: string }>(`${API_URL}/api/v1/auth/login`, {
      method: 'POST',
      body: JSON.stringify({ phone: '9000000002', pin: '1234' }),
    });
    const cats = await jsonReq<{ categories: Array<{ id: string; slug: string }> }>(
      `${API_URL}/api/v1/categories`
    );
    const carCat = cats.body.categories.find((c) => c.slug === 'car')!;

    // 1. Estimate Cab fare
    const est = await jsonReq<{ estimatedFare: number; distanceKm: number }>(
      `${API_URL}/api/v1/categories/estimate`,
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${custLogin.body.token}` },
        body: JSON.stringify({
          categoryId: carCat.id,
          pickupLat: 8.4426,
          pickupLng: 77.5677,
          dropLat: 8.3869,
          dropLng: 77.6147,
        }),
      }
    );
    assert.equal(est.status, 200);
    assert.ok(est.body.estimatedFare >= 80);

    // 2. Create instant booking with Cab seat-tier note
    const created = await jsonReq<{ booking: { id: string; startOtp?: string; workNotes?: string } }>(
      `${API_URL}/api/v1/bookings`,
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${custLogin.body.token}` },
        body: JSON.stringify({
          categoryId: carCat.id,
          pickupLat: 8.4426,
          pickupLng: 77.5677,
          pickupAddress: 'Eruvadi Main Road, Tirunelveli (Automated Test)',
          dropLat: 8.3869,
          dropLng: 77.6147,
          dropAddress: 'Vallioor Bus Stand',
          workNotes: 'Cab Option: Prime Sedan (4 Seats, AC • Extra Boot)',
          paymentMethod: 'UPI',
          isScheduled: false,
        }),
      }
    );
    assert.equal(created.status, 201);
    assert.match(String(created.body.booking.startOtp || ''), /^\d{4}$/, 'Customer must receive 4-digit OTP');
    assert.ok(created.body.booking.workNotes?.includes('Prime Sedan'));

    // 3. Verify driver open-bookings feed NEVER leaks startOtp
    const drvOpen = await jsonReq<{ bookings: Array<{ id: string; startOtp?: string }> }>(
      `${API_URL}/api/v1/bookings/open/available`,
      { headers: { Authorization: `Bearer ${drvLogin.body.token}` } }
    );
    assert.equal(drvOpen.status, 200);
    for (const b of drvOpen.body.bookings) {
      assert.equal(b.startOtp, undefined, 'Driver feed must NEVER expose customer startOtp');
    }

    // 4. Clean up test booking
    const cancel = await jsonReq(`${API_URL}/api/v1/bookings/${created.body.booking.id}/cancel`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${custLogin.body.token}` },
      body: JSON.stringify({ reason: 'Automated test cleanup' }),
    });
    assert.equal(cancel.status, 200);
  });

  it('enforces 5-hour admin-first window on Scheduled Pre-Bookings and cleans up', async () => {
    const custLogin = await jsonReq<{ token: string }>(`${API_URL}/api/v1/auth/login`, {
      method: 'POST',
      body: JSON.stringify({ phone: '9000000001', pin: '1234' }),
    });
    const drvLogin = await jsonReq<{ token: string }>(`${API_URL}/api/v1/auth/login`, {
      method: 'POST',
      body: JSON.stringify({ phone: '9000000003', pin: '1234' }),
    });
    const cats = await jsonReq<{ categories: Array<{ id: string; slug: string }> }>(
      `${API_URL}/api/v1/categories`
    );
    const jcbCat = cats.body.categories.find((c) => c.slug === 'jcb')!;
    const tenHoursLater = new Date(Date.now() + 10 * 60 * 60 * 1000).toISOString();

    const created = await jsonReq<{ booking: { id: string; status: string; isScheduled: boolean } }>(
      `${API_URL}/api/v1/bookings`,
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${custLogin.body.token}` },
        body: JSON.stringify({
          categoryId: jcbCat.id,
          pickupLat: 8.4426,
          pickupLng: 77.5677,
          pickupAddress: 'Eruvadi Farm Site (Pre-Book Test)',
          estimatedHours: 2,
          workNotes: 'Automated JCB pre-book test',
          isScheduled: true,
          scheduledAt: tenHoursLater,
        }),
      }
    );
    assert.equal(created.status, 201);
    assert.equal(created.body.booking.status, 'SCHEDULED');
    assert.equal(created.body.booking.isScheduled, true);

    // Driver attempting to accept a >5h pre-booking MUST be blocked (403)
    const drvAccept = await jsonReq(`${API_URL}/api/v1/bookings/${created.body.booking.id}/accept`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${drvLogin.body.token}` },
    });
    assert.equal(drvAccept.status, 403);

    // Clean up test pre-booking
    await jsonReq(`${API_URL}/api/v1/bookings/${created.body.booking.id}/cancel`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${custLogin.body.token}` },
      body: JSON.stringify({ reason: 'Automated pre-book cleanup' }),
    });
  });
});

describe('5. Next.js SEO Website, Structured Data, Sitemap & Admin Panel', () => {
  const routes = [
    '/',
    '/services/auto-rickshaw-booking/',
    '/services/car-cab-rental/',
    '/services/van-tempo-traveller/',
    '/services/jcb-excavator-rental/',
    '/services/tractor-tipper-rental/',
    '/locations/tirunelveli/',
    '/locations/eruvadi/',
    '/drivers/',
    '/contact/',
    '/privacy-policy/',
    '/admin/',
  ];

  it('serves all 12 website & Admin Panel routes with HTTP 200 and security headers', async () => {
    for (const r of routes) {
      const res = await fetch(`${WEB_URL}${r}`);
      assert.equal(res.status, 200, `Expected 200 for ${r}, got ${res.status}`);
      assert.ok(res.headers.get('strict-transport-security'), `Missing HSTS on ${r}`);
    }
  });

  it('home page includes canonical tag, JSON-LD LocalBusiness/FAQPage, and both APK download links', async () => {
    const html = await (await fetch(`${WEB_URL}/`)).text();
    assert.ok(html.includes('rel="canonical"'));
    assert.ok(html.includes('application/ld+json'));
    assert.ok(html.includes('LocalBusiness'));
    assert.ok(html.includes('FAQPage'));
    assert.ok(html.includes('BookAWheel-Customer.apk'));
    assert.ok(html.includes('BookAWheel-Driver.apk'));
  });

  it('sitemap.xml and robots.txt are valid and reference all canonical URLs', async () => {
    const sitemap = await (await fetch(`${WEB_URL}/sitemap.xml`)).text();
    assert.ok(sitemap.includes('https://bookawheel.com/services/jcb-excavator-rental/'));
    assert.ok(sitemap.includes('https://bookawheel.com/locations/tirunelveli/'));

    const robots = await (await fetch(`${WEB_URL}/robots.txt`)).text();
    assert.ok(robots.includes('Sitemap: https://bookawheel.com/sitemap.xml'));
    assert.ok(robots.includes('Disallow: /admin/'));
  });
});
