import * as SecureStore from 'expo-secure-store';

const SAVED_PLACES_KEY = 'bookawheel_saved_places_v2';
const LEGACY_SAVED_PLACES_KEY = 'bookawheel_saved_places_v1';
const RECENT_PLACES_KEY = 'bookawheel_recent_places_v1';

export type SavedPlaceIcon =
  | 'home-outline'
  | 'briefcase-outline'
  | 'medkit-outline'
  | 'school-outline'
  | 'cart-outline'
  | 'airplane-outline'
  | 'train-outline'
  | 'star-outline'
  | 'location-outline';

export interface SavedPlace {
  id: string;
  label: string;
  icon: SavedPlaceIcon;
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
    if (raw) {
      const parsed = JSON.parse(raw) as SavedPlace[];
      return Array.isArray(parsed) ? parsed : [];
    }
    // One-time migration from legacy 3-slot storage
    const legacyRaw = await SecureStore.getItemAsync(LEGACY_SAVED_PLACES_KEY);
    if (legacyRaw) {
      const legacy = JSON.parse(legacyRaw) as Array<{
        slot?: string;
        label: string;
        address: string;
        lat: number;
        lng: number;
      }>;
      if (Array.isArray(legacy) && legacy.length > 0) {
        const migrated: SavedPlace[] = legacy.map((p, idx) => ({
          id: `${p.slot || 'place'}-${idx}-${Date.now()}`,
          label: p.label,
          icon:
            p.slot === 'home'
              ? 'home-outline'
              : p.slot === 'work'
                ? 'briefcase-outline'
                : 'star-outline',
          address: p.address,
          lat: p.lat,
          lng: p.lng,
        }));
        await SecureStore.setItemAsync(SAVED_PLACES_KEY, JSON.stringify(migrated));
        return migrated;
      }
    }
    return [];
  } catch {
    return [];
  }
}

export async function addSavedPlace(place: {
  label: string;
  icon: SavedPlaceIcon;
  address: string;
  lat: number;
  lng: number;
}): Promise<SavedPlace[]> {
  const existing = await loadSavedPlaces();
  const cleanLabel = place.label.trim();
  const newItem: SavedPlace = {
    id: `sp-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    label: cleanLabel,
    icon: place.icon,
    address: place.address.trim(),
    lat: place.lat,
    lng: place.lng,
  };
  // Replace if same label exists (case-insensitive), otherwise append up to 25 places
  const filtered = existing.filter((p) => p.label.toLowerCase() !== cleanLabel.toLowerCase());
  const next = [newItem, ...filtered].slice(0, 25);
  try {
    await SecureStore.setItemAsync(SAVED_PLACES_KEY, JSON.stringify(next));
  } catch {
    // Ignore storage errors
  }
  return next;
}

export async function removeSavedPlace(id: string): Promise<SavedPlace[]> {
  const existing = await loadSavedPlaces();
  const next = existing.filter((p) => p.id !== id);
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
  ].slice(0, 8);
  try {
    await SecureStore.setItemAsync(RECENT_PLACES_KEY, JSON.stringify(next));
  } catch {
    // Ignore
  }
  return next;
}
