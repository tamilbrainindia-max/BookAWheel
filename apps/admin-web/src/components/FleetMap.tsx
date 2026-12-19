import { useEffect, useRef } from 'react';
import L from 'leaflet';
import { DEFAULT_CENTER } from '../lib/geo';

export interface FleetVehicle {
  driverId: string;
  name: string;
  phone: string;
  isOnline: boolean;
  lat: number;
  lng: number;
  regNumber?: string;
  model?: string;
  categoryName?: string;
  categorySlug?: string;
}

/** Names and vehicle details are typed by drivers, so they must never be treated as HTML. */
function escapeHtml(value: unknown): string {
  return String(value ?? '').replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!
  );
}

interface FleetMapProps {
  fleet: FleetVehicle[];
}

export function FleetMap({ fleet }: FleetMapProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const markersRef = useRef<Map<string, L.CircleMarker>>(new Map());
  const hasFittedRef = useRef(false);

  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;

    const map = L.map(containerRef.current).setView([DEFAULT_CENTER.lat, DEFAULT_CENTER.lng], 11);
    // 100% Free OpenStreetMap tiles (no API key required)
    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      attribution: '&copy; OpenStreetMap contributors',
      maxZoom: 19,
    }).addTo(map);

    mapRef.current = map;
    return () => {
      map.remove();
      mapRef.current = null;
      hasFittedRef.current = false;
      markersRef.current.clear();
    };
  }, []);

  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    const activeIds = new Set<string>();
    fleet.forEach((v) => {
      if (typeof v.lat !== 'number' || typeof v.lng !== 'number') return;
      activeIds.add(v.driverId);

      const color = v.isOnline
        ? v.categorySlug === 'jcb' || v.categorySlug === 'tractor'
          ? '#f59e0b'
          : '#10b981'
        : '#64748b';

      const popupHtml = `
        <div style="color:#0f172a;font-family:sans-serif;min-width:160px">
          <strong>${escapeHtml(v.name)}</strong><br/>
          <span style="font-size:12px">${escapeHtml(v.categoryName || 'Vehicle')} • ${escapeHtml(v.regNumber || 'N/A')}</span><br/>
          <span style="font-size:12px">Phone: ${escapeHtml(v.phone)}</span><br/>
          <span style="font-size:11px;font-weight:600;color:${v.isOnline ? '#059669' : '#64748b'}">
            ${v.isOnline ? '● ONLINE' : '○ OFFLINE'}
          </span>
        </div>
      `;

      const existing = markersRef.current.get(v.driverId);
      if (existing) {
        existing.setLatLng([v.lat, v.lng]);
        existing.setStyle({ color, fillColor: color });
        existing.setPopupContent(popupHtml);
      } else {
        const marker = L.circleMarker([v.lat, v.lng], {
          radius: 9,
          color,
          fillColor: color,
          fillOpacity: 0.85,
          weight: 2,
        })
          .addTo(map)
          .bindPopup(popupHtml);
        markersRef.current.set(v.driverId, marker);
      }
    });

    // Remove stale markers
    for (const [id, marker] of markersRef.current.entries()) {
      if (!activeIds.has(id)) {
        marker.remove();
        markersRef.current.delete(id);
      }
    }

    // Show the fleet once when it first loads; after that the admin's own pan and zoom are left alone
    if (!hasFittedRef.current) {
      const located = fleet.filter((v) => typeof v.lat === 'number' && typeof v.lng === 'number');
      const online = located.filter((v) => v.isOnline);
      const shown = online.length > 0 ? online : located;
      if (shown.length > 0) {
        map.fitBounds(L.latLngBounds(shown.map((v) => [v.lat, v.lng] as [number, number])), {
          padding: [40, 40],
          maxZoom: 13,
        });
        hasFittedRef.current = true;
      }
    }
  }, [fleet]);

  return (
    <div className="relative h-[440px] w-full overflow-hidden rounded-xl border border-slate-800">
      <div ref={containerRef} className="h-full w-full" />
      <div className="absolute bottom-3 left-3 z-[400] flex gap-3 rounded-lg bg-slate-900/90 px-3 py-1.5 text-xs text-slate-200 backdrop-blur">
        <span className="flex items-center gap-1.5">
          <span className="h-2.5 w-2.5 rounded-full bg-emerald-500" /> Auto / Car / Van
        </span>
        <span className="flex items-center gap-1.5">
          <span className="h-2.5 w-2.5 rounded-full bg-amber-500" /> JCB / Heavy
        </span>
        <span className="flex items-center gap-1.5">
          <span className="h-2.5 w-2.5 rounded-full bg-slate-500" /> Offline
        </span>
      </div>
    </div>
  );
}
