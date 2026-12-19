import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const WEB_URL = process.env.TEST_WEB_URL || 'https://bookawheel.com';
const API_URL = process.env.TEST_API_URL || 'https://api.bookawheel.com';
const DEMO_PIN = process.env.TEST_DEMO_PIN || '';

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

  it('rejects default README PIN 1234 on live Admin & Demo accounts (401)', async () => {
    for (const phone of ['9999999999', '9000000001', '9000000002', '9000000003']) {
      const res = await jsonReq(`${API_URL}/api/v1/auth/login`, {
        method: 'POST',
        body: JSON.stringify({ phone, pin: '1234' }),
      });
      assert.equal(res.status, 401, `Default PIN 1234 must be rejected on live account ${phone}`);
    }
  });

  it('prevents privilege escalation: CUSTOMER cannot access ADMIN or DRIVER-only routes (403)', async () => {
    const login = await jsonReq<{ token: string; user: { role: string } }>(
      `${API_URL}/api/v1/auth/login`,
      {
        method: 'POST',
        body: JSON.stringify({ phone: '9000000001', pin: DEMO_PIN }),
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
      body: JSON.stringify({ phone: '9000000001', pin: DEMO_PIN }),
    });
    const drvLogin = await jsonReq<{ token: string }>(`${API_URL}/api/v1/auth/login`, {
      method: 'POST',
      body: JSON.stringify({ phone: '9000000002', pin: DEMO_PIN }),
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
      body: JSON.stringify({ phone: '9000000001', pin: DEMO_PIN }),
    });
    const drvLogin = await jsonReq<{ token: string }>(`${API_URL}/api/v1/auth/login`, {
      method: 'POST',
      body: JSON.stringify({ phone: '9000000003', pin: DEMO_PIN }),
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

describe('6. Acting Driver Category, Fare Estimate & Booking Flow', () => {
  it('exposes Acting Driver category under PASSENGER (HOURLY_SITE) and estimates/creates/cancels cleanly', async () => {
    const custLogin = await jsonReq<{ token: string }>(`${API_URL}/api/v1/auth/login`, {
      method: 'POST',
      body: JSON.stringify({ phone: '9000000001', pin: DEMO_PIN }),
    });
    assert.equal(custLogin.status, 200);

    const cats = await jsonReq<{
      categories: Array<{ id: string; slug: string; bookingMode: string; perHourRate: number; vehicleGroup?: string }>;
    }>(`${API_URL}/api/v1/categories`);
    const acting = cats.body.categories.find((c) => c.slug === 'acting-driver');
    assert.ok(acting, 'acting-driver category must exist');
    assert.equal(acting.bookingMode, 'HOURLY_SITE');
    assert.ok(Number(acting.perHourRate) >= 200);

    const est = await jsonReq<{ estimatedFare: number }>(`${API_URL}/api/v1/categories/estimate`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${custLogin.body.token}` },
      body: JSON.stringify({
        categoryId: acting.id,
        pickupLat: 8.4426,
        pickupLng: 77.5677,
        estimatedHours: 4,
      }),
    });
    assert.equal(est.status, 200);
    assert.ok(est.body.estimatedFare >= 800);

    const created = await jsonReq<{ booking: { id: string; startOtp?: string; workNotes?: string } }>(
      `${API_URL}/api/v1/bookings`,
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${custLogin.body.token}` },
        body: JSON.stringify({
          categoryId: acting.id,
          pickupLat: 8.4426,
          pickupLng: 77.5677,
          pickupAddress: 'Eruvadi Main Rd (Acting Driver Automated Test)',
          estimatedHours: 4,
          workNotes: 'Acting Driver • Customer Vehicle: Automatic Car',
          paymentMethod: 'CASH',
          isScheduled: false,
        }),
      }
    );
    assert.equal(created.status, 201);
    assert.match(String(created.body.booking.startOtp || ''), /^\d{4}$/);
    assert.ok(created.body.booking.workNotes?.includes('Automatic Car'));

    const cancel = await jsonReq(`${API_URL}/api/v1/bookings/${created.body.booking.id}/cancel`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${custLogin.body.token}` },
      body: JSON.stringify({ reason: 'Automated Acting Driver test cleanup' }),
    });
    assert.equal(cancel.status, 200);
  });
});

describe('7. S3 KYC Upload Security, Mandatory Selfie & Acting Driver KYC Validation', () => {
  it('blocks unauthenticated (401) and CUSTOMER (403) access to /api/v1/drivers/upload-doc', async () => {
    const noAuth = await fetch(`${API_URL}/api/v1/drivers/upload-doc?docType=selfie`, {
      method: 'POST',
    });
    assert.equal(noAuth.status, 401);

    const custLogin = await jsonReq<{ token: string }>(`${API_URL}/api/v1/auth/login`, {
      method: 'POST',
      body: JSON.stringify({ phone: '9000000001', pin: DEMO_PIN }),
    });
    const custAttempt = await fetch(`${API_URL}/api/v1/drivers/upload-doc?docType=selfie`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${custLogin.body.token}` },
    });
    assert.equal(custAttempt.status, 403);
  });

  it('rejects non-image/script MIME types on KYC upload and keeps S3 bucket 100% private', async () => {
    const drvLogin = await jsonReq<{ token: string }>(`${API_URL}/api/v1/auth/login`, {
      method: 'POST',
      body: JSON.stringify({ phone: '9000000002', pin: DEMO_PIN }),
    });
    assert.equal(drvLogin.status, 200);

    // 1. Attempt to upload HTML/script file — MUST be rejected (never 200/201)
    const badForm = new FormData();
    badForm.append('file', new Blob(['<script>alert(1)</script>'], { type: 'text/html' }), 'evil.html');
    const badRes = await fetch(`${API_URL}/api/v1/drivers/upload-doc?docType=selfie`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${drvLogin.body.token}` },
      body: badForm,
    });
    assert.ok(badRes.status >= 400 && badRes.status < 500 || badRes.status === 500, 'Non-image upload must be rejected');
    assert.notEqual(badRes.status, 200);
    assert.notEqual(badRes.status, 201);

    // 2. Upload valid 1x1 PNG selfie -> returns private S3 key, direct S3 HTTP GET must be 403 Forbidden
    const pngBytes = Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aRX0AAAAASUVORK5CYII=',
      'base64'
    );
    const okForm = new FormData();
    okForm.append('file', new Blob([pngBytes], { type: 'image/png' }), 'selfie-test.png');
    const okRes = await fetch(`${API_URL}/api/v1/drivers/upload-doc?docType=selfie`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${drvLogin.body.token}` },
      body: okForm,
    });
    assert.ok(okRes.status === 200 || okRes.status === 201, `Expected 200/201, got ${okRes.status}`);
    const okJson = (await okRes.json()) as { url: string; storage?: string };
    assert.ok(
      okJson.url.startsWith('s3://bookawheel-kyc-038740786516/drivers/'),
      `Expected private S3 URI, got ${okJson.url}`
    );

    const s3Key = okJson.url.replace('s3://bookawheel-kyc-038740786516/', '');
    const directS3 = await fetch(
      `https://bookawheel-kyc-038740786516.s3.ap-southeast-2.amazonaws.com/${s3Key}`
    );
    assert.equal(directS3.status, 403, 'Private KYC S3 bucket must deny direct unauthenticated access');
  });

  it('enforces mandatory Selfie & License on KYC submission and RC Book for vehicle drivers', async () => {
    const drvLogin = await jsonReq<{ token: string }>(`${API_URL}/api/v1/auth/login`, {
      method: 'POST',
      body: JSON.stringify({ phone: '9000000002', pin: DEMO_PIN }),
    });

    // Missing selfieUrl & licenseDocUrl -> 400
    const missingDocs = await jsonReq(`${API_URL}/api/v1/drivers/kyc`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${drvLogin.body.token}` },
      body: JSON.stringify({
        isActingDriver: true,
        licenseNo: 'TN72-2025-TEST01',
      }),
    });
    assert.equal(missingDocs.status, 400);

    // With-vehicle driver missing rcDocUrl -> 400
    const missingRc = await jsonReq(`${API_URL}/api/v1/drivers/kyc`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${drvLogin.body.token}` },
      body: JSON.stringify({
        isActingDriver: false,
        licenseNo: 'TN72-2025-TEST01',
        selfieUrl: 'kyc/test/selfie.png',
        licenseDocUrl: 'kyc/test/license.png',
        regNumber: 'TN-72-ZZ-0001',
        model: 'Bajaj Auto',
      }),
    });
    assert.equal(missingRc.status, 400);
  });
});

