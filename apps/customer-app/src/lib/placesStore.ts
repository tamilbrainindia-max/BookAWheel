import * as SecureStore from 'expo-secure-store';

const SAVED_PLACES_KEY = 'bookawheel_saved_places_v1';
const RECENT_PLACES_KEY = 'bookawheel_recent_places_v1';

export type SavedPlaceSlot = 'home' | 'work' | 'fav';

export interface SavedPlace {
  slot: SavedPlaceSlot;
  label: string;
  address: string;
  lat: number;
  lng: number;
}

export interface RecentPlace {
  address: string;
  lat: number;
  lng: number;
  usedAt: number;
}

export async function loadSavedPlaces(): Promise<SavedPlace[]> {
  try {
    const raw = await SecureStore.getItemAsync(SAVED_PLACES_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as SavedPlace[];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export async function upsertSavedPlace(place: SavedPlace): Promise<SavedPlace[]> {
  const existing = await loadSavedPlaces();
  const next = [place, ...existing.filter((p) => p.slot !== place.slot)];
  try {
    await SecureStore.setItemAsync(SAVED_PLACES_KEY, JSON.stringify(next));
  } catch {
    // Ignore storage errors
  }
  return next;
}

export async function removeSavedPlace(slot: SavedPlaceSlot): Promise<SavedPlace[]> {
  const existing = await loadSavedPlaces();
  const next = existing.filter((p) => p.slot !== slot);
  try {
    await SecureStore.setItemAsync(SAVED_PLACES_KEY, JSON.stringify(next));
  } catch {
    // Ignore
  }
  return next;
}

export async function loadRecentPlaces(): Promise<RecentPlace[]> {
  try {
    const raw = await SecureStore.getItemAsync(RECENT_PLACES_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as RecentPlace[];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export async function recordRecentPlace(place: {
  address: string;
  lat: number;
  lng: number;
}): Promise<RecentPlace[]> {
  const cleanAddr = place.address.trim();
  if (!cleanAddr) return loadRecentPlaces();
  const existing = await loadRecentPlaces();
  const deduped = existing.filter(
    (p) => p.address.toLowerCase() !== cleanAddr.toLowerCase()
  );
  const next: RecentPlace[] = [
    { address: cleanAddr, lat: place.lat, lng: place.lng, usedAt: Date.now() },
    ...deduped,
  ].slice(0, 6);
  try {
    await SecureStore.setItemAsync(RECENT_PLACES_KEY, JSON.stringify(next));
  } catch {
    // Ignore
  }
  return next;
}
