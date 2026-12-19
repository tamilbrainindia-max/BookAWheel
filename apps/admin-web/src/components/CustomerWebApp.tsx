import { FormEvent, useEffect, useRef, useState } from 'react';
import { io, Socket } from 'socket.io-client';
import { Calendar, Clock, KeyRound, Map, MapPin, Navigation, Star } from 'lucide-react';
import { SOCKET_URL } from '../lib/api';
import { DEFAULT_CENTER } from '../lib/geo';
import { CustomerMapPicker } from './CustomerMapPicker';
import { VehicleIcon } from './VehicleIcon';

const PICKUP_NEEDED_MESSAGE =
  'We could not get your location. Allow location access, or open the map and tap your pickup point.';

async function customerFetch<T>(
  path: string,
  token: string | null,
  options: RequestInit = {}
): Promise<T> {
  const res = await fetch(`${SOCKET_URL}${path}`, {
    ...options,
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(options.headers || {}),
    },
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error((data as { error?: string }).error || `Error (${res.status})`);
  return data as T;
}

export function CustomerWebApp({ onBackToAdmin }: { onBackToAdmin: () => void }) {
  const [token, setToken] = useState<string | null>(null);
  const [mode, setMode] = useState<'login' | 'register'>('login');
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [pin, setPin] = useState('');
  const [customerName, setCustomerName] = useState('');
  const [err, setErr] = useState('');
  const [msg, setMsg] = useState('');

  const [categories, setCategories] = useState<any[]>([]);
  const [vehicleGroup, setVehicleGroup] = useState<'PASSENGER' | 'NON_PASSENGER'>('PASSENGER');
  const [selectedCat, setSelectedCat] = useState<any>(null);
  const [pickupAddress, setPickupAddress] = useState('My Current Location');
  const [pickupCoords, setPickupCoords] = useState(DEFAULT_CENTER);
  // Until GPS or a map pin sets it, the pickup is only a map centre and must not be booked
  const hasPickup = pickupCoords !== DEFAULT_CENTER;
  const [dropAddress, setDropAddress] = useState('');
  const [dropCoords, setDropCoords] = useState<{ lat: number; lng: number } | null>(null);
  const [dropSuggestions, setDropSuggestions] = useState<
    Array<{ display_name: string; lat: string; lon: string }>
  >([]);
  const [searchingDrop, setSearchingDrop] = useState(false);
  const [showMapPicker, setShowMapPicker] = useState(false);
  const [mapPinMode, setMapPinMode] = useState<'pickup' | 'drop'>('drop');
  const [showLiveMap, setShowLiveMap] = useState(false);
  const [isScheduled, setIsScheduled] = useState(false);
  const [scheduledAt, setScheduledAt] = useState(() => {
    const d = new Date(Date.now() + 2 * 60 * 60 * 1000);
    const pad = (n: number) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
  });
  const [estimatedHours, setEstimatedHours] = useState('2');
  const [workNotes, setWorkNotes] = useState('');

  const [estimate, setEstimate] = useState<any>(null);
  const [activeBooking, setActiveBooking] = useState<any>(null);
  const [history, setHistory] = useState<any[]>([]);
  const [customerTab, setCustomerTab] = useState<'book' | 'history'>('book');
  const [ratingDraft, setRatingDraft] = useState<Record<string, { score: number; comment: string }>>({});
  const [driverLiveLoc, setDriverLiveLoc] = useState<{ lat: number; lng: number; speed: number } | null>(
    null
  );

  const socketRef = useRef<Socket | null>(null);

  async function loadHistory(authToken: string) {
    const res = await customerFetch<{ bookings: any[] }>('/api/v1/bookings', authToken);
    setHistory(res.bookings);
    // Restore active INSTANT booking if one is currently ongoing (pre-bookings stay in History/Pre-Bookings)
    const ongoing = res.bookings.find(
      (b) =>
        !b.isScheduled &&
        ['SEARCHING', 'DRIVER_ASSIGNED', 'DRIVER_ARRIVED', 'IN_PROGRESS', 'PAUSED', 'COMPLETED'].includes(
          b.status
        )
    );
    if (ongoing) {
      setActiveBooking(ongoing);
      socketRef.current?.emit('booking:join', ongoing.id);
    }
  }

  async function initAfterAuth(authToken: string, userName: string) {
    setToken(authToken);
    setCustomerName(userName);

    const catRes = await customerFetch<{ categories: any[] }>('/api/v1/categories', authToken);
    setCategories(catRes.categories);
    const firstPass =
      catRes.categories.find((c) => (c.vehicleGroup || 'PASSENGER') === 'PASSENGER') ||
      catRes.categories[0];
    if (firstPass) setSelectedCat(firstPass);

    await loadHistory(authToken);

    if ('geolocation' in navigator) {
      navigator.geolocation.getCurrentPosition(
        async (pos) => {
          const lat = pos.coords.latitude;
          const lng = pos.coords.longitude;
          setPickupCoords({ lat, lng });
          setPickupAddress(`Live GPS (${lat.toFixed(4)}, ${lng.toFixed(4)})`);
          // Hybrid reverse-geocode (auto-uses Google when GOOGLE_MAPS_API_KEY is set, else free OSM)
          try {
            const geo = await customerFetch<{ address?: string }>(
              `/api/v1/maps/reverse?lat=${lat}&lng=${lng}`,
              authToken
            );
            if (geo?.address) setPickupAddress(geo.address);
          } catch {
            // Keep Live GPS label if reverse geocode fails
          }
        },
        () => setPickupAddress('Choose your pickup on the map'),
        { enableHighAccuracy: true, timeout: 8000 }
      );
    }
  }

  async function handleAuth(e: FormEvent) {
    e.preventDefault();
    setErr('');
    try {
      const endpoint = mode === 'register' ? '/api/v1/auth/register' : '/api/v1/auth/login';
      const body = mode === 'register' ? { name, phone, pin, role: 'CUSTOMER' } : { phone, pin };
      const res = await customerFetch<{ token: string; user: any }>(endpoint, null, {
        method: 'POST',
        body: JSON.stringify(body),
      });
      await initAfterAuth(res.token, res.user.name);
    } catch (e2) {
      setErr((e2 as Error).message);
    }
  }

  useEffect(() => {
    if (!token) return;
    const s = io(SOCKET_URL, { auth: { token } });
    socketRef.current = s;

    s.on('booking:updated', (updated: any) => {
      setActiveBooking((prev: any) => (prev && prev.id === updated.id ? { ...prev, ...updated } : updated));
    });

    s.on('booking:driver_location', (loc: any) => {
      setDriverLiveLoc({ lat: loc.lat, lng: loc.lng, speed: loc.speed ?? 0 });
    });

    async function handleMapTap(coords: { lat: number; lng: number }) {
    const label = `Pinned (${coords.lat.toFixed(5)}, ${coords.lng.toFixed(5)})`;
    if (mapPinMode === 'pickup' || isHourly) {
      setPickupCoords(coords);
      setPickupAddress(label);
    } else {
      setDropCoords(coords);
      setDropAddress(label);
    }
    setEstimate(null);
    // Hybrid reverse-geocode via backend (Google when key set, else free OSM)
    try {
      const geo = await customerFetch<{ address?: string }>(
        `/api/v1/maps/reverse?lat=${coords.lat}&lng=${coords.lng}`,
        token
      );
      if (geo?.address) {
        if (mapPinMode === 'pickup' || isHourly) setPickupAddress(geo.address);
        else setDropAddress(geo.address);
      }
    } catch {
      // Keep exact GPS coordinates label
    }
  }

  return () => {
      s.disconnect();
    };
  }, [token]);

  async function searchDropAddress(query: string): Promise<{ lat: number; lng: number } | null> {
    if (!query.trim()) return null;
    setSearchingDrop(true);
    try {
      // Hybrid backend search: auto-uses Google Places when GOOGLE_MAPS_API_KEY is set, else free OSM
      const data = await customerFetch<{
        results: Array<{ displayName: string; lat: number; lng: number }>;
      }>(
        `/api/v1/maps/search?q=${encodeURIComponent(query)}&lat=${pickupCoords.lat}&lng=${pickupCoords.lng}`,
        token
      );
      const items = (data.results || []).map((r) => ({
        display_name: r.displayName,
        lat: String(r.lat),
        lon: String(r.lng),
      }));
      setDropSuggestions(items);
      if (items.length > 0) {
        return { lat: Number(items[0].lat), lng: Number(items[0].lon) };
      }
      return null;
    } catch {
      return null;
    } finally {
      setSearchingDrop(false);
    }
  }

  async function resolveDropIfNeeded(): Promise<{ lat: number; lng: number } | null> {
    if (dropCoords) return dropCoords;
    const found = await searchDropAddress(dropAddress);
    if (found) {
      setDropCoords(found);
      setDropSuggestions([]);
      return found;
    }
    setErr('Could not find that drop location on OpenStreetMap. Try a nearby town/landmark name.');
    return null;
  }

  async function checkEstimate() {
    if (!selectedCat || !token) return;
    setErr('');
    if (!hasPickup) {
      setErr(PICKUP_NEEDED_MESSAGE);
      return;
    }
    try {
      const isHourly = selectedCat.bookingMode === 'HOURLY_SITE';
      let resolvedDrop: { lat: number; lng: number } | null = null;
      if (!isHourly) {
        resolvedDrop = await resolveDropIfNeeded();
        if (!resolvedDrop) return;
      }
      const res = await customerFetch<any>('/api/v1/categories/estimate', token, {
        method: 'POST',
        body: JSON.stringify({
          categoryId: selectedCat.id,
          pickupLat: pickupCoords.lat,
          pickupLng: pickupCoords.lng,
          ...(isHourly
            ? { estimatedHours: Number(estimatedHours) || 1 }
            : { dropLat: resolvedDrop!.lat, dropLng: resolvedDrop!.lng }),
        }),
      });
      setEstimate(res);
    } catch (e2) {
      setErr((e2 as Error).message);
    }
  }

  async function bookNow() {
    if (!selectedCat || !token) return;
    setErr('');
    setMsg('');
    if (!hasPickup) {
      setErr(PICKUP_NEEDED_MESSAGE);
      return;
    }
    try {
      const isHourly = selectedCat.bookingMode === 'HOURLY_SITE';
      let resolvedDrop: { lat: number; lng: number } | null = null;
      if (!isHourly) {
        resolvedDrop = await resolveDropIfNeeded();
        if (!resolvedDrop) return;
      }
      const res = await customerFetch<{ booking: any; dispatchedToDrivers: number }>(
        '/api/v1/bookings',
        token,
        {
          method: 'POST',
          body: JSON.stringify({
            categoryId: selectedCat.id,
            pickupLat: pickupCoords.lat,
            pickupLng: pickupCoords.lng,
            pickupAddress,
            ...(isHourly
              ? { estimatedHours: Number(estimatedHours) || 1, workNotes }
              : { dropLat: resolvedDrop!.lat, dropLng: resolvedDrop!.lng, dropAddress }),
            paymentMethod: 'CASH',
            isScheduled,
            ...(isScheduled ? { scheduledAt: new Date(scheduledAt).toISOString() } : {}),
          }),
        }
      );
      if (isScheduled) {
        setMsg(
          `Pre-booking confirmed for ${new Date(scheduledAt).toLocaleString()}! Start OTP: ${res.booking.startOtp} (saved in History).`
        );
        setCustomerTab('history');
      } else {
        setActiveBooking(res.booking);
        setMsg(`Booking sent to ${res.dispatchedToDrivers} nearby driver(s)!`);
        socketRef.current?.emit('booking:join', res.booking.id);
      }
      void loadHistory(token);
    } catch (e2) {
      setErr((e2 as Error).message);
    }
  }

  async function submitRating(bookingId: string) {
    if (!token) return;
    const draft = ratingDraft[bookingId] || { score: 5, comment: '' };
    setErr('');
    try {
      await customerFetch(`/api/v1/bookings/${bookingId}/rate`, token, {
        method: 'POST',
        body: JSON.stringify({ score: draft.score, comment: draft.comment }),
      });
      setMsg(`Thank you! Rated driver ${draft.score}★`);
      if (activeBooking?.id === bookingId) {
        setActiveBooking({ ...activeBooking, ratingScore: draft.score, ratingComment: draft.comment });
      }
      void loadHistory(token);
    } catch (e2) {
      setErr((e2 as Error).message);
    }
  }

  async function cancelBooking() {
    if (!token || !activeBooking) return;
    await customerFetch(`/api/v1/bookings/${activeBooking.id}/cancel`, token, {
      method: 'POST',
      body: JSON.stringify({ reason: 'Customer cancelled' }),
    });
    setActiveBooking(null);
    setDriverLiveLoc(null);
    setMsg('Booking cancelled.');
  }

  const isHourly = selectedCat?.bookingMode === 'HOURLY_SITE';

  async function handleMapTap(coords: { lat: number; lng: number }) {
    const label = `Pinned (${coords.lat.toFixed(5)}, ${coords.lng.toFixed(5)})`;
    if (mapPinMode === 'pickup' || isHourly) {
      setPickupCoords(coords);
      setPickupAddress(label);
    } else {
      setDropCoords(coords);
      setDropAddress(label);
    }
    setEstimate(null);
    // Hybrid reverse-geocode via backend (Google when key set, else free OSM)
    try {
      const geo = await customerFetch<{ address?: string }>(
        `/api/v1/maps/reverse?lat=${coords.lat}&lng=${coords.lng}`,
        token
      );
      if (geo?.address) {
        if (mapPinMode === 'pickup' || isHourly) setPickupAddress(geo.address);
        else setDropAddress(geo.address);
      }
    } catch {
      // Keep exact GPS coordinates label
    }
  }

  return (
    <div className="min-h-screen bg-slate-950 p-4 text-slate-100">
      <div className="mx-auto max-w-md space-y-4">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-sky-500 font-bold text-slate-950">
              BW
            </div>
            <div>
              <h1 className="text-base font-bold text-white">BookAWheel Customer</h1>
              <p className="text-xs text-slate-400">Book Auto, Car, Van & JCB</p>
            </div>
          </div>
          <button
            onClick={onBackToAdmin}
            className="rounded-lg border border-slate-700 px-3 py-1.5 text-xs text-slate-300 hover:bg-slate-800"
          >
            Admin Panel
          </button>
        </div>

        {err && <div className="rounded-lg bg-rose-500/15 p-3 text-xs text-rose-300">{err}</div>}
        {msg && <div className="rounded-lg bg-emerald-500/15 p-3 text-xs text-emerald-300">{msg}</div>}

        {!token ? (
          <form
            onSubmit={handleAuth}
            className="space-y-3 rounded-2xl border border-slate-800 bg-slate-900 p-6"
          >
            <h2 className="text-lg font-bold text-white">
              {mode === 'login' ? 'Customer Sign In' : 'Create Customer Account'}
            </h2>
            {mode === 'register' && (
              <input
                required
                placeholder="Your Full Name"
                value={name}
                onChange={(e) => setName(e.target.value)}
                className="w-full rounded-lg border border-slate-700 bg-slate-800 px-3 py-2.5 text-sm text-white"
              />
            )}
            <input
              required
              placeholder="Phone (Demo: 9000000001)"
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              className="w-full rounded-lg border border-slate-700 bg-slate-800 px-3 py-2.5 text-sm text-white"
            />
            <input
              required
              type="password"
              placeholder="4-Digit PIN"
              value={pin}
              onChange={(e) => setPin(e.target.value)}
              className="w-full rounded-lg border border-slate-700 bg-slate-800 px-3 py-2.5 text-sm text-white"
            />
            <button
              type="submit"
              className="w-full rounded-lg bg-sky-500 py-2.5 text-sm font-bold text-slate-950 hover:bg-sky-400"
            >
              {mode === 'login' ? 'Sign In' : 'Register & Continue'}
            </button>
            <button
              type="button"
              onClick={() => setMode(mode === 'login' ? 'register' : 'login')}
              className="w-full rounded-lg bg-slate-800 py-2 text-xs text-slate-300 hover:bg-slate-700"
            >
              {mode === 'login' ? 'New Customer? Register Here' : 'Already have an account? Sign In'}
            </button>
          </form>
        ) : activeBooking ? (
          <div className="space-y-4 rounded-2xl border border-amber-500/60 bg-slate-900 p-5">
            <div className="flex items-center justify-between">
              <div>
                <div className="text-base font-bold text-white">{activeBooking.categoryName}</div>
                <div className="text-xs text-amber-400">{activeBooking.bookingMode}</div>
              </div>
              <span className="rounded-full bg-amber-500/20 px-3 py-1 text-xs font-bold text-amber-300">
                {activeBooking.status}
              </span>
            </div>

            {activeBooking.startOtp &&
              ['SEARCHING', 'DRIVER_ASSIGNED', 'DRIVER_ARRIVED'].includes(activeBooking.status) && (
                <div className="rounded-xl border border-amber-500 bg-slate-800 p-4 text-center">
                  <div className="flex items-center justify-center gap-1.5 text-xs font-semibold text-amber-400">
                    <KeyRound className="h-3.5 w-3.5" /> FREE START-RIDE OTP (Tell Driver)
                  </div>
                  <div className="mt-1 font-mono text-3xl font-black tracking-[0.35em] text-white">
                    {activeBooking.startOtp}
                  </div>
                </div>
              )}

            <div className="space-y-1 text-xs text-slate-300">
              <div>
                <strong>Pickup/Site:</strong> {activeBooking.pickupAddress}
              </div>
              {activeBooking.dropAddress && (
                <div>
                  <strong>Drop:</strong> {activeBooking.dropAddress}
                </div>
              )}
              {activeBooking.driverName && (
                <div className="text-emerald-400">
                  <strong>Driver:</strong> {activeBooking.driverName} ({activeBooking.driverPhone}) •{' '}
                  {activeBooking.vehicleRegNumber}
                </div>
              )}
            </div>

            <div className="rounded-xl bg-slate-800 p-3 text-xs">
              <div className="mb-1 flex items-center justify-between">
                <div className="flex items-center gap-1.5 font-semibold text-sky-400">
                  <Navigation className="h-3.5 w-3.5" /> Live Driver GPS
                </div>
                <button
                  type="button"
                  onClick={() => setShowLiveMap((v) => !v)}
                  className="flex items-center gap-1 rounded bg-slate-700 px-2 py-0.5 text-[11px] font-semibold text-white hover:bg-slate-600"
                >
                  <Map className="h-3 w-3" /> {showLiveMap ? 'Hide Map' : 'View on Map'}
                </button>
              </div>
              {driverLiveLoc ? (
                <div className="font-mono text-slate-200">
                  Lat: {driverLiveLoc.lat.toFixed(6)} | Lng: {driverLiveLoc.lng.toFixed(6)}
                </div>
              ) : (
                <div className="text-slate-400">
                  {activeBooking.status === 'SEARCHING'
                    ? 'Waiting for a nearby driver to accept...'
                    : 'Connected — waiting for next driver GPS tick...'}
                </div>
              )}
              {showLiveMap && (
                <div className="mt-2.5">
                  <CustomerMapPicker
                    pickup={{ lat: activeBooking.pickupLat, lng: activeBooking.pickupLng }}
                    drop={
                      activeBooking.dropLat && activeBooking.dropLng
                        ? { lat: activeBooking.dropLat, lng: activeBooking.dropLng }
                        : null
                    }
                    driver={driverLiveLoc}
                    interactive={false}
                  />
                </div>
              )}
            </div>

            <div className="text-xl font-extrabold text-emerald-400">
              {activeBooking.finalFare
                ? `Final Fare: ₹${activeBooking.finalFare}`
                : `Estimated Fare: ₹${activeBooking.estimatedFare}`}
            </div>

            {['SEARCHING', 'DRIVER_ASSIGNED', 'DRIVER_ARRIVED'].includes(activeBooking.status) && (
              <button
                onClick={cancelBooking}
                className="w-full rounded-lg bg-slate-800 py-2.5 text-xs font-semibold text-rose-400 hover:bg-slate-700"
              >
                Cancel Booking
              </button>
            )}

            {['COMPLETED', 'PAID'].includes(activeBooking.status) && (
              <div className="space-y-3">
                {activeBooking.ratingScore ? (
                  <div className="rounded-xl bg-amber-500/15 p-3 text-center text-xs font-bold text-amber-300">
                    ★ You rated this driver {activeBooking.ratingScore}/5
                  </div>
                ) : (
                  <div className="space-y-2 rounded-xl border border-amber-500/40 bg-slate-800/80 p-3">
                    <div className="text-xs font-bold text-amber-300">Rate Your Driver</div>
                    <div className="flex gap-1.5">
                      {[1, 2, 3, 4, 5].map((star) => {
                        const current = (ratingDraft[activeBooking.id]?.score ?? 5) >= star;
                        return (
                          <button
                            key={star}
                            type="button"
                            onClick={() =>
                              setRatingDraft((prev) => ({
                                ...prev,
                                [activeBooking.id]: {
                                  score: star,
                                  comment: prev[activeBooking.id]?.comment ?? '',
                                },
                              }))
                            }
                            className="p-1"
                          >
                            <Star
                              className={`h-6 w-6 ${
                                current ? 'fill-amber-400 text-amber-400' : 'text-slate-600'
                              }`}
                            />
                          </button>
                        );
                      })}
                    </div>
                    <input
                      value={ratingDraft[activeBooking.id]?.comment ?? ''}
                      onChange={(e) =>
                        setRatingDraft((prev) => ({
                          ...prev,
                          [activeBooking.id]: {
                            score: prev[activeBooking.id]?.score ?? 5,
                            comment: e.target.value,
                          },
                        }))
                      }
                      placeholder="Optional feedback (e.g. Safe driving, on time)"
                      className="w-full rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs text-white"
                    />
                    <button
                      type="button"
                      onClick={() => void submitRating(activeBooking.id)}
                      className="w-full rounded-lg bg-amber-500 py-2 text-xs font-bold text-slate-950 hover:bg-amber-400"
                    >
                      Submit Rating
                    </button>
                  </div>
                )}

                <button
                  onClick={() => {
                    setActiveBooking(null);
                    setDriverLiveLoc(null);
                    if (token) void loadHistory(token);
                  }}
                  className="w-full rounded-lg bg-sky-500 py-2.5 text-sm font-bold text-slate-950"
                >
                  Book Another Vehicle
                </button>
              </div>
            )}
          </div>
        ) : (
          <div className="space-y-4">
            <div className="flex items-center justify-between">
              <div className="text-sm text-slate-300">
                Hi <strong className="text-white">{customerName}</strong>
              </div>
              <div className="flex gap-1.5 rounded-lg bg-slate-900 p-1 border border-slate-800">
                <button
                  onClick={() => setCustomerTab('book')}
                  className={`rounded-md px-3 py-1 text-xs font-semibold ${
                    customerTab === 'book'
                      ? 'bg-amber-500 text-slate-950'
                      : 'text-slate-400 hover:text-white'
                  }`}
                >
                  Book Ride
                </button>
                <button
                  onClick={() => {
                    setCustomerTab('history');
                    if (token) void loadHistory(token);
                  }}
                  className={`flex items-center gap-1 rounded-md px-3 py-1 text-xs font-semibold ${
                    customerTab === 'history'
                      ? 'bg-amber-500 text-slate-950'
                      : 'text-slate-400 hover:text-white'
                  }`}
                >
                  <Clock className="h-3 w-3" /> History ({history.length})
                </button>
              </div>
            </div>

            {customerTab === 'history' ? (
              <div className="space-y-3">
                {history.length === 0 ? (
                  <div className="rounded-2xl border border-slate-800 bg-slate-900 p-6 text-center text-xs text-slate-400">
                    No rides or vehicle bookings yet.
                  </div>
                ) : (
                  history.map((b) => (
                    <div
                      key={b.id}
                      className="rounded-xl border border-slate-800 bg-slate-900 p-4 text-xs"
                    >
                      <div className="flex items-center justify-between">
                        <div className="font-bold text-white">
                          {b.categoryName}{' '}
                          <span className="font-normal text-amber-400">({b.bookingMode})</span>
                          {b.isScheduled && (
                            <span className="ml-1.5 rounded bg-sky-500/20 px-1.5 py-0.5 text-[10px] font-bold text-sky-300">
                              PRE-BOOKED
                            </span>
                          )}
                        </div>
                        <span className="rounded bg-slate-800 px-2 py-0.5 text-[11px] font-semibold text-slate-200">
                          {b.status}
                        </span>
                      </div>
                      {b.isScheduled && b.scheduledAt && (
                        <div className="mt-1.5 flex items-center justify-between rounded bg-sky-950/60 px-2.5 py-1 text-[11px] text-sky-300">
                          <span>Scheduled: {new Date(b.scheduledAt).toLocaleString()}</span>
                          {b.startOtp && (
                            <span className="font-mono font-bold text-amber-300">
                              OTP: {b.startOtp}
                            </span>
                          )}
                        </div>
                      )}
                      <div className="mt-2 space-y-1 text-slate-300">
                        <div className="truncate">
                          <span className="text-slate-500">From:</span> {b.pickupAddress}
                        </div>
                        {b.dropAddress && (
                          <div className="truncate">
                            <span className="text-slate-500">To:</span> {b.dropAddress}
                          </div>
                        )}
                        {b.driverName && (
                          <div className="text-slate-400">
                            Driver: {b.driverName} • {b.vehicleRegNumber || ''}
                          </div>
                        )}
                      </div>
                      <div className="mt-2.5 flex items-center justify-between border-t border-slate-800 pt-2">
                        <span className="text-[11px] text-slate-500">
                          {new Date(b.createdAt).toLocaleString()}
                        </span>
                        <span className="text-sm font-extrabold text-emerald-400">
                          ₹{b.finalFare ?? b.estimatedFare}
                        </span>
                      </div>

                      {['COMPLETED', 'PAID'].includes(b.status) && b.driverId && (
                        <div className="mt-2 border-t border-slate-800/80 pt-2">
                          {b.ratingScore ? (
                            <div className="flex items-center gap-1 text-[11px] font-semibold text-amber-400">
                              <Star className="h-3.5 w-3.5 fill-amber-400" /> Rated {b.ratingScore}/5
                              {b.ratingComment && (
                                <span className="font-normal text-slate-400">
                                  — “{b.ratingComment}”
                                </span>
                              )}
                            </div>
                          ) : (
                            <div className="flex flex-wrap items-center gap-2">
                              <div className="flex gap-0.5">
                                {[1, 2, 3, 4, 5].map((star) => (
                                  <button
                                    key={star}
                                    type="button"
                                    onClick={() =>
                                      setRatingDraft((prev) => ({
                                        ...prev,
                                        [b.id]: {
                                          score: star,
                                          comment: prev[b.id]?.comment ?? '',
                                        },
                                      }))
                                    }
                                  >
                                    <Star
                                      className={`h-4 w-4 ${
                                        (ratingDraft[b.id]?.score ?? 5) >= star
                                          ? 'fill-amber-400 text-amber-400'
                                          : 'text-slate-600'
                                      }`}
                                    />
                                  </button>
                                ))}
                              </div>
                              <input
                                value={ratingDraft[b.id]?.comment ?? ''}
                                onChange={(e) =>
                                  setRatingDraft((prev) => ({
                                    ...prev,
                                    [b.id]: {
                                      score: prev[b.id]?.score ?? 5,
                                      comment: e.target.value,
                                    },
                                  }))
                                }
                                placeholder="Comment..."
                                className="flex-1 rounded border border-slate-700 bg-slate-800 px-2 py-1 text-[11px] text-white"
                              />
                              <button
                                type="button"
                                onClick={() => void submitRating(b.id)}
                                className="rounded bg-amber-500 px-2.5 py-1 text-[11px] font-bold text-slate-950"
                              >
                                Rate
                              </button>
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  ))
                )}
              </div>
            ) : (
              <>

            {/* Tap 1: Big Passenger vs Non-Passenger (Goods & Heavy) Switch */}
            <div className="grid grid-cols-2 gap-2 rounded-xl border border-slate-800 bg-slate-900 p-1.5">
              <button
                type="button"
                onClick={() => {
                  setVehicleGroup('PASSENGER');
                  const first = categories.find(
                    (c) => (c.vehicleGroup || 'PASSENGER') === 'PASSENGER'
                  );
                  if (first) setSelectedCat(first);
                  setEstimate(null);
                }}
                className={`rounded-lg py-2.5 text-xs font-extrabold transition ${
                  vehicleGroup === 'PASSENGER'
                    ? 'bg-amber-500 text-slate-950 shadow'
                    : 'text-slate-400 hover:text-white'
                }`}
              >
                🚗 Passenger Rides
              </button>
              <button
                type="button"
                onClick={() => {
                  setVehicleGroup('NON_PASSENGER');
                  const first = categories.find((c) => c.vehicleGroup === 'NON_PASSENGER');
                  if (first) setSelectedCat(first);
                  setEstimate(null);
                }}
                className={`rounded-lg py-2.5 text-xs font-extrabold transition ${
                  vehicleGroup === 'NON_PASSENGER'
                    ? 'bg-sky-400 text-slate-950 shadow'
                    : 'text-slate-400 hover:text-white'
                }`}
              >
                🚜 Goods &amp; Heavy
              </button>
            </div>

            {/* Tap 2: Uniform Equal-Size Vehicle Cards (Acting Driver always LAST) */}
            <div className="grid grid-cols-2 gap-2.5">
              {categories
                .filter((cat) => (cat.vehicleGroup || 'PASSENGER') === vehicleGroup)
                .sort((a, b) => {
                  const aOrder = a.slug === 'acting-driver' ? 999 : (a.sortOrder ?? 10);
                  const bOrder = b.slug === 'acting-driver' ? 999 : (b.sortOrder ?? 10);
                  return aOrder - bOrder;
                })
                .map((cat) => {
                  const active = selectedCat?.id === cat.id;
                  return (
                    <button
                      key={cat.id}
                      onClick={() => {
                        setSelectedCat(cat);
                        setEstimate(null);
                      }}
                      className={`flex min-h-[124px] h-full flex-col justify-between rounded-xl border p-3 text-left transition ${
                        active
                          ? 'border-amber-500 bg-amber-500/15 text-white shadow-md shadow-amber-500/10'
                          : 'border-slate-800 bg-slate-900 text-slate-300 hover:border-slate-700'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="flex h-10 w-12 shrink-0 items-center justify-center rounded-lg bg-slate-950/70 border border-slate-800/80">
                          <VehicleIcon slug={cat.slug} icon={cat.icon} className="h-7 w-10" />
                        </div>
                        {cat.capacityLabel && (
                          <span className="rounded bg-sky-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-sky-300 text-right leading-tight">
                            {cat.capacityLabel}
                          </span>
                        )}
                      </div>
                      <div className="mt-2">
                        <div className="text-xs font-extrabold leading-snug text-white line-clamp-1">
                          {cat.name}
                        </div>
                        <div className="mt-0.5 text-[11px] font-medium text-emerald-400">
                          {cat.bookingMode === 'HOURLY_SITE'
                            ? `₹${cat.perHourRate}/hr + ₹${cat.mobilizationFee} mob.`
                            : `Base ₹${cat.baseFare} • ₹${cat.perKmRate}/km`}
                        </div>
                      </div>
                    </button>
                  );
                })}
            </div>

            <div className="space-y-3 rounded-2xl border border-slate-800 bg-slate-900 p-5">
              {/* Instant vs Pre-Book Separate Flow Switch */}
              <div className="flex gap-2 rounded-lg bg-slate-950 p-1">
                <button
                  type="button"
                  onClick={() => setIsScheduled(false)}
                  className={`flex-1 rounded-md py-1.5 text-xs font-bold ${
                    !isScheduled ? 'bg-amber-500 text-slate-950' : 'text-slate-400 hover:text-white'
                  }`}
                >
                  Book Now (Instant)
                </button>
                <button
                  type="button"
                  onClick={() => setIsScheduled(true)}
                  className={`flex flex-1 items-center justify-center gap-1 rounded-md py-1.5 text-xs font-bold ${
                    isScheduled ? 'bg-sky-500 text-slate-950' : 'text-slate-400 hover:text-white'
                  }`}
                >
                  <Calendar className="h-3.5 w-3.5" /> Pre-Book (Schedule)
                </button>
              </div>

              {isScheduled && (
                <div className="rounded-xl border border-sky-500/40 bg-sky-950/30 p-3">
                  <label className="mb-1 block text-[11px] font-semibold text-sky-300">
                    Select Pre-Booking Date & Time
                  </label>
                  <input
                    type="datetime-local"
                    value={scheduledAt}
                    onChange={(e) => setScheduledAt(e.target.value)}
                    className="w-full rounded-lg border border-sky-500/40 bg-slate-900 px-3 py-2 text-sm text-white"
                  />
                </div>
              )}

              <div className="flex items-center gap-1.5 text-sm font-bold text-white">
                <MapPin className="h-4 w-4 text-amber-400" />
                {isHourly ? 'Work-Site Details (Hourly JCB/Tractor)' : 'Trip Pickup & Drop'}
              </div>

              <input
                value={pickupAddress}
                onChange={(e) => setPickupAddress(e.target.value)}
                placeholder={isHourly ? 'Work-Site Address' : 'Pickup Address'}
                className="w-full rounded-lg border border-slate-700 bg-slate-800 px-3 py-2 text-sm text-white"
              />

              {isHourly ? (
                <>
                  <input
                    type="number"
                    min="1"
                    value={estimatedHours}
                    onChange={(e) => setEstimatedHours(e.target.value)}
                    placeholder="Estimated Hours"
                    className="w-full rounded-lg border border-slate-700 bg-slate-800 px-3 py-2 text-sm text-white"
                  />
                  <input
                    value={workNotes}
                    onChange={(e) => setWorkNotes(e.target.value)}
                    placeholder="Work Notes (e.g. Foundation digging)"
                    className="w-full rounded-lg border border-slate-700 bg-slate-800 px-3 py-2 text-sm text-white"
                  />
                </>
              ) : (
                <div className="space-y-2">
                  <div className="flex gap-2">
                    <input
                      value={dropAddress}
                      onChange={(e) => {
                        setDropAddress(e.target.value);
                        setDropCoords(null);
                      }}
                      placeholder="Drop Address (e.g. Mercy Hospital Eruvadi)"
                      className="flex-1 rounded-lg border border-slate-700 bg-slate-800 px-3 py-2 text-sm text-white"
                    />
                    <button
                      type="button"
                      onClick={() => void searchDropAddress(dropAddress)}
                      className="rounded-lg bg-slate-700 px-3 py-2 text-xs font-semibold text-white hover:bg-slate-600"
                    >
                      {searchingDrop ? '...' : 'Find'}
                    </button>
                  </div>
                  {dropCoords && (
                    <div className="text-[11px] text-emerald-400">
                      ✓ Drop pinned: {dropCoords.lat.toFixed(4)}, {dropCoords.lng.toFixed(4)}
                    </div>
                  )}
                  {dropSuggestions.length > 0 && (
                    <div className="max-h-40 overflow-y-auto rounded-lg border border-slate-700 bg-slate-800 text-xs">
                      {dropSuggestions.map((item, i) => (
                        <button
                          key={i}
                          type="button"
                          onClick={() => {
                            setDropAddress(item.display_name);
                            setDropCoords({ lat: Number(item.lat), lng: Number(item.lon) });
                            setDropSuggestions([]);
                            setEstimate(null);
                          }}
                          className="block w-full border-b border-slate-700/60 px-3 py-2 text-left text-slate-200 hover:bg-slate-700"
                        >
                          {item.display_name}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              )}

              {/* Optional Interactive Map Picker Toggle */}
              <div className="space-y-2 pt-1">
                <button
                  type="button"
                  onClick={() => setShowMapPicker((v) => !v)}
                  className="flex w-full items-center justify-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800/60 py-2 text-xs font-semibold text-sky-400 hover:bg-slate-800"
                >
                  <Map className="h-3.5 w-3.5" />
                  {showMapPicker
                    ? 'Hide Map Picker'
                    : 'Pick Exact Location on Map (Optional)'}
                </button>

                {showMapPicker && (
                  <div className="space-y-2">
                    <div className="flex gap-2 text-xs">
                      <button
                        type="button"
                        onClick={() => setMapPinMode('pickup')}
                        className={`flex-1 rounded-md py-1.5 font-semibold ${
                          mapPinMode === 'pickup' || isHourly
                            ? 'bg-emerald-500 text-slate-950'
                            : 'bg-slate-800 text-slate-300'
                        }`}
                      >
                        {isHourly ? 'Set Work-Site Pin' : 'Set Pickup Pin'}
                      </button>
                      {!isHourly && (
                        <button
                          type="button"
                          onClick={() => setMapPinMode('drop')}
                          className={`flex-1 rounded-md py-1.5 font-semibold ${
                            mapPinMode === 'drop'
                              ? 'bg-amber-500 text-slate-950'
                              : 'bg-slate-800 text-slate-300'
                          }`}
                        >
                          Set Drop Pin
                        </button>
                      )}
                    </div>
                    <CustomerMapPicker
                      pickup={pickupCoords}
                      drop={isHourly ? null : dropCoords}
                      pinMode={isHourly ? 'pickup' : mapPinMode}
                      interactive={true}
                      onSelectPoint={(c) => void handleMapTap(c)}
                    />
                  </div>
                )}
              </div>

              {estimate && (
                <div className="rounded-xl bg-emerald-950/60 p-3 text-xs text-emerald-300">
                  <div className="text-base font-bold text-emerald-400">
                    Estimated Fare: ₹{estimate.estimatedFare}
                  </div>
                  <div>
                    {estimate.bookingMode === 'HOURLY_SITE'
                      ? `${estimate.nearbyDriversCount} nearby operator(s) available`
                      : `${estimate.distanceKm} km (~${estimate.durationMin} min) • ${estimate.nearbyDriversCount} nearby driver(s)`}
                  </div>
                </div>
              )}

              <div className="flex gap-2">
                <button
                  onClick={checkEstimate}
                  className="flex-1 rounded-lg bg-slate-800 py-2.5 text-xs font-bold text-slate-200 hover:bg-slate-700"
                >
                  Check Fare
                </button>
                <button
                  onClick={bookNow}
                  className={`flex-1 rounded-lg py-2.5 text-sm font-bold text-slate-950 ${
                    isScheduled ? 'bg-sky-400 hover:bg-sky-300' : 'bg-amber-500 hover:bg-amber-400'
                  }`}
                >
                  {isScheduled ? 'Confirm Pre-Booking' : 'Book Now'}
                </button>
              </div>
            </div>
              </>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