describe('8. Admin Driver View/Edit RBAC, Presigned S3 & Post-Ride Rating Security', () => {
  it('blocks non-admin access to GET/PATCH /api/v1/admin/drivers/:id (401/403)', async () => {
    const fakeId = '00000000-0000-0000-0000-000000000001';
    const unauth = await jsonReq(`${API_URL}/api/v1/admin/drivers/${fakeId}`);
    assert.equal(unauth.status, 401);

    const custLogin = await jsonReq<{ token: string }>(`${API_URL}/api/v1/auth/login`, {
      method: 'POST',
      body: JSON.stringify({ phone: '9000000001', pin: DEMO_PIN }),
    });
    const custGet = await jsonReq(`${API_URL}/api/v1/admin/drivers/${fakeId}`, {
      headers: { Authorization: `Bearer ${custLogin.body.token}` },
    });
    assert.equal(custGet.status, 403);

    const drvLogin = await jsonReq<{ token: string }>(`${API_URL}/api/v1/auth/login`, {
      method: 'POST',
      body: JSON.stringify({ phone: '9000000002', pin: DEMO_PIN }),
    });
    const drvPatch = await jsonReq(`${API_URL}/api/v1/admin/drivers/${fakeId}`, {
      method: 'PATCH',
      headers: { Authorization: `Bearer ${drvLogin.body.token}` },
      body: JSON.stringify({ kycStatus: 'APPROVED' }),
    });
    assert.equal(drvPatch.status, 403);
  });

  it('allows Admin to view driver detail + history and rejects invalid PATCH enum values', async () => {
    const adminPin = process.env.TEST_ADMIN_PIN;
    if (!adminPin) return; // Skip live admin credential check when TEST_ADMIN_PIN is not set in env

    const admLogin = await jsonReq<{ token: string }>(`${API_URL}/api/v1/auth/login`, {
      method: 'POST',
      body: JSON.stringify({ phone: '9999999999', pin: adminPin }),
    });
    assert.equal(admLogin.status, 200);

    const list = await jsonReq<{ drivers: Array<{ id: string }> }>(`${API_URL}/api/v1/admin/drivers`, {
      headers: { Authorization: `Bearer ${admLogin.body.token}` },
    });
    assert.equal(list.status, 200);
    assert.ok(list.body.drivers.length > 0);

    const driverId = list.body.drivers[0].id;
    const detail = await jsonReq<{ driver: Record<string, any>; history: unknown[] }>(
      `${API_URL}/api/v1/admin/drivers/${driverId}`,
      { headers: { Authorization: `Bearer ${admLogin.body.token}` } }
    );
    assert.equal(detail.status, 200);
    assert.equal(detail.body.driver.id, driverId);
    assert.ok(Array.isArray(detail.body.history));

    const badPatch = await jsonReq(`${API_URL}/api/v1/admin/drivers/${driverId}`, {
      method: 'PATCH',
      headers: { Authorization: `Bearer ${admLogin.body.token}` },
      body: JSON.stringify({ kycStatus: 'INVALID_STATUS' }),
    });
    assert.equal(badPatch.status, 400);
  });

  it('enforces post-ride rating RBAC (driver cannot rate) and score bounds (1-5)', async () => {
    const custLogin = await jsonReq<{ token: string }>(`${API_URL}/api/v1/auth/login`, {
      method: 'POST',
      body: JSON.stringify({ phone: '9000000001', pin: DEMO_PIN }),
    });
    const drvLogin = await jsonReq<{ token: string }>(`${API_URL}/api/v1/auth/login`, {
      method: 'POST',
      body: JSON.stringify({ phone: '9000000002', pin: DEMO_PIN }),
    });
    const fakeBookingId = '00000000-0000-0000-0000-000000000001';

    // Driver cannot submit customer ratings (403)
    const drvRate = await jsonReq(`${API_URL}/api/v1/bookings/${fakeBookingId}/rate`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${drvLogin.body.token}` },
      body: JSON.stringify({ score: 5 }),
    });
    assert.equal(drvRate.status, 403);

    // Out-of-range rating score (6 or 0) must be rejected (400)
    const highScore = await jsonReq(`${API_URL}/api/v1/bookings/${fakeBookingId}/rate`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${custLogin.body.token}` },
      body: JSON.stringify({ score: 6 }),
    });
    assert.equal(highScore.status, 400);

    const zeroScore = await jsonReq(`${API_URL}/api/v1/bookings/${fakeBookingId}/rate`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${custLogin.body.token}` },
      body: JSON.stringify({ score: 0 }),
    });
    assert.equal(zeroScore.status, 400);
  });
});

describe('9. CloudFront CDN, Custom Domain SSL, Private S3 OAC & Deploy Invalidation', () => {
  it('serves https://www.bookawheel.com and /admin/ via CloudFront with HSTS + nosniff and blocks direct S3 access (403)', async () => {
    for (const route of ['/', '/services/auto-rickshaw-booking/', '/admin/']) {
      const res = await fetch(`https://www.bookawheel.com${route}`);
      assert.equal(res.status, 200, `Expected 200 on www.bookawheel.com${route}`);
      const xCache = (res.headers.get('x-cache') || '').toLowerCase();
      assert.ok(xCache.includes('cloudfront'), `Expected CloudFront x-cache header on ${route}, got "${xCache}"`);
      assert.ok(res.headers.get('strict-transport-security'), `Missing HSTS on www.bookawheel.com${route}`);
      assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
    }

    const directS3 = await fetch(
      'https://bookawheel-web-038740786516.s3.ap-southeast-2.amazonaws.com/index.html'
    );
    assert.equal(directS3.status, 403, 'Private web S3 bucket must deny direct unauthenticated access');
  });

  it('includes automatic CloudFront invalidation (E1FZU13FYZ65S9) in CI workflow and local deploy script with no hardcoded secrets', () => {
    const repoRoot = path.resolve(__dirname, '..', '..', '..');
    const wfPath = path.join(repoRoot, '.github', 'workflows', 'deploy-web-cloudfront.yml');
    const psPath = path.join(repoRoot, 'scripts', 'deploy-web-cloudfront.ps1');

    const wf = fs.readFileSync(wfPath, 'utf-8');
    const ps = fs.readFileSync(psPath, 'utf-8');

    assert.ok(wf.includes('E1FZU13FYZ65S9'), 'CI workflow must target CloudFront E1FZU13FYZ65S9');
    assert.ok(wf.includes('cloudfront create-invalidation'), 'CI workflow must run CloudFront invalidation');
    assert.ok(!/AKIA[0-9A-Z]{16}/.test(wf), 'CI workflow must never contain hardcoded AWS keys');
    const ifLines = wf.split(/\r?\n/).filter((l) => /^\s*if:\s*/.test(l));
    for (const line of ifLines) {
      assert.ok(!line.includes('secrets.'), `GitHub Actions forbids secrets.* in step if: (${line.trim()})`);
    }

    assert.ok(ps.includes('E1FZU13FYZ65S9'), 'Local deploy script must target CloudFront E1FZU13FYZ65S9');
    assert.ok(ps.includes('cloudfront create-invalidation'), 'Local deploy script must run CloudFront invalidation');
    assert.ok(!/AKIA[0-9A-Z]{16}/.test(ps), 'Local deploy script must never contain hardcoded AWS keys');
  });
});

