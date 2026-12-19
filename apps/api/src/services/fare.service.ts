import { BookingMode } from '@bookawheel/shared';

export interface CategoryPricing {
  booking_mode: BookingMode;
  base_fare: number | string;
  per_km_rate: number | string;
  per_min_rate: number | string;
  per_hour_rate: number | string;
  min_hours: number | string;
  mobilization_fee: number | string;
  commission_pct: number | string;
}

export interface FareBreakdown {
  totalFare: number;
  commissionAmount: number;
  driverEarning: number;
}

export const CAB_TIER_MULTIPLIERS: Record<'mini' | 'sedan' | 'suv', number> = {
  mini: 1.0,
  sedan: 1.15,
  suv: 1.45,
};

export function resolveCabTierMultiplier(categorySlug?: string | null, cabTier?: string): number {
  if (String(categorySlug || '').toLowerCase() !== 'car') return 1.0;
  if (cabTier === 'mini' || cabTier === 'sedan' || cabTier === 'suv') {
    return CAB_TIER_MULTIPLIERS[cabTier];
  }
  return 1.0;
}

export function calculateEstimatedFare(
  cat: CategoryPricing,
  params: { distanceKm?: number; durationMin?: number; estimatedHours?: number; fareMultiplier?: number }
): FareBreakdown {
  const baseFare = Number(cat.base_fare);
  const perKm = Number(cat.per_km_rate);
  const perMin = Number(cat.per_min_rate);
  const perHour = Number(cat.per_hour_rate);
  const minHours = Number(cat.min_hours) || 1;
  const mobilization = Number(cat.mobilization_fee);
  const commissionPct = Number(cat.commission_pct);
  const multiplier = Math.max(1.0, Number(params.fareMultiplier ?? 1.0));

  let raw = 0;
  if (cat.booking_mode === 'HOURLY_SITE') {
    const billableHours = Math.max(minHours, params.estimatedHours ?? minHours);
    raw = mobilization + billableHours * perHour;
  } else if (cat.booking_mode === 'PACKAGE') {
    const dist = params.distanceKm ?? 0;
    const hrs = Math.max(minHours, params.estimatedHours ?? minHours);
    raw = Math.max(baseFare + dist * perKm, mobilization + hrs * perHour);
  } else {
    // POINT_TO_POINT (Auto, Car)
    const dist = params.distanceKm ?? 0;
    const mins = params.durationMin ?? 0;
    raw = baseFare + dist * perKm + mins * perMin;
  }

  const totalFare = Math.max(30, Math.round(raw * multiplier));
  const commissionAmount = Math.round((totalFare * commissionPct) / 100);
  const driverEarning = totalFare - commissionAmount;

  return { totalFare, commissionAmount, driverEarning };
}

/** Waiting/traffic time a rider can be charged for beyond the estimate on a point-to-point ride. */
export const MAX_EXTRA_BILLED_MINUTES = 60;

/**
 * Stops a trip the driver forgot to close from running up the fare: the final fare can exceed the
 * estimate by at most MAX_EXTRA_BILLED_MINUTES of per-minute charges. Admin can still set a higher
 * fare with Force Close. Hourly and package jobs are billed on hours worked, so they are unchanged.
 */
export function limitOvertimeFare(
  cat: CategoryPricing,
  fare: FareBreakdown,
  estimatedFare: number | string | null | undefined,
  fareMultiplier = 1.0
): FareBreakdown {
  const estimate = Number(estimatedFare ?? 0);
  if (cat.booking_mode !== 'POINT_TO_POINT' || !(estimate > 0)) return fare;

  const extra = MAX_EXTRA_BILLED_MINUTES * Number(cat.per_min_rate) * Math.max(1.0, fareMultiplier);
  const maxFare = Math.round(estimate + extra);
  if (fare.totalFare <= maxFare) return fare;

  const commissionAmount = Math.round((maxFare * Number(cat.commission_pct)) / 100);
  return { totalFare: maxFare, commissionAmount, driverEarning: maxFare - commissionAmount };
}

/**
 * Computes exact billable work minutes for HOURLY_SITE (JCB/Tractor) from work logs,
 * excluding paused intervals.
 */
export function computeWorkMinutes(
  logs: Array<{ event: string; recorded_at: Date | string }>
): number {
  let activeMs = 0;
  let activeStart: number | null = null;

  for (const log of logs) {
    const ts = new Date(log.recorded_at).getTime();
    if (log.event === 'STARTED' || log.event === 'RESUMED') {
      if (activeStart === null) activeStart = ts;
    } else if (log.event === 'PAUSED' || log.event === 'ENDED') {
      if (activeStart !== null) {
        activeMs += Math.max(0, ts - activeStart);
        activeStart = null;
      }
    }
  }
  if (activeStart !== null) {
    activeMs += Math.max(0, Date.now() - activeStart);
  }

  return Math.max(1, Math.ceil(activeMs / 60000));
}
