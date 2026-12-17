import { Router } from 'express';
import { env } from '../config/env';

const router = Router();

interface PlaceResult {
  displayName: string;
  lat: number;
  lng: number;
  provider: 'google' | 'osm';
}

/**
 * Hybrid Address Search:
 * - Uses Google Places API automatically when GOOGLE_MAPS_API_KEY is configured in .env
 * - Falls back to 100% Free OpenStreetMap Nominatim when no key is set
 */
router.get('/search', async (req, res, next) => {
  try {
    const q = String(req.query.q || '').trim();
    const lat = req.query.lat ? Number(req.query.lat) : undefined;
    const lng = req.query.lng ? Number(req.query.lng) : undefined;

    if (!q) {
      res.json({ results: [], provider: env.GOOGLE_MAPS_API_KEY ? 'google' : 'osm' });
      return;
    }

    // 1. Google Places Text Search (auto-activated when GOOGLE_MAPS_API_KEY is set)
    if (env.GOOGLE_MAPS_API_KEY) {
      try {
        const params = new URLSearchParams({
          query: q,
          region: 'in',
          key: env.GOOGLE_MAPS_API_KEY,
        });
        if (lat !== undefined && lng !== undefined && !Number.isNaN(lat) && !Number.isNaN(lng)) {
          params.set('location', `${lat},${lng}`);
          params.set('radius', '35000');
        }
        const gRes = await fetch(
          `https://maps.googleapis.com/maps/api/place/textsearch/json?${params.toString()}`
        );
        if (gRes.ok) {
          const data = (await gRes.json()) as {
            status: string;
            results?: Array<{
              name: string;
              formatted_address: string;
              geometry: { location: { lat: number; lng: number } };
            }>;
          };
          if (data.status === 'OK' && data.results && data.results.length > 0) {
            const results: PlaceResult[] = data.results.slice(0, 5).map((r) => ({
              displayName: r.formatted_address.includes(r.name)
                ? r.formatted_address
                : `${r.name}, ${r.formatted_address}`,
              lat: r.geometry.location.lat,
              lng: r.geometry.location.lng,
              provider: 'google',
            }));
            res.json({ results, provider: 'google' });
            return;
          }
        }
      } catch {
        // Fall back to OpenStreetMap if Google request fails
      }
    }

    // 2. Free OpenStreetMap Nominatim fallback
    const osmParams = new URLSearchParams({
      format: 'json',
      countrycodes: 'in',
      limit: '5',
      q,
    });
    if (lat !== undefined && lng !== undefined && !Number.isNaN(lat) && !Number.isNaN(lng)) {
      const d = 0.6;
      osmParams.set('viewbox', `${lng - d},${lat + d},${lng + d},${lat - d}`);
    }
    const osmRes = await fetch(
      `https://nominatim.openstreetmap.org/search?${osmParams.toString()}`,
      { headers: { 'User-Agent': 'BookAWheel/1.0' } }
    );
    const items = osmRes.ok
      ? ((await osmRes.json()) as Array<{ display_name: string; lat: string; lon: string }>)
      : [];

    const results: PlaceResult[] = items.map((i) => ({
      displayName: i.display_name,
      lat: Number(i.lat),
      lng: Number(i.lon),
      provider: 'osm',
    }));

    res.json({ results, provider: 'osm' });
  } catch (err) {
    next(err);
  }
});

/**
 * Hybrid Reverse Geocoding (Lat/Lng -> Readable Address)
 */
router.get('/reverse', async (req, res, next) => {
  try {
    const lat = Number(req.query.lat);
    const lng = Number(req.query.lng);
    if (Number.isNaN(lat) || Number.isNaN(lng)) {
      res.status(400).json({ error: 'Valid lat and lng are required' });
      return;
    }

    if (env.GOOGLE_MAPS_API_KEY) {
      try {
        const gRes = await fetch(
          `https://maps.googleapis.com/maps/api/geocode/json?latlng=${lat},${lng}&key=${env.GOOGLE_MAPS_API_KEY}`
        );
        if (gRes.ok) {
          const data = (await gRes.json()) as {
            status: string;
            results?: Array<{ formatted_address: string }>;
          };
          if (data.status === 'OK' && data.results?.[0]?.formatted_address) {
            res.json({ address: data.results[0].formatted_address, provider: 'google' });
            return;
          }
        }
      } catch {
        // Fall back to OpenStreetMap
      }
    }

    const osmRes = await fetch(
      `https://nominatim.openstreetmap.org/reverse?format=json&lat=${lat}&lon=${lng}`,
      { headers: { 'User-Agent': 'BookAWheel/1.0' } }
    );
    if (osmRes.ok) {
      const geo = (await osmRes.json()) as { display_name?: string };
      if (geo?.display_name) {
        res.json({ address: geo.display_name, provider: 'osm' });
        return;
      }
    }

    res.json({ address: `Live GPS (${lat.toFixed(5)}, ${lng.toFixed(5)})`, provider: 'osm' });
  } catch (err) {
    next(err);
  }
});

export default router;