describe('10. Security Hardening: IDOR, Vehicle Takeover, OTP & Cab Tier Pricing', () => {
  it('blocks /api/v1/auth/request-otp in production when WhatsApp credentials are unconfigured (503) and never leaks devOtp', async () => {
    const res = await jsonReq<{ ok?: boolean; devOtp?: string; error?: string }>(
      `${API_URL}/api/v1/auth/request-otp`,
      {
        method: 'POST',
        body: JSON.stringify({ phone: '9000000001' }),
      }
    );
    assert.equal(res.body.devOtp, undefined, 'Live production server must NEVER return devOtp');
    assert.ok(
      res.status === 503 || res.status === 429,
      `Expected 503 (disabled until WhatsApp configured) or 429, got ${res.status}`
    );
  });

  it('prevents IDOR on GET /api/v1/bookings/:id/route and spoofing on POST /api/v1/drivers/location', async () => {
    const custLogin = await jsonReq<{ token: string }>(`${API_URL}/api/v1/auth/login`, {
      method: 'POST',
      body: JSON.stringify({ phone: '9000000001', pin: DEMO_PIN }),
    });
    const drvLogin = await jsonReq<{ token: string }>(`${API_URL}/api/v1/auth/login`, {
      method: 'POST',
      body: JSON.stringify({ phone: '9000000002', pin: DEMO_PIN }),
    });
    const cats = await jsonReq<{ categories: Array<{ id: string; slug: string }> }>(
      `${API_URL}/api/v1/categories`
    );
    const carCat = cats.body.categories.find((c) => c.slug === 'car')!;

    // Create a booking owned by customer 9000000001 (unassigned to driver 9000000002)
    const created = await jsonReq<{ booking: { id: string } }>(`${API_URL}/api/v1/bookings`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${custLogin.body.token}` },
      body: JSON.stringify({
        categoryId: carCat.id,
        pickupLat: 8.4426,
        pickupLng: 77.5677,
        pickupAddress: 'Eruvadi Main Rd (IDOR Security Test)',
        dropLat: 8.3869,
        dropLng: 77.6147,
        dropAddress: 'Vallioor Bus Stand',
        cabTier: 'suv',
      }),
    });
    assert.equal(created.status, 201);
    const bookingId = created.body.booking.id;

    // Unassigned driver MUST be blocked (403) from reading GPS route history
    const routeAttempt = await jsonReq(`${API_URL}/api/v1/bookings/${bookingId}/route`, {
      headers: { Authorization: `Bearer ${drvLogin.body.token}` },
    });
    assert.equal(routeAttempt.status, 403, 'Unassigned driver must be denied trip GPS route history');

    // Unassigned driver sending a stale/spoofed bookingId keeps driver online (200)
    // but server MUST drop the invalid bookingId (bookingTracked: false) and never track that trip
    const spoofAttempt = await jsonReq<{ ok?: boolean; bookingTracked?: boolean }>(
      `${API_URL}/api/v1/drivers/location`,
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${drvLogin.body.token}` },
        body: JSON.stringify({
          lat: 8.44,
          lng: 77.56,
          bookingId,
        }),
      }
    );
    assert.equal(spoofAttempt.status, 200);
    assert.equal(
      spoofAttempt.body.bookingTracked,
      false,
      'Unassigned/stale bookingId must be dropped so driver never injects GPS into another trip'
    );

    // Unassigned open-booking feed must mask customerPhone
    const drvOpen = await jsonReq<{ bookings: Array<{ customerPhone?: string | null }> }>(
      `${API_URL}/api/v1/bookings/open/available`,
      { headers: { Authorization: `Bearer ${drvLogin.body.token}` } }
    );
    assert.equal(drvOpen.status, 200);
    for (const b of drvOpen.body.bookings) {
      assert.equal(b.customerPhone, null, 'Unassigned booking offers must not expose customerPhone');
    }

    await jsonReq(`${API_URL}/api/v1/bookings/${bookingId}/cancel`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${custLogin.body.token}` },
      body: JSON.stringify({ reason: 'IDOR test cleanup' }),
    });
  });

  it('applies consistent server-side Cab seat-tier pricing (mini 1.0x < sedan 1.15x < suv 1.45x)', async () => {
    const cats = await jsonReq<{ categories: Array<{ id: string; slug: string }> }>(
      `${API_URL}/api/v1/categories`
    );
    const carCat = cats.body.categories.find((c) => c.slug === 'car')!;
    const baseBody = {
      categoryId: carCat.id,
      pickupLat: 8.4426,
      pickupLng: 77.5677,
      dropLat: 8.3869,
      dropLng: 77.6147,
    };

    const mini = await jsonReq<{
      estimatedFare: number;
      fareMultiplier?: number;
      nearbyDriversCount?: number;
      nearbyDrivers?: unknown;
      tierFares?: { mini: number; sedan: number; suv: number };
    }>(`${API_URL}/api/v1/categories/estimate`, {
      method: 'POST',
      body: JSON.stringify({ ...baseBody, cabTier: 'mini' }),
    });
    assert.equal(mini.body.nearbyDrivers, undefined, 'Public /estimate must never expose driver IDs or GPS coordinates');
    assert.equal(typeof mini.body.nearbyDriversCount, 'number');
    const sedan = await jsonReq<{ estimatedFare: number; fareMultiplier?: number }>(
      `${API_URL}/api/v1/categories/estimate`,
      { method: 'POST', body: JSON.stringify({ ...baseBody, cabTier: 'sedan' }) }
    );
    const suv = await jsonReq<{ estimatedFare: number; fareMultiplier?: number }>(
      `${API_URL}/api/v1/categories/estimate`,
      { method: 'POST', body: JSON.stringify({ ...baseBody, cabTier: 'suv' }) }
    );

    assert.equal(mini.status, 200);
    assert.equal(sedan.status, 200);
    assert.equal(suv.status, 200);
    assert.equal(mini.body.fareMultiplier, 1);
    assert.equal(sedan.body.fareMultiplier, 1.15);
    assert.equal(suv.body.fareMultiplier, 1.45);
    assert.equal(mini.body.tierFares?.mini, mini.body.estimatedFare, 'tierFares.mini must match server exactly');
    assert.equal(mini.body.tierFares?.sedan, sedan.body.estimatedFare, 'tierFares.sedan must match server exactly');
    assert.equal(mini.body.tierFares?.suv, suv.body.estimatedFare, 'tierFares.suv must match server exactly');
    assert.ok(sedan.body.estimatedFare > mini.body.estimatedFare, 'Sedan fare must exceed Mini fare');
    assert.ok(suv.body.estimatedFare > sedan.body.estimatedFare, 'SUV fare must exceed Sedan fare');

    // Verify created SUV booking estimatedFare matches estimate.tierFares.suv to the exact rupee (₹0 drift)
    const custLogin = await jsonReq<{ token: string }>(`${API_URL}/api/v1/auth/login`, {
      method: 'POST',
      body: JSON.stringify({ phone: '9000000001', pin: DEMO_PIN }),
    });
    const suvBooking = await jsonReq<{ booking: { id: string; estimatedFare: number } }>(
      `${API_URL}/api/v1/bookings`,
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${custLogin.body.token}` },
        body: JSON.stringify({
          ...baseBody,
          pickupAddress: 'Eruvadi (SUV Fare Parity Test)',
          dropAddress: 'Vallioor Bus Stand',
          cabTier: 'suv',
        }),
      }
    );
    assert.equal(suvBooking.status, 201);
    assert.equal(
      suvBooking.body.booking.estimatedFare,
      mini.body.tierFares?.suv,
      'Created SUV booking fare must match estimate.tierFares.suv to the exact rupee'
    );
    await jsonReq(`${API_URL}/api/v1/bookings/${suvBooking.body.booking.id}/cancel`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${custLogin.body.token}` },
      body: JSON.stringify({ reason: 'SUV fare parity test cleanup' }),
    });
  });

  it('prevents vehicle registration takeover by another driver (409 Conflict)', async () => {
    const drv2 = await jsonReq<{ token: string; user: { id: string } }>(`${API_URL}/api/v1/auth/login`, {
      method: 'POST',
      body: JSON.stringify({ phone: '9000000003', pin: DEMO_PIN }),
    });
    const drv2Id = drv2.body.user.id;
    const cats = await jsonReq<{ categories: Array<{ id: string; slug: string }> }>(
      `${API_URL}/api/v1/categories`
    );
    const autoCat = cats.body.categories.find((c) => c.slug === 'auto')!;

    // Driver 2 (9000000003) attempts to claim Driver 1's (9000000002) reg number TN-01-AB-1234
    const takeover = await jsonReq(`${API_URL}/api/v1/drivers/kyc`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${drv2.body.token}` },
      body: JSON.stringify({
        isActingDriver: false,
        licenseNo: 'TN09-2023-JCB88',
        selfieUrl: `s3://bookawheel-kyc-038740786516/drivers/${drv2Id}/selfie.png`,
        licenseDocUrl: `s3://bookawheel-kyc-038740786516/drivers/${drv2Id}/license.png`,
        rcDocUrl: `s3://bookawheel-kyc-038740786516/drivers/${drv2Id}/rc.png`,
        categoryId: autoCat.id,
        regNumber: 'TN-01-AB-1234',
        model: 'Hijacked Auto',
      }),
    });
    assert.equal(takeover.status, 409, 'Claiming another driver vehicle reg_number must return 409 Conflict');
  });

  it('rejects external URLs, cross-driver S3 keys, and path traversal on POST /api/v1/drivers/kyc (400)', async () => {
    const drv = await jsonReq<{ token: string; user: { id: string } }>(`${API_URL}/api/v1/auth/login`, {
      method: 'POST',
      body: JSON.stringify({ phone: '9000000002', pin: DEMO_PIN }),
    });
    const drvId = drv.body.user.id;

    // 1. External https://evil.com link must be rejected (400)
    const evilUrl = await jsonReq(`${API_URL}/api/v1/drivers/kyc`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${drv.body.token}` },
      body: JSON.stringify({
        isActingDriver: true,
        licenseNo: 'TN01-2024-AUTO01',
        selfieUrl: 'https://evil.com/x.jpg',
        licenseDocUrl: `s3://bookawheel-kyc-038740786516/drivers/${drvId}/license.png`,
      }),
    });
    assert.equal(evilUrl.status, 400, 'External https URL must be rejected with 400');

    // 2. Cross-driver S3 folder must be rejected (400)
    const otherDriverUrl = await jsonReq(`${API_URL}/api/v1/drivers/kyc`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${drv.body.token}` },
      body: JSON.stringify({
        isActingDriver: true,
        licenseNo: 'TN01-2024-AUTO01',
        selfieUrl: 's3://bookawheel-kyc-038740786516/drivers/00000000-0000-0000-0000-000000000001/selfie.png',
        licenseDocUrl: `s3://bookawheel-kyc-038740786516/drivers/${drvId}/license.png`,
      }),
    });
    assert.equal(otherDriverUrl.status, 400, 'Cross-driver S3 folder must be rejected with 400');

    // 3. Path traversal (..) must be rejected (400)
    const traversalUrl = await jsonReq(`${API_URL}/api/v1/drivers/kyc`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${drv.body.token}` },
      body: JSON.stringify({
        isActingDriver: true,
        licenseNo: 'TN01-2024-AUTO01',
        selfieUrl: `s3://bookawheel-kyc-038740786516/drivers/${drvId}/../other/selfie.png`,
        licenseDocUrl: `s3://bookawheel-kyc-038740786516/drivers/${drvId}/license.png`,
      }),
    });
    assert.equal(traversalUrl.status, 400, 'Path traversal in S3 key must be rejected with 400');
  });

  it('enforces Start-Ride OTP lockout after 5 wrong attempts (429) and excludes cancelling driver from re-dispatch', async () => {
    const cust = await jsonReq<{ token: string }>(`${API_URL}/api/v1/auth/login`, {
      method: 'POST',
      body: JSON.stringify({ phone: '9000000001', pin: DEMO_PIN }),
    });
    const drv = await jsonReq<{ token: string }>(`${API_URL}/api/v1/auth/login`, {
      method: 'POST',
      body: JSON.stringify({ phone: '9000000002', pin: DEMO_PIN }),
    });
    const cats = await jsonReq<{ categories: Array<{ id: string; slug: string }> }>(
      `${API_URL}/api/v1/categories`
    );
    const autoCat = cats.body.categories.find((c) => c.slug === 'auto')!;

    const created = await jsonReq<{ booking: { id: string; startOtp: string } }>(
      `${API_URL}/api/v1/bookings`,
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${cust.body.token}` },
        body: JSON.stringify({
          categoryId: autoCat.id,
          pickupLat: 8.4426,
          pickupLng: 77.5677,
          pickupAddress: 'Eruvadi (OTP Lockout Test)',
          dropLat: 8.3869,
          dropLng: 77.6147,
          dropAddress: 'Vallioor Bus Stand',
        }),
      }
    );
    assert.equal(created.status, 201);
    const bId = created.body.booking.id;
    const wrongOtp = created.body.booking.startOtp === '0000' ? '1111' : '0000';

    const acc = await jsonReq(`${API_URL}/api/v1/bookings/${bId}/accept`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${drv.body.token}` },
    });
    assert.equal(acc.status, 200);

    // Fire 10 simultaneous wrong OTP guesses to verify FOR UPDATE lock prevents concurrent brute-force bypass
    const burst = await Promise.all(
      Array.from({ length: 10 }, () =>
        jsonReq(`${API_URL}/api/v1/bookings/${bId}/start`, {
          method: 'POST',
          headers: { Authorization: `Bearer ${drv.body.token}` },
          body: JSON.stringify({ otp: wrongOtp }),
        })
      )
    );
    const badCount = burst.filter((r) => r.status === 400).length;
    const lockedCount = burst.filter((r) => r.status === 429).length;
    assert.equal(badCount, 5, `Expected strictly 5 wrong-OTP 400 responses, got ${badCount}`);
    assert.equal(lockedCount, 5, `Expected strictly 5 lockout 429 responses, got ${lockedCount}`);

    // Even the real OTP MUST now be locked out with 429 Too Many Requests
    const locked = await jsonReq(`${API_URL}/api/v1/bookings/${bId}/start`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${drv.body.token}` },
      body: JSON.stringify({ otp: created.body.booking.startOtp }),
    });
    assert.equal(locked.status, 429, 'Subsequent OTP attempt after 5 failures must return 429 lockout');

    // Driver cancels -> booking returns to SEARCHING, but this driver must NOT see it again in open/available
    const drvCancel = await jsonReq<{ booking: { status: string } }>(
      `${API_URL}/api/v1/bookings/${bId}/cancel`,
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${drv.body.token}` },
        body: JSON.stringify({ reason: 'OTP test driver cancel' }),
      }
    );
    assert.equal(drvCancel.status, 200);
    assert.equal(drvCancel.body.booking.status, 'SEARCHING');

    const openList = await jsonReq<{ bookings: Array<{ id: string }> }>(
      `${API_URL}/api/v1/bookings/open/available`,
      { headers: { Authorization: `Bearer ${drv.body.token}` } }
    );
    assert.equal(
      openList.body.bookings.some((b) => b.id === bId),
      false,
      'Cancelling driver must not be offered the same booking again'
    );

    // Cleanup by customer
    await jsonReq(`${API_URL}/api/v1/bookings/${bId}/cancel`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${cust.body.token}` },
      body: JSON.stringify({ reason: 'OTP test cleanup' }),
    });
  });

  it('prevents concurrent double-accept race condition for the same driver (FOR UPDATE)', async () => {
    const cust = await jsonReq<{ token: string }>(`${API_URL}/api/v1/auth/login`, {
      method: 'POST',
      body: JSON.stringify({ phone: '9000000001', pin: DEMO_PIN }),
    });
    const drv = await jsonReq<{ token: string }>(`${API_URL}/api/v1/auth/login`, {
      method: 'POST',
      body: JSON.stringify({ phone: '9000000002', pin: DEMO_PIN }),
    });
    const cats = await jsonReq<{ categories: Array<{ id: string; slug: string }> }>(
      `${API_URL}/api/v1/categories`
    );
    const autoCat = cats.body.categories.find((c) => c.slug === 'auto')!;

    const makeBooking = () =>
      jsonReq<{ booking: { id: string } }>(`${API_URL}/api/v1/bookings`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${cust.body.token}` },
        body: JSON.stringify({
          categoryId: autoCat.id,
          pickupLat: 8.4426,
          pickupLng: 77.5677,
          pickupAddress: 'Eruvadi (Concurrency Test)',
          dropLat: 8.3869,
          dropLng: 77.6147,
          dropAddress: 'Vallioor Bus Stand',
        }),
      });

    const [b1, b2] = await Promise.all([makeBooking(), makeBooking()]);
    assert.equal(b1.status, 201);
    assert.equal(b2.status, 201);

    // Fire two simultaneous accepts from the same driver
    const [a1, a2] = await Promise.all([
      jsonReq(`${API_URL}/api/v1/bookings/${b1.body.booking.id}/accept`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${drv.body.token}` },
      }),
      jsonReq(`${API_URL}/api/v1/bookings/${b2.body.booking.id}/accept`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${drv.body.token}` },
      }),
    ]);

    const statuses = [a1.status, a2.status].sort((x, y) => x - y);
    assert.deepEqual(statuses, [200, 409], `Expected [200, 409] on concurrent accept, got ${JSON.stringify(statuses)}`);

    // Clean up both bookings
    await Promise.all([
      jsonReq(`${API_URL}/api/v1/bookings/${b1.body.booking.id}/cancel`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${cust.body.token}` },
        body: JSON.stringify({ reason: 'Concurrency test cleanup' }),
      }),
      jsonReq(`${API_URL}/api/v1/bookings/${b2.body.booking.id}/cancel`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${cust.body.token}` },
        body: JSON.stringify({ reason: 'Concurrency test cleanup' }),
      }),
    ]);
  });

  it('enforces Admin pre-booking assign safety checks (blocks wrong vehicle category & cancelled pre-bookings)', async () => {
    const adminPin = process.env.TEST_ADMIN_PIN;
    if (!adminPin || !DEMO_PIN) return;

    const [adm, cust, autoDrv] = await Promise.all([
      jsonReq<{ token: string }>(`${API_URL}/api/v1/auth/login`, {
        method: 'POST',
        body: JSON.stringify({ phone: '9999999999', pin: adminPin }),
      }),
      jsonReq<{ token: string }>(`${API_URL}/api/v1/auth/login`, {
        method: 'POST',
        body: JSON.stringify({ phone: '9000000001', pin: DEMO_PIN }),
      }),
      jsonReq<{ user: { id: string } }>(`${API_URL}/api/v1/auth/login`, {
        method: 'POST',
        body: JSON.stringify({ phone: '9000000002', pin: DEMO_PIN }),
      }),
    ]);

    const cats = await jsonReq<{ categories: Array<{ id: string; slug: string }> }>(
      `${API_URL}/api/v1/categories`
    );
    const jcbCat = cats.body.categories.find((c) => c.slug === 'jcb')!;
    const tomorrow = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();

    const pb = await jsonReq<{ booking: { id: string } }>(`${API_URL}/api/v1/bookings`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${cust.body.token}` },
      body: JSON.stringify({
        categoryId: jcbCat.id,
        pickupLat: 8.4426,
        pickupLng: 77.5677,
        pickupAddress: 'Eruvadi (Admin Assign Safety Test)',
        estimatedHours: 2,
        isScheduled: true,
        scheduledAt: tomorrow,
      }),
    });
    assert.equal(pb.status, 201);
    const pbId = pb.body.booking.id;

    // 1. Assigning an Auto driver (9000000002) to a JCB pre-booking MUST fail (400)
    const wrongVeh = await jsonReq(`${API_URL}/api/v1/admin/prebookings/${pbId}/assign`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${adm.body.token}` },
      body: JSON.stringify({ driverId: autoDrv.body.user.id }),
    });
    assert.equal(wrongVeh.status, 400, 'Admin must not assign driver without matching verified vehicle');

    // 2. Cancel the pre-booking, then assigning any driver MUST fail (400)
    await jsonReq(`${API_URL}/api/v1/bookings/${pbId}/cancel`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${cust.body.token}` },
      body: JSON.stringify({ reason: 'Admin assign safety test cleanup' }),
    });

    const assignCancelled = await jsonReq(`${API_URL}/api/v1/admin/prebookings/${pbId}/assign`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${adm.body.token}` },
      body: JSON.stringify({ driverId: autoDrv.body.user.id }),
    });
    assert.equal(assignCancelled.status, 400, 'Admin must not assign driver to a cancelled pre-booking');
  });

  it('supports Admin booking rescue (reset-otp, force-cancel) and blocks Admin self-PIN reset via support endpoint', async () => {
    const adminPin = process.env.TEST_ADMIN_PIN;
    if (!adminPin || !DEMO_PIN) return;

    const [adm, cust] = await Promise.all([
      jsonReq<{ token: string }>(`${API_URL}/api/v1/auth/login`, {
        method: 'POST',
        body: JSON.stringify({ phone: '9999999999', pin: adminPin }),
      }),
      jsonReq<{ token: string }>(`${API_URL}/api/v1/auth/login`, {
        method: 'POST',
        body: JSON.stringify({ phone: '9000000001', pin: DEMO_PIN }),
      }),
    ]);

    const cats = await jsonReq<{ categories: Array<{ id: string; slug: string }> }>(
      `${API_URL}/api/v1/categories`
    );
    const autoCat = cats.body.categories.find((c) => c.slug === 'auto')!;
    const created = await jsonReq<{ booking: { id: string } }>(`${API_URL}/api/v1/bookings`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${cust.body.token}` },
      body: JSON.stringify({
        categoryId: autoCat.id,
        pickupLat: 8.4426,
        pickupLng: 77.5677,
        pickupAddress: 'Eruvadi (Admin Rescue Test)',
        dropLat: 8.3869,
        dropLng: 77.6147,
        dropAddress: 'Vallioor Bus Stand',
      }),
    });
    assert.equal(created.status, 201);
    const bId = created.body.booking.id;

    // 1. Admin resets Start OTP cleanly
    const resetOtp = await jsonReq<{ ok: boolean; startOtp: string }>(
      `${API_URL}/api/v1/admin/bookings/${bId}/reset-otp`,
      { method: 'POST', headers: { Authorization: `Bearer ${adm.body.token}` } }
    );
    assert.equal(resetOtp.status, 200);
    assert.match(resetOtp.body.startOtp, /^\d{4}$/);

    // 2. Admin force-cancels the stuck booking
    const forceCancel = await jsonReq<{ ok: boolean; status: string }>(
      `${API_URL}/api/v1/admin/bookings/${bId}/force-cancel`,
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${adm.body.token}` },
        body: JSON.stringify({ reason: 'Automated rescue test' }),
      }
    );
    assert.equal(forceCancel.status, 200);
    assert.equal(forceCancel.body.status, 'CANCELLED_BY_CUSTOMER');

    // 3. Support PIN reset endpoint must NEVER allow resetting an ADMIN account (404)
    const adminResetAttempt = await jsonReq(`${API_URL}/api/v1/admin/users/reset-pin-by-phone`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${adm.body.token}` },
      body: JSON.stringify({ phone: '9999999999', newPin: '5739' }),
    });
    assert.equal(adminResetAttempt.status, 404, 'Support PIN reset must never target ADMIN accounts');
  });

  it('permanently deletes Driver account, wipes DB docs, and deletes S3 KYC files on DELETE /api/v1/auth/me', async () => {
    const tempPhone = `799${Math.floor(1000000 + Math.random() * 8999999)}`;
    const reg = await jsonReq<{ token: string; user: { id: string } }>(`${API_URL}/api/v1/auth/register`, {
      method: 'POST',
      body: JSON.stringify({
        name: 'Temp Delete Driver',
        phone: tempPhone,
        pin: '4826',
        role: 'DRIVER',
      }),
    });
    assert.equal(reg.status, 201);
    const tok = reg.body.token;

    // Upload a real 1x1 PNG selfie to private S3
    const pngBytes = Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aRX0AAAAASUVORK5CYII=',
      'base64'
    );
    const form = new FormData();
    form.append('file', new Blob([pngBytes], { type: 'image/png' }), 'selfie.png');
    const up = await fetch(`${API_URL}/api/v1/drivers/upload-doc?docType=selfie`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${tok}` },
      body: form,
    });
    assert.equal(up.status, 200);
    const upJson = (await up.json()) as { url: string };

    // Submit Acting Driver KYC with that S3 selfie
    const kyc = await jsonReq(`${API_URL}/api/v1/drivers/kyc`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${tok}` },
      body: JSON.stringify({
        isActingDriver: true,
        licenseNo: 'TN72-DEL-TEST',
        selfieUrl: upJson.url,
        licenseDocUrl: upJson.url,
      }),
    });
    assert.equal(kyc.status, 201);

    // Permanently delete account -> must delete S3 objects & immediately revoke token (401)
    const del = await jsonReq<{ ok: boolean; deletedDocuments: number }>(`${API_URL}/api/v1/auth/me`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${tok}` },
    });
    assert.equal(del.status, 200);
    assert.ok(del.body.deletedDocuments >= 1, 'Expected uploaded S3 KYC documents to be deleted');

    const afterDel = await jsonReq(`${API_URL}/api/v1/auth/me`, {
      headers: { Authorization: `Bearer ${tok}` },
    });
    assert.equal(afterDel.status, 401, 'Deleted account token must be revoked immediately');
  });

  it('aligns driver pre-booking socket listeners and formats pre-booking timestamps in IST (Asia/Kolkata)', () => {
    const repoRoot = path.resolve(__dirname, '..', '..', '..');
    const driverAppSrc = fs.readFileSync(path.join(repoRoot, 'apps', 'driver-app', 'App.tsx'), 'utf8');
    const reminderSrc = fs.readFileSync(
      path.join(repoRoot, 'apps', 'api', 'src', 'services', 'reminder.service.ts'),
      'utf8'
    );
    const adminRoutesSrc = fs.readFileSync(
      path.join(repoRoot, 'apps', 'api', 'src', 'routes', 'admin.routes.ts'),
      'utf8'
    );

    assert.ok(
      driverAppSrc.includes("socket.on('booking:prebooking_assigned'"),
      'Driver app must listen for booking:prebooking_assigned'
    );
    assert.ok(
      driverAppSrc.includes("socket.on('booking:prebooking_reminder'"),
      'Driver app must listen for booking:prebooking_reminder'
    );
    assert.ok(
      !driverAppSrc.includes("socket.on('booking:reminder'"),
      'Driver app must not listen for stale booking:reminder event'
    );
    assert.ok(
      reminderSrc.includes("timeZone: 'Asia/Kolkata'"),
      'reminder.service.ts must format reminder times in IST (Asia/Kolkata)'
    );
    assert.ok(
      adminRoutesSrc.includes("timeZone: 'Asia/Kolkata'"),
      'admin.routes.ts must format pre-booking assignment timestamps in IST (Asia/Kolkata)'
    );
  });

  it('normalizes +91 phone on Admin PIN reset, invalidates old sessions, and cancels open pre-bookings on account deletion', async () => {
    const adminPin = process.env.TEST_ADMIN_PIN;
    if (!adminPin) return;

    const adm = await jsonReq<{ token: string }>(`${API_URL}/api/v1/auth/login`, {
      method: 'POST',
      body: JSON.stringify({ phone: '9999999999', pin: adminPin }),
    });
    assert.equal(adm.status, 200);

    const tempPhone = `788${Math.floor(1000000 + Math.random() * 8999999)}`;
    const reg = await jsonReq<{ token: string }>(`${API_URL}/api/v1/auth/register`, {
      method: 'POST',
      body: JSON.stringify({ name: 'Session & Delete Test', phone: tempPhone, pin: '1122', role: 'CUSTOMER' }),
    });
    assert.equal(reg.status, 201);
    const oldToken = reg.body.token;

    // 1. Old token works before PIN reset
    const meBefore = await jsonReq(`${API_URL}/api/v1/auth/me`, {
      headers: { Authorization: `Bearer ${oldToken}` },
    });
    assert.equal(meBefore.status, 200);

    // 2. Admin resets PIN using "+91 " format -> must succeed (200) and immediately revoke oldToken (401)
    const resetRes = await jsonReq<{ ok: boolean }>(`${API_URL}/api/v1/admin/users/reset-pin-by-phone`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${adm.body.token}` },
      body: JSON.stringify({ phone: `+91 ${tempPhone}`, newPin: '5739' }),
    });
    assert.equal(resetRes.status, 200, 'PIN reset must normalize +91 phone numbers');

    const meAfterReset = await jsonReq(`${API_URL}/api/v1/auth/me`, {
      headers: { Authorization: `Bearer ${oldToken}` },
    });
    assert.equal(meAfterReset.status, 401, 'Old session token must be invalidated immediately on PIN reset');

    // 3. Sign in with new PIN, create an open SCHEDULED pre-booking, then delete account
    const relogin = await jsonReq<{ token: string }>(`${API_URL}/api/v1/auth/login`, {
      method: 'POST',
      body: JSON.stringify({ phone: tempPhone, pin: '5739' }),
    });
    assert.equal(relogin.status, 200);
    const newToken = relogin.body.token;

    const cats = await jsonReq<{ categories: Array<{ id: string; slug: string }> }>(`${API_URL}/api/v1/categories`);
    const autoCat = cats.body.categories.find((c) => c.slug === 'auto')!;
    const futureIso = new Date(Date.now() + 6 * 3600 * 1000).toISOString();
    const pb = await jsonReq<{ booking: { id: string } }>(`${API_URL}/api/v1/bookings`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${newToken}` },
      body: JSON.stringify({
        categoryId: autoCat.id,
        pickupLat: 8.4426,
        pickupLng: 77.5677,
        pickupAddress: 'Eruvadi (Delete Pre-Booking Test)',
        dropLat: 8.3869,
        dropLng: 77.6147,
        dropAddress: 'Vallioor Bus Stand',
        isScheduled: true,
        scheduledAt: futureIso,
      }),
    });
    assert.equal(pb.status, 201);

    const delRes = await jsonReq<{ ok: boolean; cancelledOpenBookings: number }>(`${API_URL}/api/v1/auth/me`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${newToken}` },
    });
    assert.equal(delRes.status, 200);
    assert.ok(
      delRes.body.cancelledOpenBookings >= 1,
      'Deleting a customer account must cancel their open SCHEDULED/SEARCHING bookings'
    );
  });

  it('settles commission and driver earning cleanly on Admin Force Close', async () => {
    const adminPin = process.env.TEST_ADMIN_PIN;
    if (!adminPin || !DEMO_PIN) return;

    const [adm, cust, drv] = await Promise.all([
      jsonReq<{ token: string }>(`${API_URL}/api/v1/auth/login`, {
        method: 'POST',
        body: JSON.stringify({ phone: '9999999999', pin: adminPin }),
      }),
      jsonReq<{ token: string }>(`${API_URL}/api/v1/auth/login`, {
        method: 'POST',
        body: JSON.stringify({ phone: '9000000001', pin: DEMO_PIN }),
      }),
      jsonReq<{ token: string; user: { id: string } }>(`${API_URL}/api/v1/auth/login`, {
        method: 'POST',
        body: JSON.stringify({ phone: '9000000002', pin: DEMO_PIN }),
      }),
    ]);

    const cats = await jsonReq<{ categories: Array<{ id: string; slug: string }> }>(`${API_URL}/api/v1/categories`);
    const autoCat = cats.body.categories.find((c) => c.slug === 'auto')!;
    const created = await jsonReq<{ booking: { id: string; startOtp: string } }>(`${API_URL}/api/v1/bookings`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${cust.body.token}` },
      body: JSON.stringify({
        categoryId: autoCat.id,
        pickupLat: 8.4426,
        pickupLng: 77.5677,
        pickupAddress: 'Eruvadi (Force Close Commission Test)',
        dropLat: 8.3869,
        dropLng: 77.6147,
        dropAddress: 'Vallioor Bus Stand',
      }),
    });
    assert.equal(created.status, 201);
    const bId = created.body.booking.id;

    const accepted = await jsonReq(`${API_URL}/api/v1/bookings/${bId}/accept`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${drv.body.token}` },
    });
    assert.equal(accepted.status, 200);

    const started = await jsonReq(`${API_URL}/api/v1/bookings/${bId}/start`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${drv.body.token}` },
      body: JSON.stringify({ otp: created.body.booking.startOtp }),
    });
    assert.equal(started.status, 200);

    const fc = await jsonReq<{
      ok: boolean;
      status: string;
      finalFare: number;
      commissionAmount: number;
      driverEarning: number;
    }>(`${API_URL}/api/v1/admin/bookings/${bId}/force-complete`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${adm.body.token}` },
      body: JSON.stringify({ finalFare: 200 }),
    });
    assert.equal(fc.status, 200);
    assert.equal(fc.body.status, 'PAID');
    assert.equal(fc.body.finalFare, 200);
    assert.equal(
      fc.body.commissionAmount + fc.body.driverEarning,
      200,
      'Force Close must split finalFare into commissionAmount + driverEarning'
    );
  });

  it('guards /arrive notification, deduplicated cancel socket emits, reassignment notice, and mobile active-booking isolation', () => {
    const repoRoot = path.resolve(__dirname, '..', '..', '..');
    const bookingsSrc = fs.readFileSync(path.join(repoRoot, 'apps', 'api', 'src', 'routes', 'bookings.routes.ts'), 'utf8');
    const adminSrc = fs.readFileSync(path.join(repoRoot, 'apps', 'api', 'src', 'routes', 'admin.routes.ts'), 'utf8');
    const custAppSrc = fs.readFileSync(path.join(repoRoot, 'apps', 'customer-app', 'App.tsx'), 'utf8');
    const drvAppSrc = fs.readFileSync(path.join(repoRoot, 'apps', 'driver-app', 'App.tsx'), 'utf8');

    assert.ok(bookingsSrc.includes("type: 'DRIVER_ARRIVED'"), '/arrive must send DRIVER_ARRIVED push');
    assert.ok(bookingsSrc.includes("title: '📍 Driver Has Arrived!'"), '/arrive must show Driver Has Arrived title');
    assert.ok(bookingsSrc.includes("type: 'TRIP_STARTED'"), '/start must send TRIP_STARTED push');
    assert.ok(
      bookingsSrc.includes('.to(`user:${updated.driver_id}`)\n        .emit(SOCKET_EVENTS.BOOKING_UPDATED'),
      'Customer cancel must use chained .to() so driver does not get duplicate alerts'
    );
    assert.ok(adminSrc.includes("emit('booking:prebooking_unassigned'"), 'Admin reassignment must notify previous driver');
    assert.ok(adminSrc.includes('formatBookingRow(fullBooking, true)'), 'Admin tools must emit full formatted bookings');
    assert.ok(
      custAppSrc.includes('if (!prev || prev.id !== updated.id) return prev;'),
      'Customer app must ignore updates for a different booking while one is open'
    );
    assert.ok(
      drvAppSrc.includes('if (isCurrentActive && isTerminal)'),
      'Driver app must only clear GPS tracking when the currently active booking ends'
    );
    assert.ok(
      drvAppSrc.includes("socket.on('booking:prebooking_unassigned'"),
      'Driver app must listen for booking:prebooking_unassigned'
    );
  });

  it('rejects short/padded phone numbers (not 10 digits) and enforces room eviction, assign 409 guard, Force Close validation, and S3 retry job', async () => {
    const adminPin = process.env.TEST_ADMIN_PIN;

    // 1. Short number padded with spaces ("91 123456  " = 8 digits) must be rejected with 400 on login & register
    const shortLogin = await jsonReq(`${API_URL}/api/v1/auth/login`, {
      method: 'POST',
      body: JSON.stringify({ phone: '91 123456  ', pin: '1234' }),
    });
    assert.equal(shortLogin.status, 400, 'Login must reject numbers with fewer than 10 digits after normalization');

    if (adminPin) {
      const adm = await jsonReq<{ token: string }>(`${API_URL}/api/v1/auth/login`, {
        method: 'POST',
        body: JSON.stringify({ phone: '9999999999', pin: adminPin }),
      });
      const shortReset = await jsonReq(`${API_URL}/api/v1/admin/users/reset-pin-by-phone`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${adm.body.token}` },
        body: JSON.stringify({ phone: '91 123456  ', newPin: '5739' }),
      });
      assert.equal(shortReset.status, 400, 'Admin PIN reset must reject numbers with fewer than 10 digits');
    }

    // 2. Source regression checks for socket room eviction, assign 409 guard, Force Close fare validation, and S3 retry job
    const repoRoot = path.resolve(__dirname, '..', '..', '..');
    const adminSrc = fs.readFileSync(path.join(repoRoot, 'apps', 'api', 'src', 'routes', 'admin.routes.ts'), 'utf8');
    const bookingsSrc = fs.readFileSync(path.join(repoRoot, 'apps', 'api', 'src', 'routes', 'bookings.routes.ts'), 'utf8');
    const reminderSrc = fs.readFileSync(path.join(repoRoot, 'apps', 'api', 'src', 'services', 'reminder.service.ts'), 'utf8');
    const adminWebSrc = fs.readFileSync(path.join(repoRoot, 'apps', 'admin-web', 'src', 'App.tsx'), 'utf8');

    assert.ok(
      adminSrc.includes('socketsLeave(`booking:${info.id}`)'),
      'Admin reassignment must evict previous driver from booking socket room'
    );
    assert.ok(
      adminSrc.includes("WHERE id = $3 AND status IN ('SCHEDULED', 'SEARCHING', 'DRIVER_ASSIGNED')"),
      'Admin assign UPDATE must guard status in WHERE clause to prevent race resurrection'
    );
    assert.ok(
      bookingsSrc.includes('socketsLeave(`booking:${updated.id}`)'),
      'Driver cancel must evict cancelling driver from booking socket room'
    );
    assert.ok(
      reminderSrc.includes('processPendingS3Deletions') && reminderSrc.includes('3_600_000'),
      'Background scheduler must retry pending_s3_deletions hourly (3_600_000 ms)'
    );
    const readmeSrc = fs.readFileSync(path.join(repoRoot, 'README.md'), 'utf8');
    const memSrc = fs.readFileSync(path.join(repoRoot, 'PROJECT_MEMORY.md'), 'utf8');
    const seedSrc = fs.readFileSync(path.join(repoRoot, 'apps', 'api', 'src', 'db', 'seed.ts'), 'utf8');
    const custWebSrc = fs.readFileSync(
      path.join(repoRoot, 'apps', 'admin-web', 'src', 'components', 'CustomerWebApp.tsx'),
      'utf8'
    );
    const drvWebSrc = fs.readFileSync(
      path.join(repoRoot, 'apps', 'admin-web', 'src', 'components', 'DriverWebApp.tsx'),
      'utf8'
    );
    assert.ok(
      !readmeSrc.includes('Demo Credentials') && !readmeSrc.includes('9999999999'),
      'Public README must not advertise Admin or Demo phone numbers/PINs'
    );
    assert.ok(
      !memSrc.includes('9999999999') && !memSrc.includes('1234'),
      'PROJECT_MEMORY.md must not list Admin or Demo phone numbers/PINs'
    );
    assert.ok(
      seedSrc.includes("process.env.NODE_ENV === 'production'"),
      'seed.ts must refuse to run in NODE_ENV=production'
    );
    assert.ok(
      !custWebSrc.includes("useState('1234')") && !drvWebSrc.includes("useState('1234')"),
      'Web booking apps must not pre-fill 1234 as the default PIN'
    );
    assert.ok(
      adminWebSrc.includes('/^\\d+(\\.\\d{1,2})?$/') && !adminWebSrc.includes('finalFare: Number(fareStr) || 0'),
      'Admin Force Close must reject invalid fare strings instead of coercing typos to 0'
    );
  });
});
