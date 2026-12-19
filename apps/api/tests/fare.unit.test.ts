import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { calculateEstimatedFare, computeWorkMinutes, limitOvertimeFare } from '../src/services/fare.service';
import { haversineKm } from '../src/services/routing.service';

describe('Fare & Work-Timer Unit Tests', () => {
  it('calculates POINT_TO_POINT (Auto) fare with commission split', () => {
    const res = calculateEstimatedFare(
      {
        booking_mode: 'POINT_TO_POINT',
        base_fare: 40,
        per_km_rate: 14,
        per_min_rate: 1.5,
        per_hour_rate: 0,
        min_hours: 1,
        mobilization_fee: 0,
        commission_pct: 10,
      },
      { distanceKm: 5, durationMin: 10 }
    );
    // 40 + (5*14=70) + (10*1.5=15) = 125; 10% comm = 13; driver = 112
    assert.equal(res.totalFare, 125);
    assert.equal(res.commissionAmount, 13);
    assert.equal(res.driverEarning, 112);
  });

  it('calculates HOURLY_SITE (JCB) fare with mobilization fee and minimum hours', () => {
    const res = calculateEstimatedFare(
      {
        booking_mode: 'HOURLY_SITE',
        base_fare: 0,
        per_km_rate: 0,
        per_min_rate: 0,
        per_hour_rate: 1100,
        min_hours: 2,
        mobilization_fee: 300,
        commission_pct: 10,
      },
      { estimatedHours: 1 } // below min_hours=2 -> billed at 2 hrs
    );
    // 300 + (2 * 1100) = 2500; 10% comm = 250; driver = 2250
    assert.equal(res.totalFare, 2500);
    assert.equal(res.commissionAmount, 250);
    assert.equal(res.driverEarning, 2250);
  });

  it('excludes PAUSED intervals when computing JCB billable work minutes', () => {
    const t0 = new Date('2026-12-18T10:00:00.000Z');
    const t1 = new Date('2026-12-18T10:30:00.000Z'); // 30m active
    const t2 = new Date('2026-12-18T11:00:00.000Z'); // 30m paused (excluded)
    const t3 = new Date('2026-12-18T11:45:00.000Z'); // 45m active

    const mins = computeWorkMinutes([
      { event: 'STARTED', recorded_at: t0 },
      { event: 'PAUSED', recorded_at: t1 },
      { event: 'RESUMED', recorded_at: t2 },
      { event: 'ENDED', recorded_at: t3 },
    ]);
    assert.equal(mins, 75);
  });

  it('computes realistic Haversine distance between two Tamil Nadu points', () => {
    // Eruvadi (8.4418, 77.6054) to Tirunelveli (8.7139, 77.7567) ~ 34.5 km straight
    const km = haversineKm(8.4418, 77.6054, 8.7139, 77.7567);
    assert.ok(km > 30 && km < 40, `Expected ~34km, got ${km}`);
  });
});

describe('Forgotten-trip fare limit', () => {
  const auto = {
    booking_mode: 'POINT_TO_POINT' as const,
    base_fare: 40,
    per_km_rate: 14,
    per_min_rate: 1.5,
    per_hour_rate: 0,
    min_hours: 1,
    mobilization_fee: 0,
    commission_pct: 10,
  };

  it('caps a ride left open for 6 hours at the estimate plus 60 billed minutes', () => {
    const raw = calculateEstimatedFare(auto, { distanceKm: 5, durationMin: 360 });
    const res = limitOvertimeFare(auto, raw, 125);
    assert.equal(res.totalFare, 215); // 125 + 60 * 1.5
    assert.equal(res.commissionAmount, 22);
    assert.equal(res.driverEarning, 193);
  });

  it('leaves ordinary delays and hourly jobs unchanged', () => {
    const delayed = calculateEstimatedFare(auto, { distanceKm: 5, durationMin: 40 });
    assert.deepEqual(limitOvertimeFare(auto, delayed, 125), delayed);

    const jcb = { ...auto, booking_mode: 'HOURLY_SITE' as const, per_hour_rate: 1100 };
    const longJob = calculateEstimatedFare(jcb, { estimatedHours: 9 });
    assert.deepEqual(limitOvertimeFare(jcb, longJob, 2200), longJob);
  });
});
