import { FormEvent, useEffect, useRef, useState } from 'react';
import { io, Socket } from 'socket.io-client';
import { Calendar, Clock, MapPin, Navigation, Power } from 'lucide-react';
import { SOCKET_URL } from '../lib/api';

async function driverFetch<T>(path: string, token: string | null, options: RequestInit = {}): Promise<T> {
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

export function DriverWebApp({ onBackToAdmin }: { onBackToAdmin: () => void }) {
  const [token, setToken] = useState<string | null>(null);
  const [mode, setMode] = useState<'register' | 'login'>('register');
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [pin, setPin] = useState('1234');
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');

  const [driverName, setDriverName] = useState('');
  const [kycStatus, setKycStatus] = useState('PENDING');
  const [vehicle, setVehicle] = useState<any>(null);
  const [categories, setCategories] = useState<any[]>([]);
  const [selectedCatId, setSelectedCatId] = useState('');
  const [licenseNo, setLicenseNo] = useState('TN-01-2026-0001');
  const [regNumber, setRegNumber] = useState('TN-01-BW-9999');
  const [model, setModel] = useState('Bajaj Auto / JCB 3DX');

  const [isOnline, setIsOnline] = useState(false);
  const [coords, setCoords] = useState<{ lat: number; lng: number; accuracy?: number } | null>(null);
  const [incomingRequest, setIncomingRequest] = useState<any>(null);
  const [activeBooking, setActiveBooking] = useState<any>(null);
  const [myPrebookings, setMyPrebookings] = useState<any[]>([]);
  const [scheduledOpen, setScheduledOpen] = useState<any[]>([]);
  const [history, setHistory] = useState<any[]>([]);
  const [earnings, setEarnings] = useState<any>({
    todayEarnings: 0,
    todayTrips: 0,
    walletBalance: 0,
    billingModel: 'COMMISSION',
    commissionDue: 0,
    creditLimit: 500,
    subscriptionExpiresAt: null,
  });
  const [driverTab, setDriverTab] = useState<'duty' | 'prebookings' | 'history'>('duty');
  const [startOtpInput, setStartOtpInput] = useState('');

  const socketRef = useRef<Socket | null>(null);
  const watchIdRef = useRef<number | null>(null);
  const activeBookingRef = useRef<any>(null);
  activeBookingRef.current = activeBooking;

  async function loadProfile(authToken: string) {
    const [me, catRes, histRes, earnRes, schedRes] = await Promise.all([
      driverFetch<any>('/api/v1/auth/me', authToken),
      driverFetch<{ categories: any[] }>('/api/v1/categories', authToken),
      driverFetch<{ bookings: any[] }>('/api/v1/bookings', authToken),
      driverFetch<any>('/api/v1/drivers/earnings', authToken),
      driverFetch<{ bookings: any[] }>('/api/v1/bookings/scheduled/open', authToken),
    ]);
    setDriverName(me.user.name);
    setKycStatus(me.driverProfile?.kyc_status || 'PENDING');
    setVehicle(me.vehicles?.[0] || null);
    setCategories(catRes.categories);
    setHistory(histRes.bookings);
    setEarnings(earnRes);
    setScheduledOpen(schedRes.bookings);
    if (!selectedCatId && catRes.categories.length > 0) {
      setSelectedCatId(catRes.categories[0].id);
    }

    // Separate upcoming Admin-assigned/claimed pre-bookings from today's instant active ride
    const assignedUpcoming = histRes.bookings.filter(
      (b) => b.isScheduled && b.status === 'DRIVER_ASSIGNED'
    );
    setMyPrebookings(assignedUpcoming);

    const ongoing = histRes.bookings.find((b) =>
      b.isScheduled
        ? ['DRIVER_ARRIVED', 'IN_PROGRESS', 'PAUSED', 'COMPLETED'].includes(b.status)
        : ['DRIVER_ASSIGNED', 'DRIVER_ARRIVED', 'IN_PROGRESS', 'PAUSED', 'COMPLETED'].includes(
            b.status
          )
    );
    if (ongoing) {
      setActiveBooking(ongoing);
      socketRef.current?.emit('booking:join', ongoing.id);
    }
  }

  async function handleAuth(e: FormEvent) {
    e.preventDefault();
    setErr('');
    setMsg('');
    try {
      const endpoint = mode === 'register' ? '/api/v1/auth/register' : '/api/v1/auth/login';
      const payload =
        mode === 'register' ? { name, phone, pin, role: 'DRIVER' } : { phone, pin };
      const res = await driverFetch<{ token: string; user: any }>(endpoint, null, {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      setToken(res.token);
      await loadProfile(res.token);
    } catch (e2) {
      setErr((e2 as Error).message);
    }
  }

  async function submitKyc(e: FormEvent) {
    e.preventDefault();
    if (!token || !selectedCatId) return;
    setErr('');
    try {
      await driverFetch('/api/v1/drivers/kyc', token, {
        method: 'POST',
        body: JSON.stringify({ licenseNo, categoryId: selectedCatId, regNumber, model }),
      });
      setMsg('Vehicle submitted! Approve it in Admin -> Drivers & KYC (or go online now to test GPS).');
      await loadProfile(token);
    } catch (e2) {
      setErr((e2 as Error).message);
    }
  }

  useEffect(() => {
    if (!token) return;
    const s = io(SOCKET_URL, { auth: { token } });
    socketRef.current = s;
    s.on('booking:new_request', (payload: { booking: any }) => {
      setIncomingRequest(payload.booking);
      setMsg(`New ${payload.booking.categoryName} booking request received!`);
    });
    s.on('booking:updated', (updated: any) => {
      setActiveBooking((prev: any) => (prev && prev.id === updated.id ? updated : prev));
    });
    s.on('booking:prebooking_reminder', (alert: { title: string; body: string }) => {
      setMsg(`🔔 REMINDER: ${alert.title} — ${alert.body}`);
    });
    s.on('booking:prebooking_assigned', (alert: { title: string; body: string }) => {
      setMsg(`📅 ${alert.title} — ${alert.body}`);
      if (token) void loadProfile(token);
    });
    return () => {
      s.disconnect();
      if (watchIdRef.current !== null) navigator.geolocation.clearWatch(watchIdRef.current);
    };
  }, [token]);

  async function refreshOpenRequests() {
    if (!token) return;
    const open = await driverFetch<{ bookings: any[] }>('/api/v1/bookings/open/available', token);
    if (open.bookings.length > 0) setIncomingRequest(open.bookings[0]);
    else setMsg('No open requests for your vehicle category right now.');
  }

  async function acceptBooking(bookingId: string) {
    if (!token) return;
    setErr('');
    try {
      const res = await driverFetch<{ booking: any }>(`/api/v1/bookings/${bookingId}/accept`, token, {
        method: 'POST',
      });
      setActiveBooking(res.booking);
      setIncomingRequest(null);
      socketRef.current?.emit('booking:join', bookingId);
      setMsg('Booking accepted! Head to pickup / work site.');
    } catch (e2) {
      setErr((e2 as Error).message);
    }
  }

  async function driverAction(path: string, body?: object) {
    if (!token || !activeBooking) return;
    setErr('');
    try {
      const res = await driverFetch<{ booking: any }>(
        `/api/v1/bookings/${activeBooking.id}/${path}`,
        token,
        { method: 'POST', ...(body ? { body: JSON.stringify(body) } : {}) }
      );
      setActiveBooking(res.booking);
      if (path === 'confirm-payment') {
        setMsg('Payment confirmed! Trip closed.');
        setActiveBooking(null);
      }
      if (path === 'complete' || path === 'confirm-payment') {
        void loadProfile(token);
      }
    } catch (e2) {
      setErr((e2 as Error).message);
    }
  }

  function toggleOnline() {
    if (!token || !vehicle) {
      setErr('Please submit your vehicle details first.');
      return;
    }
    setErr('');
    if (isOnline) {
      if (watchIdRef.current !== null) {
        navigator.geolocation.clearWatch(watchIdRef.current);
        watchIdRef.current = null;
      }
      socketRef.current?.emit('driver:go_offline', { categoryId: vehicle.category_id });
      void driverFetch('/api/v1/drivers/status', token, {
        method: 'POST',
        body: JSON.stringify({ isOnline: false, categoryId: vehicle.category_id }),
      });
      setIsOnline(false);
      setMsg('You are now OFFLINE.');
      return;
    }

    if (!('geolocation' in navigator)) {
      setErr('Geolocation is not supported in this browser.');
      return;
    }

    setMsg('Requesting real GPS location...');
    watchIdRef.current = navigator.geolocation.watchPosition(
      (pos) => {
        const lat = pos.coords.latitude;
        const lng = pos.coords.longitude;
        const heading = pos.coords.heading ?? 0;
        const speed = pos.coords.speed ?? 0;
        setCoords({ lat, lng, accuracy: Math.round(pos.coords.accuracy) });
        setIsOnline(true);
        setMsg('Live GPS streaming to Admin Fleet Map!');

        socketRef.current?.emit('driver:go_online', { categoryId: vehicle.category_id, lat, lng });
        socketRef.current?.emit('driver:location_update', {
          categoryId: vehicle.category_id,
          bookingId: activeBookingRef.current?.id,
          lat,
          lng,
          heading,
          speed,
          timestamp: Date.now(),
        });
      },
      (geoErr) => {
        setErr(`GPS Error: ${geoErr.message}. Please allow Location permission in your browser.`);
      },
      { enableHighAccuracy: true, maximumAge: 3000, timeout: 15000 }
    );
  }

  return (
    <div className="min-h-screen bg-slate-950 p-4 text-slate-100">
      <div className="mx-auto max-w-md space-y-4">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-amber-500 font-bold text-slate-950">
              BW
            </div>
            <div>
              <h1 className="text-base font-bold text-white">BookAWheel Driver</h1>
              <p className="text-xs text-slate-400">Real GPS Live Tracker</p>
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
              {mode === 'register' ? 'Register with Your Mobile' : 'Driver Sign In'}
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
              placeholder="Your 10-Digit Mobile Number"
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
              className="w-full rounded-lg bg-amber-500 py-2.5 text-sm font-bold text-slate-950 hover:bg-amber-400"
            >
              {mode === 'register' ? 'Register & Continue' : 'Sign In'}
            </button>
            <button
              type="button"
              onClick={() => setMode(mode === 'register' ? 'login' : 'register')}
              className="w-full rounded-lg bg-slate-800 py-2 text-xs text-slate-300 hover:bg-slate-700"
            >
              {mode === 'register' ? 'Already registered? Sign In' : 'New Driver? Register Here'}
            </button>
          </form>
        ) : (
          <div className="space-y-4">
            <div className="rounded-2xl border border-slate-800 bg-slate-900 p-5">
              <div className="flex items-center justify-between">
                <div>
                  <div className="flex items-center gap-2 text-lg font-bold text-white">
                    {driverName}
                    <span className="rounded bg-amber-500/20 px-1.5 py-0.5 text-xs font-bold text-amber-300">
                      ★ {Number(earnings.ratingAvg ?? 5).toFixed(1)}
                    </span>
                  </div>
                  <div className="text-xs text-slate-400">
                    KYC: <span className="text-amber-400">{kycStatus}</span>
                    {vehicle && ` • ${vehicle.category_name} (${vehicle.reg_number})`}
                  </div>
                </div>
                <button
                  onClick={toggleOnline}
                  className={`flex items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-bold ${
                    isOnline
                      ? 'bg-emerald-500 text-slate-950'
                      : 'bg-slate-800 text-slate-200 hover:bg-slate-700'
                  }`}
                >
                  <Power className="h-4 w-4" /> {isOnline ? 'ONLINE' : 'GO ONLINE'}
                </button>
              </div>

              <div className="mt-4 grid grid-cols-3 gap-2 text-center">
                <div className="rounded-lg bg-slate-800/70 p-2">
                  <div className="text-[10px] text-slate-400">Today</div>
                  <div className="text-sm font-extrabold text-emerald-400">₹{earnings.todayEarnings}</div>
                </div>
                <div className="rounded-lg bg-slate-800/70 p-2">
                  <div className="text-[10px] text-slate-400">Trips Today</div>
                  <div className="text-sm font-extrabold text-white">{earnings.todayTrips}</div>
                </div>
                <div className="rounded-lg bg-slate-800/70 p-2">
                  <div className="text-[10px] text-slate-400">
                    {earnings.billingModel === 'SUBSCRIPTION' ? '0% Comm Pass' : 'Comm. Due'}
                  </div>
                  <div className="text-sm font-extrabold text-amber-400">
                    {earnings.billingModel === 'SUBSCRIPTION'
                      ? earnings.subscriptionExpiresAt
                        ? new Date(earnings.subscriptionExpiresAt).toLocaleDateString()
                        : 'Expired'
                      : `₹${earnings.commissionDue ?? 0} / ₹${earnings.creditLimit ?? 500}`}
                  </div>
                </div>
              </div>

              <div className="mt-3 rounded-xl bg-slate-800/80 p-3 text-xs text-slate-300">
                <div className="mb-1 flex items-center gap-1.5 font-semibold text-sky-400">
                  <Navigation className="h-3.5 w-3.5" /> Real Device GPS
                </div>
                {coords ? (
                  <div className="font-mono">
                    Lat: {coords.lat.toFixed(6)} | Lng: {coords.lng.toFixed(6)} (±{coords.accuracy}m)
                  </div>
                ) : (
                  <div>Click GO ONLINE to stream your real location to the Admin Fleet Map.</div>
                )}
              </div>
            </div>

            {/* Payment Pending Banner for Commission Due or Expired Subscription Pass */}
            {earnings.billingModel === 'COMMISSION' && (earnings.commissionDue ?? 0) > 0 && (
              <div
                className={`rounded-2xl border p-4 text-xs ${
                  earnings.commissionDue >= (earnings.creditLimit ?? 500)
                    ? 'border-rose-500 bg-rose-500/15 text-rose-200'
                    : 'border-amber-500/70 bg-amber-500/10 text-amber-200'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="text-sm font-extrabold">
                    {earnings.commissionDue >= (earnings.creditLimit ?? 500)
                      ? 'PAYMENT PENDING — BOOKINGS PAUSED'
                      : 'PAYMENT PENDING TO ADMIN'}
                  </div>
                  <button
                    onClick={() => token && void loadProfile(token)}
                    className="rounded-md bg-slate-900/80 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-slate-800"
                  >
                    Refresh
                  </button>
                </div>
                <div className="mt-1.5 text-base font-black text-white">
                  Amount Due: ₹{earnings.commissionDue}{' '}
                  <span className="text-xs font-normal text-slate-300">
                    (Credit Limit: ₹{earnings.creditLimit ?? 500})
                  </span>
                </div>
                <div className="mt-1 text-[11px] opacity-90">
                  {earnings.commissionDue >= (earnings.creditLimit ?? 500)
                    ? 'You have reached your credit limit. Please pay via UPI/Cash to BookAWheel Admin to unlock new bookings.'
                    : 'Please settle your pending platform commission via UPI/Cash with BookAWheel Admin before reaching your limit.'}
                </div>
              </div>
            )}

            {earnings.billingModel === 'SUBSCRIPTION' &&
              (!earnings.subscriptionExpiresAt ||
                new Date(earnings.subscriptionExpiresAt).getTime() < Date.now()) && (
                <div className="rounded-2xl border border-rose-500 bg-rose-500/15 p-4 text-xs text-rose-200">
                  <div className="flex items-center justify-between gap-2">
                    <div className="text-sm font-extrabold">PAYMENT PENDING — PASS EXPIRED</div>
                    <button
                      onClick={() => token && void loadProfile(token)}
                      className="rounded-md bg-slate-900/80 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-slate-800"
                    >
                      Refresh
                    </button>
                  </div>
                  <div className="mt-1.5 text-[11px]">
                    Your Zero-Commission Pass has expired. Pay ₹149 (7 days) or ₹499 (30 days) via
                    UPI/Cash to BookAWheel Admin to resume receiving bookings.
                  </div>
                </div>
              )}

            <div className="flex gap-1.5 rounded-lg border border-slate-800 bg-slate-900 p-1">
              <button
                onClick={() => setDriverTab('duty')}
                className={`flex-1 rounded-md py-1.5 text-xs font-semibold ${
                  driverTab === 'duty'
                    ? 'bg-amber-500 text-slate-950'
                    : 'text-slate-400 hover:text-white'
                }`}
              >
                Active Duty
              </button>
              <button
                onClick={() => {
                  setDriverTab('prebookings');
                  if (token) void loadProfile(token);
                }}
                className={`flex flex-1 items-center justify-center gap-1 rounded-md py-1.5 text-xs font-semibold ${
                  driverTab === 'prebookings'
                    ? 'bg-sky-500 text-slate-950'
                    : 'text-slate-400 hover:text-white'
                }`}
              >
                <Calendar className="h-3.5 w-3.5" /> Pre-Book ({myPrebookings.length + scheduledOpen.length})
              </button>
              <button
                onClick={() => {
                  setDriverTab('history');
                  if (token) void loadProfile(token);
                }}
                className={`flex flex-1 items-center justify-center gap-1 rounded-md py-1.5 text-xs font-semibold ${
                  driverTab === 'history'
                    ? 'bg-amber-500 text-slate-950'
                    : 'text-slate-400 hover:text-white'
                }`}
              >
                <Clock className="h-3.5 w-3.5" /> History ({history.length})
              </button>
            </div>

            {driverTab === 'prebookings' ? (
              <div className="space-y-4">
                {/* 1. Assigned to THIS Driver (e.g. assigned by Admin the previous day!) */}
                <div className="space-y-2">
                  <div className="text-xs font-bold uppercase text-emerald-400">
                    My Assigned Upcoming Pre-Bookings ({myPrebookings.length})
                  </div>
                  {myPrebookings.length === 0 ? (
                    <div className="rounded-xl border border-slate-800 bg-slate-900 p-4 text-center text-xs text-slate-400">
                      No upcoming pre-bookings assigned to you yet.
                    </div>
                  ) : (
                    myPrebookings.map((b) => (
                      <div
                        key={b.id}
                        className="space-y-2 rounded-xl border border-emerald-500/60 bg-slate-900 p-4 text-xs"
                      >
                        <div className="flex items-center justify-between">
                          <span className="font-bold text-white">{b.categoryName}</span>
                          <span className="rounded bg-emerald-500/20 px-2 py-0.5 text-[11px] font-bold text-emerald-300">
                            {b.scheduledAt ? new Date(b.scheduledAt).toLocaleString() : 'Scheduled'}
                          </span>
                        </div>
                        <div className="text-slate-300">
                          Customer: {b.customerName} ({b.customerPhone})
                        </div>
                        <div className="text-slate-300">Pickup/Site: {b.pickupAddress}</div>
                        {b.dropAddress && <div className="text-slate-400">Drop: {b.dropAddress}</div>}
                        <div className="flex items-center justify-between pt-1">
                          <span className="text-base font-extrabold text-emerald-400">
                            Est. ₹{b.estimatedFare}
                          </span>
                          <button
                            onClick={() => {
                              setActiveBooking(b);
                              socketRef.current?.emit('booking:join', b.id);
                              setDriverTab('duty');
                            }}
                            className="rounded-lg bg-emerald-500 px-3 py-1.5 text-xs font-bold text-slate-950 hover:bg-emerald-400"
                          >
                            Open / Start Job
                          </button>
                        </div>
                      </div>
                    ))
                  )}
                </div>

                {/* 2. Open Unassigned Pre-Bookings (Within 5 Hours) */}
                <div className="space-y-2">
                  <div className="text-xs font-bold uppercase text-sky-400">
                    Open Pre-Bookings Within 5 Hours ({scheduledOpen.length})
                  </div>
                  {scheduledOpen.length === 0 ? (
                    <div className="rounded-xl border border-slate-800 bg-slate-900 p-4 text-center text-xs text-slate-400">
                      No open pre-bookings within the next 5 hours.
                    </div>
                  ) : (
                    scheduledOpen.map((b) => (
                      <div
                        key={b.id}
                        className="space-y-2 rounded-xl border border-sky-500/50 bg-slate-900 p-4 text-xs"
                      >
                        <div className="flex items-center justify-between">
                          <span className="font-bold text-white">{b.categoryName}</span>
                          <span className="rounded bg-sky-500/20 px-2 py-0.5 text-[11px] font-bold text-sky-300">
                            {b.scheduledAt ? new Date(b.scheduledAt).toLocaleString() : 'Scheduled'}
                          </span>
                        </div>
                        <div className="text-slate-300">Pickup/Site: {b.pickupAddress}</div>
                        {b.dropAddress && <div className="text-slate-400">Drop: {b.dropAddress}</div>}
                        <div className="flex items-center justify-between pt-1">
                          <span className="text-base font-extrabold text-emerald-400">
                            Est. ₹{b.estimatedFare}
                          </span>
                          <button
                            onClick={() => {
                              void acceptBooking(b.id);
                              setDriverTab('duty');
                            }}
                            className="rounded-lg bg-sky-500 px-3 py-1.5 text-xs font-bold text-slate-950 hover:bg-sky-400"
                          >
                            Claim Pre-Booking
                          </button>
                        </div>
                      </div>
                    ))
                  )}
                </div>
              </div>
            ) : driverTab === 'history' ? (
              <div className="space-y-3">
                {history.length === 0 ? (
                  <div className="rounded-2xl border border-slate-800 bg-slate-900 p-6 text-center text-xs text-slate-400">
                    No completed rides or jobs yet.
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
                        </div>
                        <span className="rounded bg-slate-800 px-2 py-0.5 text-[11px] font-semibold text-slate-200">
                          {b.status}
                        </span>
                      </div>
                      <div className="mt-2 space-y-1 text-slate-300">
                        <div>
                          <span className="text-slate-500">Customer:</span> {b.customerName} (
                          {b.customerPhone})
                        </div>
                        <div className="truncate">
                          <span className="text-slate-500">From:</span> {b.pickupAddress}
                        </div>
                        {b.dropAddress && (
                          <div className="truncate">
                            <span className="text-slate-500">To:</span> {b.dropAddress}
                          </div>
                        )}
                      </div>
                      <div className="mt-2.5 flex items-center justify-between border-t border-slate-800 pt-2">
                        <span className="text-[11px] text-slate-500">
                          {new Date(b.createdAt).toLocaleString()}
                        </span>
                        <div className="text-right">
                          <div className="text-sm font-extrabold text-emerald-400">
                            Earned: ₹{b.driverEarning ?? b.finalFare ?? b.estimatedFare}
                          </div>
                          {b.finalFare && (
                            <div className="text-[10px] text-slate-400">
                              Total Fare: ₹{b.finalFare}
                            </div>
                          )}
                        </div>
                      </div>
                    </div>
                  ))
                )}
              </div>
            ) : (
              <>

            {!activeBooking && (
              <button
                onClick={() => void refreshOpenRequests()}
                className="w-full rounded-lg border border-slate-700 py-2 text-xs text-slate-300 hover:bg-slate-800"
              >
                Check Open Booking Requests
              </button>
            )}

            {incomingRequest && !activeBooking && (
              <div className="space-y-2 rounded-2xl border-2 border-amber-500 bg-slate-900 p-5">
                <div className="text-xs font-extrabold uppercase text-amber-400">
                  Incoming Booking Request
                </div>
                <div className="text-base font-bold text-white">
                  {incomingRequest.categoryName} ({incomingRequest.bookingMode})
                </div>
                <div className="text-xs text-slate-300">
                  Pickup/Site: {incomingRequest.pickupAddress}
                </div>
                {incomingRequest.dropAddress && (
                  <div className="text-xs text-slate-300">Drop: {incomingRequest.dropAddress}</div>
                )}
                <div className="text-lg font-extrabold text-emerald-400">
                  Est. Fare: ₹{incomingRequest.estimatedFare}
                </div>
                <div className="flex gap-2">
                  <button
                    onClick={() => void acceptBooking(incomingRequest.id)}
                    className="flex-1 rounded-lg bg-amber-500 py-2.5 text-sm font-bold text-slate-950"
                  >
                    Accept Job
                  </button>
                  <button
                    onClick={() => setIncomingRequest(null)}
                    className="flex-1 rounded-lg bg-slate-800 py-2.5 text-xs text-slate-300"
                  >
                    Skip
                  </button>
                </div>
              </div>
            )}

            {activeBooking && (
              <div className="space-y-3 rounded-2xl border border-emerald-500/60 bg-slate-900 p-5">
                <div className="flex items-center justify-between">
                  <div className="font-bold text-white">{activeBooking.categoryName}</div>
                  <span className="rounded-full bg-emerald-500/20 px-2.5 py-0.5 text-xs font-bold text-emerald-300">
                    {activeBooking.status}
                  </span>
                </div>
                <div className="text-xs text-slate-300">
                  Customer: {activeBooking.customerName} ({activeBooking.customerPhone})
                </div>
                <div className="text-xs text-slate-300">
                  Location: {activeBooking.pickupAddress}
                </div>

                {/* 100% Free Google Maps Turn-by-Turn Navigation Deep Link */}
                <a
                  href={`https://www.google.com/maps/dir/?api=1&destination=${
                    activeBooking.status === 'IN_PROGRESS' && activeBooking.dropLat
                      ? `${activeBooking.dropLat},${activeBooking.dropLng}`
                      : `${activeBooking.pickupLat},${activeBooking.pickupLng}`
                  }`}
                  target="_blank"
                  rel="noreferrer"
                  className="flex w-full items-center justify-center gap-1.5 rounded-lg bg-sky-500/20 py-2 text-xs font-bold text-sky-300 hover:bg-sky-500/30"
                >
                  <Navigation className="h-3.5 w-3.5" />
                  Navigate in Google Maps (Free)
                </a>

                {activeBooking.status === 'DRIVER_ASSIGNED' && (
                  <button
                    onClick={() => void driverAction('arrive')}
                    className="w-full rounded-lg bg-amber-500 py-2.5 text-sm font-bold text-slate-950"
                  >
                    I Have Arrived
                  </button>
                )}

                {activeBooking.status === 'DRIVER_ARRIVED' && (
                  <div className="space-y-2">
                    <input
                      maxLength={4}
                      value={startOtpInput}
                      onChange={(e) => setStartOtpInput(e.target.value)}
                      placeholder="Enter Customer 4-Digit Start OTP"
                      className="w-full rounded-lg border border-slate-700 bg-slate-800 px-3 py-2 text-center font-mono text-lg tracking-widest text-white"
                    />
                    <button
                      onClick={() => {
                        void driverAction('start', { otp: startOtpInput });
                        setStartOtpInput('');
                      }}
                      className="w-full rounded-lg bg-amber-500 py-2.5 text-sm font-bold text-slate-950"
                    >
                      Verify OTP & Start Ride
                    </button>
                  </div>
                )}

                {(activeBooking.status === 'IN_PROGRESS' || activeBooking.status === 'PAUSED') && (
                  <div className="space-y-2">
                    {activeBooking.bookingMode === 'HOURLY_SITE' && (
                      <button
                        onClick={() =>
                          void driverAction(activeBooking.status === 'PAUSED' ? 'resume' : 'pause')
                        }
                        className="w-full rounded-lg bg-slate-800 py-2.5 text-xs font-bold text-amber-400"
                      >
                        {activeBooking.status === 'PAUSED' ? 'Resume JCB Work' : 'Pause JCB Work'}
                      </button>
                    )}
                    <button
                      onClick={() => void driverAction('complete')}
                      className="w-full rounded-lg bg-emerald-500 py-2.5 text-sm font-bold text-slate-950"
                    >
                      Complete Ride & Generate Bill
                    </button>
                  </div>
                )}

                {activeBooking.status === 'COMPLETED' && (
                  <div className="space-y-2">
                    <div className="text-lg font-extrabold text-emerald-400">
                      Collect Final Fare: ₹{activeBooking.finalFare}
                    </div>
                    <button
                      onClick={() => void driverAction('confirm-payment')}
                      className="w-full rounded-lg bg-emerald-500 py-2.5 text-sm font-bold text-slate-950"
                    >
                      Confirm Cash / UPI Received
                    </button>
                  </div>
                )}
              </div>
            )}

            {!vehicle && (
              <form
                onSubmit={submitKyc}
                className="space-y-3 rounded-2xl border border-amber-500/40 bg-slate-900 p-5"
              >
                <div className="flex items-center gap-2 text-sm font-bold text-amber-400">
                  <MapPin className="h-4 w-4" /> Step 2: Register Your Vehicle
                </div>
                <select
                  value={selectedCatId}
                  onChange={(e) => setSelectedCatId(e.target.value)}
                  className="w-full rounded-lg border border-slate-700 bg-slate-800 px-3 py-2 text-sm text-white"
                >
                  <optgroup label="Passenger Vehicles">
                    {categories
                      .filter((c) => (c.vehicleGroup || 'PASSENGER') === 'PASSENGER')
                      .map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.name} {c.capacityLabel ? `(${c.capacityLabel})` : ''}
                        </option>
                      ))}
                  </optgroup>
                  <optgroup label="Non-Passenger (Goods & Heavy)">
                    {categories
                      .filter((c) => c.vehicleGroup === 'NON_PASSENGER')
                      .map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.name} {c.capacityLabel ? `(${c.capacityLabel})` : ''}
                        </option>
                      ))}
                  </optgroup>
                </select>
                <input
                  value={licenseNo}
                  onChange={(e) => setLicenseNo(e.target.value)}
                  placeholder="License No"
                  className="w-full rounded-lg border border-slate-700 bg-slate-800 px-3 py-2 text-sm text-white"
                />
                <input
                  value={regNumber}
                  onChange={(e) => setRegNumber(e.target.value)}
                  placeholder="Vehicle Reg No (e.g. TN-01-XX-1234)"
                  className="w-full rounded-lg border border-slate-700 bg-slate-800 px-3 py-2 text-sm text-white"
                />
                <input
                  value={model}
                  onChange={(e) => setModel(e.target.value)}
                  placeholder="Vehicle Model"
                  className="w-full rounded-lg border border-slate-700 bg-slate-800 px-3 py-2 text-sm text-white"
                />
                <button
                  type="submit"
                  className="w-full rounded-lg bg-amber-500 py-2.5 text-sm font-bold text-slate-950 hover:bg-amber-400"
                >
                  Save Vehicle
                </button>
              </form>
            )}
              </>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
