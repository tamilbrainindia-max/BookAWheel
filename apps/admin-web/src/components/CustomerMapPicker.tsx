import { useEffect, useRef } from 'react';
import L from 'leaflet';

interface LatLng {
  lat: number;
  lng: number;
}

interface CustomerMapPickerProps {
  pickup: LatLng;
  drop: LatLng | null;
  driver?: LatLng | null;
  pinMode?: 'pickup' | 'drop';
  interactive?: boolean;
  onSelectPoint?: (coords: LatLng) => void;
}

export function CustomerMapPicker({
  pickup,
  drop,
  driver,
  pinMode = 'drop',
  interactive = true,
  onSelectPoint,
}: CustomerMapPickerProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const pickupMarkerRef = useRef<L.CircleMarker | null>(null);
  const dropMarkerRef = useRef<L.CircleMarker | null>(null);
  const driverMarkerRef = useRef<L.CircleMarker | null>(null);
  const onSelectRef = useRef(onSelectPoint);
  onSelectRef.current = onSelectPoint;

  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;

    const map = L.map(containerRef.current).setView([pickup.lat, pickup.lng], 15);
    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      attribution: '&copy; OpenStreetMap',
      maxZoom: 19,
    }).addTo(map);

    if (interactive) {
      map.on('click', (e: L.LeafletMouseEvent) => {
        onSelectRef.current?.({ lat: e.latlng.lat, lng: e.latlng.lng });
      });
    }

    mapRef.current = map;
    return () => {
      map.remove();
      mapRef.current = null;
      pickupMarkerRef.current = null;
      dropMarkerRef.current = null;
      driverMarkerRef.current = null;
    };
  }, [interactive]);

  // Update Pickup marker & recenter smoothly when pickup changes
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    if (pickupMarkerRef.current) {
      pickupMarkerRef.current.setLatLng([pickup.lat, pickup.lng]);
    } else {
      pickupMarkerRef.current = L.circleMarker([pickup.lat, pickup.lng], {
        radius: 8,
        color: '#10b981',
        fillColor: '#10b981',
        fillOpacity: 0.9,
        weight: 2,
      })
        .addTo(map)
        .bindTooltip('Pickup / Site', { direction: 'top' });
    }
    map.panTo([pickup.lat, pickup.lng]);
  }, [pickup.lat, pickup.lng]);

  // Update Drop marker
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    if (!drop) {
      if (dropMarkerRef.current) {
        dropMarkerRef.current.remove();
        dropMarkerRef.current = null;
      }
      return;
    }

    if (dropMarkerRef.current) {
      dropMarkerRef.current.setLatLng([drop.lat, drop.lng]);
    } else {
      dropMarkerRef.current = L.circleMarker([drop.lat, drop.lng], {
        radius: 8,
        color: '#f59e0b',
        fillColor: '#f59e0b',
        fillOpacity: 0.9,
        weight: 2,
      })
        .addTo(map)
        .bindTooltip('Drop', { direction: 'top' });
    }
    map.panTo([drop.lat, drop.lng]);
  }, [drop?.lat, drop?.lng]);

  // Update live Driver marker during active trip
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    if (!driver) {
      if (driverMarkerRef.current) {
        driverMarkerRef.current.remove();
        driverMarkerRef.current = null;
      }
      return;
    }

    if (driverMarkerRef.current) {
      driverMarkerRef.current.setLatLng([driver.lat, driver.lng]);
    } else {
      driverMarkerRef.current = L.circleMarker([driver.lat, driver.lng], {
        radius: 10,
        color: '#38bdf8',
        fillColor: '#0284c7',
        fillOpacity: 0.95,
        weight: 3,
      })
        .addTo(map)
        .bindTooltip('Driver Live', { permanent: true, direction: 'top' });
    }
  }, [driver?.lat, driver?.lng]);

  return (
    <div className="relative h-64 w-full overflow-hidden rounded-xl border border-slate-700">
      <div ref={containerRef} className="h-full w-full" />
      <div className="pointer-events-none absolute bottom-2 left-2 z-[400] flex gap-2 rounded-md bg-slate-950/90 px-2.5 py-1 text-[10px] text-slate-200">
        {interactive ? (
          <span>
            Tap map to set <strong className="text-amber-400">{pinMode.toUpperCase()}</strong> pin
          </span>
        ) : (
          <span>Live Vehicle Tracking</span>
        )}
      </div>
    </div>
  );
}
