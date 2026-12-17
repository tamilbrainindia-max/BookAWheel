import * as Location from 'expo-location';
import * as TaskManager from 'expo-task-manager';
import { API_BASE } from './api';

export const BACKGROUND_LOCATION_TASK = 'bookawheel-driver-bg-gps';

interface TrackingContext {
  token: string | null;
  categoryId?: string;
  bookingId?: string;
  onUpdate?: (coords: { lat: number; lng: number; speed: number; heading: number }) => void;
}

const ctx: TrackingContext = { token: null };

export function setTrackingContext(next: Partial<TrackingContext>) {
  Object.assign(ctx, next);
}

// Background GPS task — runs even when driver minimizes the app or uses Google Maps
TaskManager.defineTask(BACKGROUND_LOCATION_TASK, async ({ data, error }) => {
  if (error || !data || !ctx.token) return;
  const { locations } = data as { locations: Location.LocationObject[] };
  const latest = locations[locations.length - 1];
  if (!latest) return;

  const payload = {
    lat: latest.coords.latitude,
    lng: latest.coords.longitude,
    heading: latest.coords.heading ?? 0,
    speed: latest.coords.speed ?? 0,
    categoryId: ctx.categoryId,
    bookingId: ctx.bookingId,
    timestamp: latest.timestamp,
  };

  ctx.onUpdate?.(payload);

  try {
    await fetch(`${API_BASE}/api/v1/drivers/location`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${ctx.token}`,
      },
      body: JSON.stringify(payload),
    });
  } catch {
    // Silent retry on next GPS tick
  }
});

export async function startDriverGpsTracking(isOnTrip: boolean) {
  const fg = await Location.requestForegroundPermissionsAsync();
  if (fg.status !== 'granted') {
    throw new Error('Location permission is required to go online');
  }
  // Request background permission for continuous tracking while minimized
  await Location.requestBackgroundPermissionsAsync().catch(() => null);

  const started = await Location.hasStartedLocationUpdatesAsync(BACKGROUND_LOCATION_TASK);
  if (started) {
    await Location.stopLocationUpdatesAsync(BACKGROUND_LOCATION_TASK);
  }

  await Location.startLocationUpdatesAsync(BACKGROUND_LOCATION_TASK, {
    accuracy: Location.Accuracy.High,
    timeInterval: isOnTrip ? 4000 : 12000, // 4s on trip, 12s when idle online (battery friendly)
    distanceInterval: isOnTrip ? 15 : 40,
    foregroundService: {
      notificationTitle: 'BookAWheel Driver Online',
      notificationBody: isOnTrip
        ? 'Sharing live vehicle location with customer'
        : 'Waiting for nearby vehicle bookings',
      notificationColor: '#f59e0b',
    },
  });
}

export async function stopDriverGpsTracking() {
  const started = await Location.hasStartedLocationUpdatesAsync(BACKGROUND_LOCATION_TASK);
  if (started) {
    await Location.stopLocationUpdatesAsync(BACKGROUND_LOCATION_TASK);
  }
}
