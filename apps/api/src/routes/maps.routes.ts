import { Router } from 'express';
import { env } from '../config/env';

const router = Router();

interface PlaceResult {
  displayName: string;
  lat: number;
  lng: number;
  provider: 'ola' | 'google' | 'osm';
}

/**
 * Hybrid Address Search (Priority order):
 * 1. Ola Maps (when OLA_MAPS_API_KEY is set — 100k free calls/mo for India)
 * 2. Google Places API (New) (when GOOGLE_MAPS_API_KEY is set & billing active)
 * 3. Free OpenStreetMap Nominatim fallback
 */
router.get('/search', async (req, res, next) => {
  try {
    const q = String(req.query.q || '').trim();
    const lat = req.query.lat ? Number(req.query.lat) : undefined;
    const lng = req.query.lng ? Number(req.query.lng) : undefined;

    if (!q) {
      const provider = env.OLA_MAPS_API_KEY
        ? 'ola'
        : env.GOOGLE_MAPS_API_KEY
          ? 'google'
          : 'osm';
      res.json({ results: [], provider });
      return;
    }

    // 1. Ola Maps Autocomplete / Text Search (India-focused, 100k free/mo)
    if (env.OLA_MAPS_API_KEY) {
      try {
        const olaParams = new URLSearchParams({
          input: q,
          api_key: env.OLA_MAPS_API_KEY,
        });
        if (lat !== undefined && lng !== undefined && !Number.isNaN(lat) && !Number.isNaN(lng)) {
          olaParams.set('location', `${lat},${lng}`);
        }
        const olaRes = await fetch(
          `https://api.olamaps.io/places/v1/autocomplete?${olaParams.toString()}`
        );
        if (olaRes.ok) {
          const data = (await olaRes.json()) as {
            predictions?: Array<{
              description?: string;
              geometry?: { location?: { lat: number; lng: number } };
            }>;
          };
          const results: PlaceResult[] = (data.predictions || [])
            .filter((p) => p.geometry?.location)
            .slice(0, 5)
            .map((p) => ({
              displayName: p.description || q,
              lat: p.geometry!.location!.lat,
              lng: p.geometry!.location!.lng,
              provider: 'ola',
            }));
          if (results.length > 0) {
            res.json({ results, provider: 'ola' });
            return;
          }
        }
      } catch {
        // Fall through to Google / OpenStreetMap
      }
    }

    // 1. Google Places API (New) Text Search (auto-activated when GOOGLE_MAPS_API_KEY is set)
    if (env.OLA_MAPS_API_KEY) {
      try {
        const olaRes = await fetch(
          `https://api.olamaps.io/places/v1/reverse-geocode?latlng=${lat},${lng}&api_key=${encodeURIComponent(env.OLA_MAPS_API_KEY)}`
        );
        if (olaRes.ok) {
          const data = (await olaRes.json()) as {
            results?: Array<{ formatted_address?: string }>;
          };
          const addr = data.results?.[0]?.formatted_address;
          if (addr) {
            res.json({ address: addr, provider: 'ola' });
            return;
          }
        }
      } catch {
        // Fall through to Google / OpenStreetMap
      }
    }

    if (env.GOOGLE_MAPS_API_KEY) {
      try {
        const body: Record<string, unknown> = {
          textQuery: q,
          regionCode: 'IN',
          maxResultCount: 5,
        };
        if (lat !== undefined && lng !== undefined && !Number.isNaN(lat) && !Number.isNaN(lng)) {
          body.locationBias = {
            circle: {
              center: { latitude: lat, longitude: lng },
              radius: 35000,
            },
          };
        }
        const gRes = await fetch('https://places.googleapis.com/v1/places:searchText', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-Goog-Api-Key': env.GOOGLE_MAPS_API_KEY,
            'X-Goog-FieldMask': 'places.displayName,places.formattedAddress,places.location',
          },
          body: JSON.stringify(body),
        });
        if (gRes.ok) {
          const data = (await gRes.json()) as {
            places?: Array<{
              displayName?: { text?: string };
              formattedAddress?: string;
              location?: { latitude: number; longitude: number };
            }>;
          };
          if (data.places && data.places.length > 0) {
            const results: PlaceResult[] = data.places
              .filter((p) => p.location)
              .map((p) => {
                const name = p.displayName?.text || '';
                const addr = p.formattedAddress || '';
                return {
                  displayName: name && !addr.includes(name) ? `${name}, ${addr}` : addr || name,
                  lat: p.location!.latitude,
                  lng: p.location!.longitude,
                  provider: 'google',
                };
              });
            if (results.length > 0) {
              res.json({ results, provider: 'google' });
              return;
            }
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

    if (env.OLA_MAPS_API_KEY) {
      try {
        const olaRes = await fetch(
          `https://api.olamaps.io/places/v1/reverse-geocode?latlng=${lat},${lng}&api_key=${encodeURIComponent(env.OLA_MAPS_API_KEY)}`
        );
        if (olaRes.ok) {
          const data = (await olaRes.json()) as {
            results?: Array<{ formatted_address?: string }>;
          };
          const addr = data.results?.[0]?.formatted_address;
          if (addr) {
            res.json({ address: addr, provider: 'ola' });
            return;
          }
        }
      } catch {
        // Fall through to Google / OpenStreetMap
      }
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
