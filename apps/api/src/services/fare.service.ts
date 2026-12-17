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

export function calculateEstimatedFare(
  cat: CategoryPricing,
  params: { distanceKm?: number; durationMin?: number; estimatedHours?: number }
): FareBreakdown {
  const baseFare = Number(cat.base_fare);
  const perKm = Number(cat.per_km_rate);
  const perMin = Number(cat.per_min_rate);
  const perHour = Number(cat.per_hour_rate);
  const minHours = Number(cat.min_hours) || 1;
  const mobilization = Number(cat.mobilization_fee);
  const commissionPct = Number(cat.commission_pct);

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

  const totalFare = Math.max(30, Math.round(raw));
  const commissionAmount = Math.round((totalFare * commissionPct) / 100);
  const driverEarning = totalFare - commissionAmount;

  return { totalFare, commissionAmount, driverEarning };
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
