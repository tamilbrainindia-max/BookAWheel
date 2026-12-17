import { env } from '../config/env';

export interface RouteMetrics {
  distanceKm: number;
  durationMin: number;
  source: 'osrm' | 'haversine';
}

function toRad(deg: number): number {
  return (deg * Math.PI) / 180;
}

export function haversineKm(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const R = 6371;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

/**
 * 100% Free routing via OpenStreetMap OSRM with instant Haversine fallback.
 */
export async function getRouteMetrics(
  pickupLat: number,
  pickupLng: number,
  dropLat: number,
  dropLng: number
): Promise<RouteMetrics> {
  try {
    const url = `${env.OSRM_BASE_URL}/route/v1/driving/${pickupLng},${pickupLat};${dropLng},${dropLat}?overview=false`;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 4000);
    const res = await fetch(url, { signal: controller.signal });
    clearTimeout(timer);

    if (res.ok) {
      const data = (await res.json()) as {
        routes?: Array<{ distance: number; duration: number }>;
      };
      const route = data.routes?.[0];
      if (route) {
        return {
          distanceKm: Number((route.distance / 1000).toFixed(2)),
          durationMin: Math.max(1, Math.round(route.duration / 60)),
          source: 'osrm',
        };
      }
    }
  } catch {
    // Fall back to Haversine if OSRM is unreachable
  }

  const straightKm = haversineKm(pickupLat, pickupLng, dropLat, dropLng);
  const roadKm = Number((straightKm * 1.25).toFixed(2));
  const durationMin = Math.max(3, Math.round((roadKm / 28) * 60));
  return { distanceKm: roadKm, durationMin, source: 'haversine' };
}
