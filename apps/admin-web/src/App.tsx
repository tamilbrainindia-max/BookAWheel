import { FormEvent, useEffect, useState } from 'react';
import { io } from 'socket.io-client';
import {
  Activity,
  Bell,
  Calendar,
  Car,
  CheckCircle2,
  IndianRupee,
  LogOut,
  MapPin,
  ShieldCheck,
  Sliders,
  Users,
  XCircle,
} from 'lucide-react';
import { apiFetch, getToken, setToken, SOCKET_URL } from './lib/api';
import { FleetMap, FleetVehicle } from './components/FleetMap';
import { DriverWebApp } from './components/DriverWebApp';
import { CustomerWebApp } from './components/CustomerWebApp';
import { VehicleIcon } from './components/VehicleIcon';

type Tab = 'overview' | 'drivers' | 'prebookings' | 'collections' | 'bookings' | 'pricing';

export function App() {
  const [viewMode, setViewMode] = useState<'admin' | 'driver' | 'customer'>(() => {
    if (window.location.hash === '#driver') return 'driver';
    if (window.location.hash === '#customer') return 'customer';
    return 'admin';
  });
  const [token, setAuthToken] = useState<string | null>(getToken());
  const [phone, setPhone] = useState('');
  const [pin, setPin] = useState('');
  const [loginErr, setLoginErr] = useState('');
  const [tab, setTab] = useState<Tab>('overview');
  const [adminAlerts, setAdminAlerts] = useState<
    Array<{ id: string; title: string; body: string; time: string; read: boolean }>
  >([]);
  const [alertsOpen, setAlertsOpen] = useState(false);
  const [liveToast, setLiveToast] = useState<{ title: string; body: string } | null>(null);
  const [awsBudget, setAwsBudget] = useState<{
    limitUsd: number;
    actualUsd: number;
    forecastedUsd?: number;
    percentUsed: number;
    isWarning: boolean;
    isExceeded: boolean;
  } | null>(null);
  const [browserNotifState, setBrowserNotifState] = useState<string>(() =>
    typeof Notification !== 'undefined' ? Notification.permission : 'unsupported'
  );

  const [stats, setStats] = useState<any>(null);
  const [fleet, setFleet] = useState<FleetVehicle[]>([]);
  const [drivers, setDrivers] = useState<any[]>([]);
  const [prebookings, setPrebookings] = useState<any[]>([]);
  const [assignMap, setAssignMap] = useState<Record<string, string>>({});
  const [collections, setCollections] = useState<any>(null);
  const [bookings, setBookings] = useState<any[]>([]);
  const [categories, setCategories] = useState<any[]>([]);
  const [catFilter, setCatFilter] = useState<'ALL' | 'PASSENGER' | 'NON_PASSENGER'>('ALL');
  const [newCat, setNewCat] = useState({
    name: '',
    vehicleGroup: 'PASSENGER' as 'PASSENGER' | 'NON_PASSENGER',
    capacityLabel: '',
    bookingMode: 'POINT_TO_POINT' as 'POINT_TO_POINT' | 'PACKAGE' | 'HOURLY_SITE',
    baseFare: '100',
    perKmRate: '20',
    perHourRate: '0',
    mobilizationFee: '0',
    commissionPct: '10',
  });
  const [approvalChoice, setApprovalChoice] = useState<
    Record<string, { billingModel: 'COMMISSION' | 'SUBSCRIPTION'; creditLimit: string; days: string }>
  >({});
  const [statusMsg, setStatusText] = useState('');
  const [errorMsg, setErrorMsg] = useState('');

  function setStatusMsg(text: string) {
    setErrorMsg('');
    setStatusText(text);
  }

  function showError(err: unknown) {
    setStatusText('');
    setErrorMsg((err as Error)?.message || 'Something went wrong. Please try again.');
  }

  /** Runs an admin action and shows the reason on screen if it fails. */
  function runAction(action: () => Promise<void>) {
    setErrorMsg('');
    action().catch(showError);
  }
  const [driverModalOpen, setDriverModalOpen] = useState(false);
  const [driverModalLoading, setDriverModalLoading] = useState(false);
  const [driverModalSaving, setDriverModalSaving] = useState(false);
  const [selectedDriverDetail, setSelectedDriverDetail] = useState<any>(null);
  const [selectedDriverHistory, setSelectedDriverHistory] = useState<any[]>([]);
  const [driverEditForm, setDriverEditForm] = useState({
    name: '',
    phone: '',
    licenseNo: '',
    isActive: true,
    isActingDriver: false,
    transmissionSkills: 'Both',
    kycStatus: 'PENDING' as 'PENDING' | 'APPROVED' | 'REJECTED',
    billingModel: 'COMMISSION' as 'COMMISSION' | 'SUBSCRIPTION',
    creditLimit: '500',
    regNumber: '',
    vehicleModel: '',
    categoryId: '',
  });

  async function loadAll() {
    try {
      const [s, f, d, pb, col, b, c, bud] = await Promise.all([
        apiFetch<any>('/api/v1/admin/stats'),
        apiFetch<{ fleet: FleetVehicle[] }>('/api/v1/admin/fleet'),
        apiFetch<{ drivers: any[] }>('/api/v1/admin/drivers'),
        apiFetch<{ prebookings: any[] }>('/api/v1/admin/prebookings'),
        apiFetch<any>('/api/v1/admin/collections'),
        apiFetch<{ bookings: any[] }>('/api/v1/admin/bookings'),
        apiFetch<{ categories: any[] }>('/api/v1/admin/categories'),
        apiFetch<any>('/api/v1/admin/aws-budget').catch(() => null),
      ]);
      setStats(s);
      setFleet(f.fleet);
      setDrivers(d.drivers);
      setPrebookings(pb.prebookings);
      setCollections(col);
      setBookings(b.bookings);
      setCategories(c.categories);
      if (bud) {
        setAwsBudget(bud);
        if (bud.isExceeded) {
          pushAdminAlert(
            '🚨 AWS Monthly Budget Exceeded!',
            `Current AWS spend is $${bud.actualUsd.toFixed(2)} (limit $${bud.limitUsd.toFixed(2)}). Check AWS Billing immediately.`
          );
        } else if (bud.isWarning) {
          pushAdminAlert(
            '⚠️ AWS Monthly Budget at 80%+',
            `Current AWS spend is $${bud.actualUsd.toFixed(2)} of $${bud.limitUsd.toFixed(2)} (${bud.percentUsed}%).`
          );
        }
      }
    } catch (err) {
      showError(err);
    }
  }

  function pushAdminAlert(title: string, body: string) {
    const entry = {
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      title,
      body,
      time: new Date().toLocaleTimeString(),
      read: false,
    };
    setAdminAlerts((prev) => [entry, ...prev].slice(0, 20));
    setLiveToast({ title, body });
    setTimeout(() => {
      setLiveToast((curr) => (curr?.body === body ? null : curr));
    }, 8000);

    if (typeof Notification !== 'undefined' && Notification.permission === 'granted') {
      try {
        new Notification(title, { body, icon: '/logo.png' });
      } catch {
        // Ignore browser notification errors
      }
    }
  }

  async function enableBrowserNotifications() {
    if (typeof Notification === 'undefined') return;
    const res = await Notification.requestPermission();
    setBrowserNotifState(res);
  }

  useEffect(() => {
    if (!token) return;
    void loadAll();

    const socket = io(SOCKET_URL, { auth: { token } });
    socket.on('connect', () => {
      socket.emit('admin:join_fleet');
    });
    socket.on('admin:new_driver', (payload: { name: string; phone: string }) => {
      pushAdminAlert(
        '🆕 New Driver Registered',
        `${payload.name} (${payload.phone}) just signed up. Review in Drivers & KYC.`
      );
      void loadAll();
    });
    socket.on(
      'admin:new_driver_kyc',
      (payload: { name: string; phone: string; regNumber: string; model: string }) => {
        pushAdminAlert(
          '📋 Driver KYC Submitted',
          `${payload.name} (${payload.phone}) submitted ${payload.model} • ${payload.regNumber} for approval.`
        );
        void loadAll();
      }
    );
    socket.on('admin:fleet_location', (loc: any) => {
      setFleet((prev) => {
        const idx = prev.findIndex((v) => v.driverId === loc.driverId);
        if (idx === -1) {
          void loadAll();
          return prev;
        }
        const copy = [...prev];
        copy[idx] = { ...copy[idx], lat: loc.lat, lng: loc.lng, isOnline: true };
        return copy;
      });
    });

    return () => {
      socket.disconnect();
    };
  }, [token]);

  async function handleLogin(e: FormEvent) {
    e.preventDefault();
    setLoginErr('');
    try {
      const res = await apiFetch<{ token: string; user: { role: string } }>('/api/v1/auth/login', {
        method: 'POST',
        body: JSON.stringify({ phone, pin }),
      });
      if (res.user.role !== 'ADMIN') {
        setLoginErr('Admin account required');
        return;
      }
      setToken(res.token);
      setAuthToken(res.token);
    } catch (err) {
      setLoginErr((err as Error).message);
    }
  }

  function getChoice(d: any) {
    return (
      approvalChoice[d.id] || {
        billingModel: (d.billingModel as 'COMMISSION' | 'SUBSCRIPTION') || 'COMMISSION',
        creditLimit: String(d.creditLimit ?? 500),
        days: '7',
      }
    );
  }

  async function openDriverDetail(driverId: string) {
    setDriverModalOpen(true);
    setDriverModalLoading(true);
    setSelectedDriverDetail(null);
    setSelectedDriverHistory([]);
    try {
      const res = await apiFetch<{ driver: any; history: any[] }>(`/api/v1/admin/drivers/${driverId}`);
      setSelectedDriverDetail(res.driver);
      setSelectedDriverHistory(res.history || []);
      setDriverEditForm({
        name: res.driver.name || '',
        phone: res.driver.phone || '',
        licenseNo: res.driver.licenseNo || '',
        isActive: Boolean(res.driver.isActive),
        isActingDriver: Boolean(res.driver.isActingDriver),
        transmissionSkills: res.driver.transmissionSkills || 'Both',
        kycStatus: res.driver.kycStatus || 'PENDING',
        billingModel: res.driver.billingModel || 'COMMISSION',
        creditLimit: String(res.driver.creditLimit ?? 500),
        regNumber: res.driver.regNumber || '',
        vehicleModel: res.driver.vehicleModel || '',
        categoryId: res.driver.categoryId || '',
      });
    } catch (err) {
      showError(err);
      setDriverModalOpen(false);
    } finally {
      setDriverModalLoading(false);
    }
  }

  async function saveDriverEdits(e: FormEvent) {
    e.preventDefault();
    if (!selectedDriverDetail) return;
    setDriverModalSaving(true);
    try {
      await apiFetch(`/api/v1/admin/drivers/${selectedDriverDetail.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          name: driverEditForm.name.trim(),
          phone: driverEditForm.phone.trim(),
          licenseNo: driverEditForm.licenseNo.trim(),
          isActive: driverEditForm.isActive,
          isActingDriver: driverEditForm.isActingDriver,
          transmissionSkills: driverEditForm.transmissionSkills,
          kycStatus: driverEditForm.kycStatus,
          billingModel: driverEditForm.billingModel,
          creditLimit: Number(driverEditForm.creditLimit) || 0,
          ...(driverEditForm.regNumber.trim() ? { regNumber: driverEditForm.regNumber.trim() } : {}),
          ...(driverEditForm.vehicleModel.trim() ? { vehicleModel: driverEditForm.vehicleModel.trim() } : {}),
          ...(driverEditForm.categoryId ? { categoryId: driverEditForm.categoryId } : {}),
        }),
      });
      setStatusMsg(`Updated driver ${driverEditForm.name}`);
      await Promise.all([loadAll(), openDriverDetail(selectedDriverDetail.id)]);
    } catch (err) {
      showError(err);
    } finally {
      setDriverModalSaving(false);
    }
  }

  async function updateKyc(driver: any, status: 'APPROVED' | 'REJECTED') {
    const choice = getChoice(driver);
    await apiFetch(`/api/v1/admin/drivers/${driver.id}/kyc`, {
      method: 'PATCH',
      body: JSON.stringify({
        status,
        reason: status === 'REJECTED' ? 'Invalid documents' : undefined,
        ...(status === 'APPROVED'
          ? {
              billingModel: choice.billingModel,
              creditLimit: Number(choice.creditLimit) || 500,
              subscriptionDays: Number(choice.days) || 7,
            }
          : {}),
      }),
    });
    setStatusMsg(
      status === 'APPROVED'
        ? `Approved ${driver.name} on ${choice.billingModel} plan`
        : `Rejected ${driver.name}`
    );
    void loadAll();
  }

  async function collectCommission(driver: any) {
    const amtStr = window.prompt(
      `Enter commission amount collected from ${driver.name} (Due: ₹${driver.commissionDue}):`,
      String(driver.commissionDue || 0)
    );
    if (!amtStr || Number(amtStr) <= 0) return;
    const ref = window.prompt('Enter UPI UTR / Cash receipt note:', 'UPI-CASH') || 'CASH';
    await apiFetch(`/api/v1/admin/drivers/${driver.id}/collect-commission`, {
      method: 'POST',
      body: JSON.stringify({ amount: Number(amtStr), paymentRef: ref }),
    });
    setStatusMsg(`Collected ₹${amtStr} commission from ${driver.name}`);
    void loadAll();
  }

  async function assignDriverToPrebooking(prebookingId: string) {
    const driverId = assignMap[prebookingId];
    if (!driverId) return;
    await apiFetch(`/api/v1/admin/prebookings/${prebookingId}/assign`, {
      method: 'POST',
      body: JSON.stringify({ driverId }),
    });
    setStatusMsg('Driver assigned to pre-booking!');
    void loadAll();
  }

  async function adminResetOtp(bookingId: string) {
    const res = await apiFetch<{ startOtp: string }>(`/api/v1/admin/bookings/${bookingId}/reset-otp`, {
      method: 'POST',
    });
    setStatusMsg(`OTP reset cleanly — New Start OTP: ${res.startOtp}`);
    void loadAll();
  }

  async function adminForceCancel(bookingId: string) {
    const reason = window.prompt('Enter reason for Admin force-cancel:', 'Admin support rescue');
    if (reason === null) return;
    await apiFetch(`/api/v1/admin/bookings/${bookingId}/force-cancel`, {
      method: 'POST',
      body: JSON.stringify({ reason: reason.trim() || 'Admin support rescue' }),
    });
    setStatusMsg('Booking force-cancelled & customer/driver notified.');
    void loadAll();
  }

  async function adminForceComplete(b: any) {
    const fareStr = window.prompt(
      `Force-close booking to PAID. Confirm final fare (₹, digits only):`,
      String(b.finalFare ?? b.estimatedFare ?? 0)
    );
    if (fareStr === null) return;
    const trimmed = fareStr.trim();
    if (!/^\d+(\.\d{1,2})?$/.test(trimmed)) {
      window.alert('Invalid fare amount. Enter a valid number (e.g. 200 or 1200) without commas or ₹ symbols.');
      return;
    }
    await apiFetch(`/api/v1/admin/bookings/${b.id}/force-complete`, {
      method: 'POST',
      body: JSON.stringify({ finalFare: Number(trimmed) }),
    });
    setStatusMsg('Booking force-closed to PAID.');
    void loadAll();
  }

  async function adminResetUserPin(defaultPhone = '') {
    const phoneInput = window.prompt('Enter Customer or Driver 10-digit mobile number:', defaultPhone);
    if (!phoneInput || phoneInput.trim().length < 10) return;
    const newPin = window.prompt(`Enter new 4-digit PIN for ${phoneInput.trim()}:`);
    if (!newPin || newPin.trim().length < 4) return;
    const res = await apiFetch<{ user: { name: string; role: string } }>(
      '/api/v1/admin/users/reset-pin-by-phone',
      {
        method: 'POST',
        body: JSON.stringify({ phone: phoneInput.trim(), newPin: newPin.trim() }),
      }
    );
    setStatusMsg(`Reset PIN for ${res.user.name} (${res.user.role}) successfully!`);
  }

  async function renewSubscription(driver: any, days: number, defaultFee: number) {
    const feeStr = window.prompt(
      `Activate ${days}-day Zero-Commission Pass for ${driver.name}. Amount collected (₹):`,
      String(defaultFee)
    );
    if (feeStr === null) return;
    const ref = window.prompt('Enter UPI UTR / Cash receipt note:', 'UPI') || 'UPI';
    await apiFetch(`/api/v1/admin/drivers/${driver.id}/activate-subscription`, {
      method: 'POST',
      body: JSON.stringify({ days, amount: Number(feeStr) || 0, paymentRef: ref }),
    });
    setStatusMsg(`Activated ${days}-day pass for ${driver.name}`);
    void loadAll();
  }

  async function updatePricing(cat: any) {
    await apiFetch(`/api/v1/admin/categories/${cat.id}`, {
      method: 'PATCH',
      body: JSON.stringify({
        baseFare: Number(cat.baseFare),
        perKmRate: Number(cat.perKmRate),
        perHourRate: Number(cat.perHourRate),
        mobilizationFee: Number(cat.mobilizationFee),
        commissionPct: Number(cat.commissionPct),
        isActive: Boolean(cat.isActive),
      }),
    });
    setStatusMsg(`Saved ${cat.name}`);
    void loadAll();
  }

  async function toggleCategoryActive(cat: any) {
    await apiFetch(`/api/v1/admin/categories/${cat.id}`, {
      method: 'PATCH',
      body: JSON.stringify({ isActive: !cat.isActive }),
    });
    setStatusMsg(`${cat.name} is now ${!cat.isActive ? 'ACTIVE' : 'HIDDEN'}`);
    void loadAll();
  }

  async function createNewCategory(e: FormEvent) {
    e.preventDefault();
    if (!newCat.name.trim()) return;
    await apiFetch('/api/v1/admin/categories', {
      method: 'POST',
      body: JSON.stringify({
        name: newCat.name.trim(),
        vehicleGroup: newCat.vehicleGroup,
        capacityLabel: newCat.capacityLabel.trim(),
        bookingMode: newCat.bookingMode,
        baseFare: Number(newCat.baseFare) || 0,
        perKmRate: Number(newCat.perKmRate) || 0,
        perHourRate: Number(newCat.perHourRate) || 0,
        mobilizationFee: Number(newCat.mobilizationFee) || 0,
        commissionPct: Number(newCat.commissionPct) || 10,
      }),
    });
    setNewCat({ ...newCat, name: '', capacityLabel: '' });
    setStatusMsg(`Added vehicle category "${newCat.name}"`);
    void loadAll();
  }

  if (viewMode === 'driver') {
    return (
      <DriverWebApp
        onBackToAdmin={() => {
          window.location.hash = '';
          setViewMode('admin');
        }}
      />
    );
  }

  if (viewMode === 'customer') {
    return (
      <CustomerWebApp
        onBackToAdmin={() => {
          window.location.hash = '';
          setViewMode('admin');
        }}
      />
    );
  }

  if (!token) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-slate-950 p-4">
        <form
          onSubmit={handleLogin}
          className="w-full max-w-sm rounded-2xl border border-slate-800 bg-slate-900 p-8 shadow-2xl"
        >
          <div className="mb-6 flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-amber-500 font-bold text-slate-950">
              BW
            </div>
            <div>
              <h1 className="text-lg font-bold text-white">BookAWheel Admin</h1>
              <p className="text-xs text-slate-400">Multi-Vehicle Operations Panel</p>
            </div>
          </div>

          <label className="mb-1 block text-xs text-slate-400">Admin Phone</label>
          <input
            value={phone}
            onChange={(e) => setPhone(e.target.value)}
            className="mb-4 w-full rounded-lg border border-slate-700 bg-slate-800 px-3 py-2 text-sm text-white outline-none focus:border-amber-500"
          />

          <label className="mb-1 block text-xs text-slate-400">PIN</label>
          <input
            type="password"
            value={pin}
            onChange={(e) => setPin(e.target.value)}
            className="mb-4 w-full rounded-lg border border-slate-700 bg-slate-800 px-3 py-2 text-sm text-white outline-none focus:border-amber-500"
          />

          {loginErr && <p className="mb-3 text-xs text-rose-400">{loginErr}</p>}

          <button
            type="submit"
            className="w-full rounded-lg bg-amber-500 py-2.5 text-sm font-semibold text-slate-950 hover:bg-amber-400"
          >
            Sign In
          </button>
        </form>
      </div>
    );
  }

  return (
    <div className="flex min-h-screen bg-slate-950 text-slate-100">
      {/* Floating Real-Time New Driver / KYC Toast Banner */}
      {errorMsg && (
        <div
          role="alert"
          className="fixed bottom-5 left-1/2 z-[60] flex w-[calc(100%-2.5rem)] max-w-md -translate-x-1/2 items-start gap-3 rounded-xl border border-rose-500 bg-slate-900 p-4 shadow-2xl"
        >
          <p className="flex-1 text-sm text-rose-200">{errorMsg}</p>
          <button
            onClick={() => setErrorMsg('')}
            className="text-xs font-semibold text-slate-300 hover:text-white"
          >
            Dismiss
          </button>
        </div>
      )}

      {liveToast && (
        <div className="fixed right-5 top-5 z-50 max-w-sm rounded-2xl border border-amber-500 bg-slate-900 p-4 shadow-2xl shadow-amber-500/20">
          <div className="flex items-start justify-between gap-3">
            <div>
              <div className="text-sm font-extrabold text-amber-400">{liveToast.title}</div>
              <p className="mt-1 text-xs text-slate-200">{liveToast.body}</p>
            </div>
            <button
              onClick={() => setLiveToast(null)}
              className="text-xs text-slate-400 hover:text-white"
            >
              ✕
            </button>
          </div>
          <button
            onClick={() => {
              setTab('drivers');
              setLiveToast(null);
            }}
            className="mt-3 w-full rounded-lg bg-amber-500 py-1.5 text-xs font-bold text-slate-950 hover:bg-amber-400"
          >
            Review in Drivers &amp; KYC →
          </button>
        </div>
      )}

      {/* Sidebar */}
      <aside className="flex w-60 flex-col border-r border-slate-800 bg-slate-900 p-4">
        <div className="mb-8 flex items-center gap-2.5 px-2">
          <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-amber-500 font-bold text-slate-950">
            BW
          </div>
          <div>
            <div className="font-bold text-white">BookAWheel</div>
            <div className="text-[11px] text-slate-400">Zero-Cost Fleet Ops</div>
          </div>
        </div>

        <div className="mb-4 flex items-center justify-between gap-2 px-1">
          <button
            onClick={() => {
              setAlertsOpen((v) => !v);
              setAdminAlerts((prev) => prev.map((a) => ({ ...a, read: true })));
            }}
            className="relative flex flex-1 items-center justify-center gap-2 rounded-lg border border-slate-700 bg-slate-800/80 px-2.5 py-2 text-xs font-semibold text-slate-200 hover:border-amber-500/60"
          >
            <Bell className="h-4 w-4 text-amber-400" />
            <span>Alerts</span>
            {adminAlerts.filter((a) => !a.read).length > 0 && (
              <span className="rounded-full bg-rose-500 px-1.5 py-0.5 text-[10px] font-bold text-white">
                {adminAlerts.filter((a) => !a.read).length}
              </span>
            )}
          </button>
          {browserNotifState === 'default' && (
            <button
              onClick={enableBrowserNotifications}
              title="Enable desktop browser pop-up notifications"
              className="rounded-lg bg-amber-500/20 px-2.5 py-2 text-[11px] font-bold text-amber-300 hover:bg-amber-500/30"
            >
              Enable
            </button>
          )}
        </div>

        {alertsOpen && (
          <div className="mb-4 max-h-56 overflow-y-auto rounded-xl border border-slate-700 bg-slate-950 p-2.5 text-xs">
            <div className="mb-2 flex items-center justify-between font-bold text-slate-300">
              <span>Live Driver Alerts</span>
              <button onClick={() => setAdminAlerts([])} className="text-[10px] text-slate-400 hover:text-white">
                Clear
              </button>
            </div>
            {adminAlerts.length === 0 ? (
              <p className="text-slate-500">No new driver alerts yet.</p>
            ) : (
              adminAlerts.map((a) => (
                <button
                  key={a.id}
                  onClick={() => {
                    setTab('drivers');
                    setAlertsOpen(false);
                  }}
                  className="mb-2 block w-full rounded-lg border border-slate-800 bg-slate-900 p-2 text-left hover:border-amber-500/50"
                >
                  <div className="font-bold text-amber-300">{a.title}</div>
                  <div className="mt-0.5 text-slate-300">{a.body}</div>
                  <div className="mt-1 text-[10px] text-slate-500">{a.time} • Click to review →</div>
                </button>
              ))
            )}
          </div>
        )}

        <nav className="flex-1 space-y-1">
          {[
            { id: 'overview', label: 'Live Fleet Map', icon: MapPin },
            { id: 'prebookings', label: 'Pre-Bookings', icon: Calendar },
            { id: 'drivers', label: 'Drivers & KYC', icon: ShieldCheck },
            { id: 'collections', label: 'Collections', icon: IndianRupee },
            { id: 'bookings', label: 'All Bookings', icon: Activity },
            { id: 'pricing', label: 'Vehicle Pricing', icon: Sliders },
          ].map((item) => {
            const Icon = item.icon;
            return (
              <button
                key={item.id}
                onClick={() => setTab(item.id as Tab)}
                className={`flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-medium transition ${
                  tab === item.id
                    ? 'bg-amber-500/15 text-amber-400'
                    : 'text-slate-400 hover:bg-slate-800 hover:text-white'
                }`}
              >
                <Icon className="h-4 w-4" />
                <span className="flex-1 text-left">{item.label}</span>
                {item.id === 'drivers' &&
                  drivers.filter((d) => d.kycStatus === 'PENDING').length > 0 && (
                    <span className="rounded-full bg-amber-500 px-1.5 py-0.5 text-[10px] font-black text-slate-950">
                      {drivers.filter((d) => d.kycStatus === 'PENDING').length}
                    </span>
                  )}
              </button>
            );
          })}
        </nav>

        {/* Live AWS Monthly Spend Guardrail Widget */}
        {awsBudget && (
          <div
            className={`mb-3 rounded-xl border p-2.5 text-xs ${
              awsBudget.isExceeded
                ? 'border-rose-500 bg-rose-950/50 text-rose-200'
                : awsBudget.isWarning
                  ? 'border-amber-500 bg-amber-950/40 text-amber-200'
                  : 'border-slate-800 bg-slate-950 text-slate-300'
            }`}
          >
            <div className="flex items-center justify-between font-bold">
              <span>AWS Spend</span>
              <span className={awsBudget.isExceeded ? 'text-rose-400' : 'text-emerald-400'}>
                ${awsBudget.actualUsd.toFixed(2)} / ${awsBudget.limitUsd}
              </span>
            </div>
            <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-slate-800">
              <div
                className={`h-full ${
                  awsBudget.isExceeded
                    ? 'bg-rose-500'
                    : awsBudget.isWarning
                      ? 'bg-amber-500'
                      : 'bg-emerald-500'
                }`}
                style={{ width: `${Math.min(100, awsBudget.percentUsed)}%` }}
              />
            </div>
            <div className="mt-1 text-[10px] text-slate-400">
              {awsBudget.isExceeded
                ? 'LIMIT EXCEEDED — Check AWS Billing!'
                : `${awsBudget.percentUsed}% of $${awsBudget.limitUsd}/mo alert limit`}
            </div>
          </div>
        )}

        <button
          onClick={() => {
            window.location.hash = '#driver';
            setViewMode('driver');
          }}
          className="mb-2 flex items-center gap-2 rounded-lg bg-amber-500/15 px-3 py-2 text-xs font-semibold text-amber-400 hover:bg-amber-500/25"
        >
          <Car className="h-4 w-4" /> Driver Live GPS App
        </button>

        <button
          onClick={() => {
            window.location.hash = '#customer';
            setViewMode('customer');
          }}
          className="mb-2 flex items-center gap-2 rounded-lg bg-sky-500/15 px-3 py-2 text-xs font-semibold text-sky-400 hover:bg-sky-500/25"
        >
          <Users className="h-4 w-4" /> Customer Booking App
        </button>

        <button
          onClick={() => {
            setToken(null);
            setAuthToken(null);
          }}
          className="flex items-center gap-2 rounded-lg px-3 py-2 text-sm text-slate-400 hover:bg-slate-800 hover:text-rose-400"
        >
          <LogOut className="h-4 w-4" /> Logout
        </button>
      </aside>

      {/* Main Content */}
      <main className="flex-1 p-6">
        <div className="mb-6 flex items-center justify-between">
          <h2 className="text-xl font-bold capitalize text-white">{tab}</h2>
          <div className="flex items-center gap-3">
            {statusMsg && (
              <span className="rounded-lg bg-emerald-500/15 px-3 py-1 text-xs text-emerald-400">
                {statusMsg}
              </span>
            )}
            <button
              onClick={() => runAction(() => adminResetUserPin())}
              className="rounded-lg border border-amber-500/50 bg-amber-500/10 px-3 py-1.5 text-xs font-semibold text-amber-300 hover:bg-amber-500/20"
            >
              Reset User PIN
            </button>
            <button
              onClick={() => void loadAll()}
              className="rounded-lg border border-slate-700 px-3 py-1.5 text-xs text-slate-300 hover:bg-slate-800"
            >
              Refresh
            </button>
          </div>
        </div>

        {tab === 'overview' && (
          <div className="space-y-6">
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
              <div className="rounded-xl border border-slate-800 bg-slate-900 p-4">
                <div className="flex items-center justify-between text-xs text-slate-400">
                  Customers <Users className="h-4 w-4 text-sky-400" />
                </div>
                <div className="mt-2 text-2xl font-bold">{stats?.customers ?? 0}</div>
              </div>
              <div className="rounded-xl border border-slate-800 bg-slate-900 p-4">
                <div className="flex items-center justify-between text-xs text-slate-400">
                  Online Drivers <Car className="h-4 w-4 text-emerald-400" />
                </div>
                <div className="mt-2 text-2xl font-bold">
                  {stats?.drivers?.online ?? 0} / {stats?.drivers?.total ?? 0}
                </div>
              </div>
              <div className="rounded-xl border border-slate-800 bg-slate-900 p-4">
                <div className="flex items-center justify-between text-xs text-slate-400">
                  Active Bookings <Activity className="h-4 w-4 text-amber-400" />
                </div>
                <div className="mt-2 text-2xl font-bold">{stats?.bookings?.active ?? 0}</div>
              </div>
              <div className="rounded-xl border border-slate-800 bg-slate-900 p-4">
                <div className="flex items-center justify-between text-xs text-slate-400">
                  Gross Revenue <IndianRupee className="h-4 w-4 text-emerald-400" />
                </div>
                <div className="mt-2 text-2xl font-bold">
                  ₹{stats?.revenue?.gross_revenue ?? 0}
                </div>
              </div>
            </div>

            <div>
              <h3 className="mb-3 text-sm font-semibold text-slate-300">
                Real-Time Fleet Map (OpenStreetMap + Socket.IO)
              </h3>
              <FleetMap fleet={fleet} />
            </div>
          </div>
        )}

        {tab === 'prebookings' && (
          <div className="overflow-x-auto rounded-xl border border-slate-800 bg-slate-900">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-slate-800 text-xs uppercase text-slate-400">
                <tr>
                  <th className="p-3">Scheduled Date / Time</th>
                  <th className="p-3">Vehicle & Mode</th>
                  <th className="p-3">Customer & Route</th>
                  <th className="p-3">Start OTP / Fare</th>
                  <th className="p-3">Status & Driver Assignment</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800">
                {prebookings.map((pb) => (
                  <tr key={pb.id}>
                    <td className="p-3 text-xs font-bold text-sky-300">
                      <div>{pb.scheduledAt ? new Date(pb.scheduledAt).toLocaleString() : '—'}</div>
                      {pb.status === 'SCHEDULED' && pb.scheduledAt && (
                        <div className="mt-1">
                          {new Date(pb.scheduledAt).getTime() > Date.now() + 5 * 60 * 60 * 1000 ? (
                            <span className="rounded bg-amber-500/20 px-1.5 py-0.5 text-[10px] font-semibold text-amber-300">
                              Admin-Only (&gt;5h left)
                            </span>
                          ) : (
                            <span className="rounded bg-emerald-500/20 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-300">
                              Open to Drivers (≤5h)
                            </span>
                          )}
                        </div>
                      )}
                    </td>
                    <td className="p-3">
                      <div className="font-medium text-white">{pb.categoryName}</div>
                      <div className="text-[11px] text-amber-400">{pb.bookingMode}</div>
                    </td>
                    <td className="max-w-xs p-3 text-xs text-slate-300">
                      <div className="font-semibold text-white">
                        {pb.customerName} ({pb.customerPhone})
                      </div>
                      <div className="truncate">From: {pb.pickupAddress}</div>
                      {pb.dropAddress && <div className="truncate text-slate-400">To: {pb.dropAddress}</div>}
                    </td>
                    <td className="p-3 text-xs">
                      <div className="font-mono font-bold text-amber-400">OTP: {pb.startOtp}</div>
                      <div className="text-emerald-400">Est. ₹{pb.estimatedFare}</div>
                    </td>
                    <td className="p-3 text-xs">
                      <div className="mb-1.5">
                        <span className="rounded bg-slate-800 px-2 py-0.5 font-semibold">
                          {pb.status}
                        </span>{' '}
                        {pb.driverName && (
                          <span className="text-emerald-400">• {pb.driverName}</span>
                        )}
                      </div>
                      {pb.status === 'SCHEDULED' && (
                        <div className="flex gap-1.5">
                          <select
                            value={assignMap[pb.id] || ''}
                            onChange={(e) =>
                              setAssignMap((prev) => ({ ...prev, [pb.id]: e.target.value }))
                            }
                            className="rounded border border-slate-700 bg-slate-800 px-2 py-1 text-xs text-white"
                          >
                            <option value="">Select Driver...</option>
                            {drivers
                              .filter((d) => d.kycStatus === 'APPROVED')
                              .map((d) => (
                                <option key={d.id} value={d.id}>
                                  {d.name} ({d.phone})
                                </option>
                              ))}
                          </select>
                          <button
                            onClick={() => runAction(() => assignDriverToPrebooking(pb.id))}
                            className="rounded bg-sky-600 px-2.5 py-1 text-xs font-semibold text-white hover:bg-sky-500"
                          >
                            Assign
                          </button>
                        </div>
                      )}
                    </td>
                  </tr>
                ))}
                {prebookings.length === 0 && (
                  <tr>
                    <td colSpan={5} className="p-8 text-center text-sm text-slate-500">
                      No pre-bookings scheduled yet. Create one in Customer App → Pre-Book (Schedule)!
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        )}

        {tab === 'drivers' && (
          <div className="overflow-x-auto rounded-xl border border-slate-800 bg-slate-900">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-slate-800 text-xs uppercase text-slate-400">
                <tr>
                  <th className="p-3">Driver</th>
                  <th className="p-3">Vehicles</th>
                  <th className="p-3">KYC Status</th>
                  <th className="p-3">Select Billing Model (On Approve)</th>
                  <th className="p-3">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800">
                {drivers.map((d) => {
                  const ch = getChoice(d);
                  return (
                    <tr key={d.id}>
                      <td className="p-3">
                        <div className="flex items-center gap-1.5 font-medium text-white">
                          {d.name}
                          <span className="rounded bg-amber-500/15 px-1.5 py-0.5 text-[11px] font-bold text-amber-300">
                            ★ {Number(d.ratingAvg ?? 5).toFixed(1)}
                          </span>
                        </div>
                        <div className="text-xs text-slate-400">
                          {d.phone} • {d.licenseNo || 'No license'}
                        </div>
                      </td>
                      <td className="p-3 text-xs text-slate-300">
                        {d.vehicles.map((v: any) => (
                          <div key={v.id}>
                            {v.categoryName} — {v.regNumber}
                          </div>
                        ))}
                      </td>
                      <td className="p-3">
                        <span
                          className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${
                            d.kycStatus === 'APPROVED'
                              ? 'bg-emerald-500/15 text-emerald-400'
                              : d.kycStatus === 'REJECTED'
                                ? 'bg-rose-500/15 text-rose-400'
                                : 'bg-amber-500/15 text-amber-400'
                          }`}
                        >
                          {d.kycStatus}
                        </span>
                        <div className="mt-1 text-[11px] text-slate-400">
                          Active: <strong className="text-amber-300">{d.billingModel}</strong>
                        </div>
                      </td>
                      <td className="p-3">
                        <div className="flex flex-wrap items-center gap-2 text-xs">
                          <select
                            value={ch.billingModel}
                            onChange={(e) =>
                              setApprovalChoice((prev) => ({
                                ...prev,
                                [d.id]: {
                                  ...ch,
                                  billingModel: e.target.value as 'COMMISSION' | 'SUBSCRIPTION',
                                },
                              }))
                            }
                            className="rounded border border-slate-700 bg-slate-800 px-2 py-1 text-xs text-white"
                          >
                            <option value="COMMISSION">Commission (% per ride)</option>
                            <option value="SUBSCRIPTION">Subscription (0% comm)</option>
                          </select>
                          {ch.billingModel === 'COMMISSION' ? (
                            <input
                              type="number"
                              value={ch.creditLimit}
                              onChange={(e) =>
                                setApprovalChoice((prev) => ({
                                  ...prev,
                                  [d.id]: { ...ch, creditLimit: e.target.value },
                                }))
                              }
                              title="Credit Limit ₹"
                              placeholder="Limit ₹"
                              className="w-20 rounded border border-slate-700 bg-slate-800 px-2 py-1 text-xs text-white"
                            />
                          ) : (
                            <select
                              value={ch.days}
                              onChange={(e) =>
                                setApprovalChoice((prev) => ({
                                  ...prev,
                                  [d.id]: { ...ch, days: e.target.value },
                                }))
                              }
                              className="rounded border border-slate-700 bg-slate-800 px-2 py-1 text-xs text-white"
                            >
                              <option value="7">7 Days Pass</option>
                              <option value="30">30 Days Pass</option>
                            </select>
                          )}
                        </div>
                      </td>
                      <td className="flex flex-wrap gap-2 p-3">
                        <button
                          onClick={() => void openDriverDetail(d.id)}
                          className="flex items-center gap-1 rounded bg-sky-600 px-2.5 py-1 text-xs font-medium text-white hover:bg-sky-500"
                        >
                          View / Edit &amp; History
                        </button>
                        <button
                          onClick={() => runAction(() => updateKyc(d, 'APPROVED'))}
                          className="flex items-center gap-1 rounded bg-emerald-600 px-2.5 py-1 text-xs font-medium text-white hover:bg-emerald-500"
                        >
                          <CheckCircle2 className="h-3.5 w-3.5" /> Approve
                        </button>
                        <button
                          onClick={() => runAction(() => updateKyc(d, 'REJECTED'))}
                          className="flex items-center gap-1 rounded bg-rose-600/80 px-2.5 py-1 text-xs font-medium text-white hover:bg-rose-500"
                        >
                          <XCircle className="h-3.5 w-3.5" /> Reject
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}

        {tab === 'collections' && (
          <div className="space-y-6">
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
              <div className="rounded-xl border border-slate-800 bg-slate-900 p-4">
                <div className="text-xs text-slate-400">Pending Commission Due</div>
                <div className="mt-1 text-2xl font-bold text-amber-400">
                  ₹{collections?.totalPendingDue ?? 0}
                </div>
              </div>
              <div className="rounded-xl border border-slate-800 bg-slate-900 p-4">
                <div className="text-xs text-slate-400">Commission Collected</div>
                <div className="mt-1 text-2xl font-bold text-emerald-400">
                  ₹{collections?.commissionCollected ?? 0}
                </div>
              </div>
              <div className="rounded-xl border border-slate-800 bg-slate-900 p-4">
                <div className="text-xs text-slate-400">Subscription Passes Collected</div>
                <div className="mt-1 text-2xl font-bold text-sky-400">
                  ₹{collections?.subscriptionCollected ?? 0}
                </div>
              </div>
            </div>

            <div className="overflow-x-auto rounded-xl border border-slate-800 bg-slate-900">
              <table className="w-full text-left text-sm">
                <thead className="border-b border-slate-800 text-xs uppercase text-slate-400">
                  <tr>
                    <th className="p-3">Driver</th>
                    <th className="p-3">Billing Model</th>
                    <th className="p-3">Due / Pass Status</th>
                    <th className="p-3">Collect Payment (UPI / Cash)</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800">
                  {drivers.map((d) => {
                    const subExpired =
                      d.billingModel === 'SUBSCRIPTION' &&
                      (!d.subscriptionExpiresAt ||
                        new Date(d.subscriptionExpiresAt).getTime() < Date.now());
                    return (
                      <tr key={d.id}>
                        <td className="p-3">
                          <div className="font-medium text-white">{d.name}</div>
                          <div className="text-xs text-slate-400">{d.phone}</div>
                        </td>
                        <td className="p-3">
                          <span
                            className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${
                              d.billingModel === 'SUBSCRIPTION'
                                ? 'bg-sky-500/15 text-sky-400'
                                : 'bg-amber-500/15 text-amber-400'
                            }`}
                          >
                            {d.billingModel}
                          </span>
                        </td>
                        <td className="p-3 text-xs">
                          {d.billingModel === 'COMMISSION' ? (
                            <div>
                              <span
                                className={
                                  d.commissionDue >= d.creditLimit
                                    ? 'font-bold text-rose-400'
                                    : 'text-emerald-400'
                                }
                              >
                                Due: ₹{d.commissionDue}
                              </span>{' '}
                              <span className="text-slate-400">/ Limit ₹{d.creditLimit}</span>
                            </div>
                          ) : (
                            <div className={subExpired ? 'font-bold text-rose-400' : 'text-emerald-400'}>
                              {d.subscriptionExpiresAt
                                ? `${subExpired ? 'EXPIRED' : 'Valid till'} ${new Date(d.subscriptionExpiresAt).toLocaleDateString()}`
                                : 'No active pass'}
                            </div>
                          )}
                        </td>
                        <td className="flex flex-wrap gap-2 p-3">
                          {d.billingModel === 'COMMISSION' ? (
                            <button
                              onClick={() => runAction(() => collectCommission(d))}
                              className="rounded bg-emerald-600 px-3 py-1 text-xs font-semibold text-white hover:bg-emerald-500"
                            >
                              Collect Commission ₹
                            </button>
                          ) : (
                            <>
                              <button
                                onClick={() => runAction(() => renewSubscription(d, 7, 149))}
                                className="rounded bg-sky-600 px-2.5 py-1 text-xs font-semibold text-white hover:bg-sky-500"
                              >
                                +7d Pass (₹149)
                              </button>
                              <button
                                onClick={() => runAction(() => renewSubscription(d, 30, 499))}
                                className="rounded bg-emerald-600 px-2.5 py-1 text-xs font-semibold text-white hover:bg-emerald-500"
                              >
                                +30d Pass (₹499)
                              </button>
                            </>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {collections?.ledger?.length > 0 && (
              <div className="rounded-xl border border-slate-800 bg-slate-900 p-4">
                <h3 className="mb-3 text-xs font-bold uppercase text-slate-400">
                  Recent Collections Ledger
                </h3>
                <div className="space-y-2 text-xs">
                  {collections.ledger.map((row: any) => (
                    <div
                      key={row.id}
                      className="flex items-center justify-between border-b border-slate-800 pb-2"
                    >
                      <div>
                        <span className="font-semibold text-white">{row.driverName}</span> —{' '}
                        <span className="text-slate-400">{row.note}</span>
                      </div>
                      <span className="font-bold text-emerald-400">+₹{row.amount}</span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}

        {tab === 'bookings' && (
          <div className="overflow-x-auto rounded-xl border border-slate-800 bg-slate-900">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-slate-800 text-xs uppercase text-slate-400">
                <tr>
                  <th className="p-3">Category / Mode</th>
                  <th className="p-3">Customer & Driver</th>
                  <th className="p-3">Route / Site</th>
                  <th className="p-3">Start OTP</th>
                  <th className="p-3">Fare</th>
                  <th className="p-3">Status</th>
                  <th className="p-3">Admin Rescue</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800">
                {bookings.map((b) => (
                  <tr key={b.id}>
                    <td className="p-3">
                      <div className="font-medium text-white">{b.categoryName}</div>
                      <div className="text-[11px] text-amber-400">{b.bookingMode}</div>
                    </td>
                    <td className="p-3 text-xs">
                      <div>C: {b.customerName} ({b.customerPhone})</div>
                      <div className="text-slate-400">
                        D: {b.driverName ? `${b.driverName} (${b.driverPhone})` : 'Searching...'}
                      </div>
                    </td>
                    <td className="max-w-xs truncate p-3 text-xs text-slate-300">
                      <div>From: {b.pickupAddress}</div>
                      {b.dropAddress && <div className="text-slate-400">To: {b.dropAddress}</div>}
                    </td>
                    <td className="p-3 font-mono text-sm font-bold text-amber-400">{b.startOtp}</td>
                    <td className="p-3 text-xs font-semibold">
                      ₹{b.finalFare ?? b.estimatedFare}
                    </td>
                    <td className="p-3">
                      <span className="rounded bg-slate-800 px-2 py-1 text-xs">{b.status}</span>
                    </td>
                    <td className="p-3">
                      <div className="flex flex-wrap gap-1.5">
                        {['SCHEDULED', 'SEARCHING', 'DRIVER_ASSIGNED', 'DRIVER_ARRIVED'].includes(
                          b.status
                        ) && (
                          <button
                            onClick={() => runAction(() => adminResetOtp(b.id))}
                            className="rounded bg-amber-600/80 px-2 py-1 text-[11px] font-semibold text-white hover:bg-amber-500"
                          >
                            Reset OTP
                          </button>
                        )}
                        {['IN_PROGRESS', 'PAUSED', 'COMPLETED'].includes(b.status) && (
                          <button
                            onClick={() => runAction(() => adminForceComplete(b))}
                            className="rounded bg-emerald-600/80 px-2 py-1 text-[11px] font-semibold text-white hover:bg-emerald-500"
                          >
                            Force Close
                          </button>
                        )}
                        {[
                          'SCHEDULED',
                          'SEARCHING',
                          'DRIVER_ASSIGNED',
                          'DRIVER_ARRIVED',
                          'IN_PROGRESS',
                          'PAUSED',
                        ].includes(b.status) && (
                          <button
                            onClick={() => runAction(() => adminForceCancel(b.id))}
                            className="rounded bg-rose-600/80 px-2 py-1 text-[11px] font-semibold text-white hover:bg-rose-500"
                          >
                            Force Cancel
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
                {bookings.length === 0 && (
                  <tr>
                    <td colSpan={7} className="p-8 text-center text-sm text-slate-500">
                      No bookings yet. Create one from the Customer App!
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        )}

        {tab === 'pricing' && (
          <div className="space-y-6">
            {/* Filter by Passenger vs Non-Passenger */}
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex gap-2 rounded-lg border border-slate-800 bg-slate-900 p-1 text-xs">
                {[
                  { id: 'ALL', label: `All (${categories.length})` },
                  {
                    id: 'PASSENGER',
                    label: `Passenger (${categories.filter((c) => c.vehicleGroup === 'PASSENGER').length})`,
                  },
                  {
                    id: 'NON_PASSENGER',
                    label: `Non-Passenger (${categories.filter((c) => c.vehicleGroup === 'NON_PASSENGER').length})`,
                  },
                ].map((f) => (
                  <button
                    key={f.id}
                    onClick={() => setCatFilter(f.id as any)}
                    className={`rounded-md px-3 py-1.5 font-semibold ${
                      catFilter === f.id
                        ? 'bg-amber-500 text-slate-950'
                        : 'text-slate-400 hover:text-white'
                    }`}
                  >
                    {f.label}
                  </button>
                ))}
              </div>
            </div>

            {/* Add New Vehicle Type Form */}
            <form
              onSubmit={(e) => runAction(() => createNewCategory(e))}
              className="grid grid-cols-2 gap-3 rounded-xl border border-slate-800 bg-slate-900 p-4 text-xs md:grid-cols-6"
            >
              <input
                required
                placeholder="Vehicle Name (e.g. Innova Crysta / Crane)"
                value={newCat.name}
                onChange={(e) => setNewCat({ ...newCat, name: e.target.value })}
                className="col-span-2 rounded border border-slate-700 bg-slate-800 px-2.5 py-2 text-white"
              />
              <select
                value={newCat.vehicleGroup}
                onChange={(e) => setNewCat({ ...newCat, vehicleGroup: e.target.value as any })}
                className="rounded border border-slate-700 bg-slate-800 px-2 py-2 text-white"
              >
                <option value="PASSENGER">Passenger</option>
                <option value="NON_PASSENGER">Non-Passenger</option>
              </select>
              <select
                value={newCat.bookingMode}
                onChange={(e) => setNewCat({ ...newCat, bookingMode: e.target.value as any })}
                className="rounded border border-slate-700 bg-slate-800 px-2 py-2 text-white"
              >
                <option value="POINT_TO_POINT">Point-to-Point</option>
                <option value="PACKAGE">Package</option>
                <option value="HOURLY_SITE">Hourly Site</option>
              </select>
              <input
                placeholder="Capacity (e.g. 7 Seater / 5 Ton)"
                value={newCat.capacityLabel}
                onChange={(e) => setNewCat({ ...newCat, capacityLabel: e.target.value })}
                className="rounded border border-slate-700 bg-slate-800 px-2.5 py-2 text-white"
              />
              <button
                type="submit"
                className="rounded-lg bg-emerald-600 px-3 py-2 font-bold text-white hover:bg-emerald-500"
              >
                + Add Vehicle
              </button>
            </form>

            <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
              {categories
                .filter((cat) => catFilter === 'ALL' || cat.vehicleGroup === catFilter)
                .map((cat) => {
                  const idx = categories.findIndex((c) => c.id === cat.id);
                  return (
                    <div
                      key={cat.id}
                      className={`rounded-xl border bg-slate-900 p-5 ${
                        cat.isActive ? 'border-slate-800' : 'border-rose-500/40 opacity-65'
                      }`}
                    >
                      <div className="mb-3 flex items-center justify-between gap-2">
                        <div className="flex items-center gap-3">
                          <div className="flex h-10 w-12 shrink-0 items-center justify-center rounded-lg border border-slate-800 bg-slate-950/70">
                            <VehicleIcon slug={cat.slug} icon={cat.icon} className="h-7 w-10" />
                          </div>
                          <div>
                            <div className="flex items-center gap-2">
                              <h3 className="font-bold text-white">{cat.name}</h3>
                              <span
                                className={`rounded px-1.5 py-0.5 text-[10px] font-bold ${
                                  cat.vehicleGroup === 'NON_PASSENGER'
                                    ? 'bg-sky-500/20 text-sky-300'
                                    : 'bg-amber-500/20 text-amber-300'
                                }`}
                              >
                                {cat.vehicleGroup}
                              </span>
                            </div>
                            <span className="text-xs text-slate-400">
                              {cat.capacityLabel} • {cat.bookingMode}
                            </span>
                          </div>
                        </div>
                        <div className="flex gap-1.5">
                          <button
                            onClick={() => runAction(() => toggleCategoryActive(cat))}
                            className={`rounded-lg px-2.5 py-1.5 text-xs font-semibold ${
                              cat.isActive
                                ? 'bg-slate-800 text-emerald-400 hover:bg-slate-700'
                                : 'bg-rose-600/30 text-rose-300 hover:bg-rose-600/50'
                            }`}
                          >
                            {cat.isActive ? 'Active' : 'Hidden'}
                          </button>
                          <button
                            onClick={() => runAction(() => updatePricing(cat))}
                            className="rounded-lg bg-amber-500 px-3 py-1.5 text-xs font-semibold text-slate-950 hover:bg-amber-400"
                          >
                            Save
                          </button>
                        </div>
                      </div>

                      <div className="grid grid-cols-2 gap-3 text-xs">
                        {[
                          { key: 'baseFare', label: 'Base Fare (₹)' },
                          { key: 'perKmRate', label: 'Per Km (₹)' },
                          { key: 'perHourRate', label: 'Per Hour (₹)' },
                          { key: 'mobilizationFee', label: 'Mobilization (₹)' },
                          { key: 'commissionPct', label: 'Commission (%)' },
                        ].map((f) => (
                          <label key={f.key} className="block">
                            <span className="text-slate-400">{f.label}</span>
                            <input
                              type="number"
                              value={cat[f.key]}
                              onChange={(e) => {
                                const updated = [...categories];
                                updated[idx] = { ...updated[idx], [f.key]: e.target.value };
                                setCategories(updated);
                              }}
                              className="mt-1 w-full rounded border border-slate-700 bg-slate-800 px-2.5 py-1.5 text-white"
                            />
                          </label>
                        ))}
                      </div>
                    </div>
                  );
                })}
            </div>
          </div>
        )}
      </main>

      {/* VIEW / EDIT DRIVER, PRESIGNED S3 KYC DOCS & COMPLETE TRIP HISTORY MODAL */}
      {driverModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/85 p-4">
          <div className="max-h-[92vh] w-full max-w-5xl overflow-y-auto rounded-2xl border border-slate-700 bg-slate-900 p-6 shadow-2xl">
            <div className="mb-5 flex items-center justify-between border-b border-slate-800 pb-4">
              <div>
                <h3 className="text-lg font-bold text-white">
                  {selectedDriverDetail
                    ? `${selectedDriverDetail.name} (${selectedDriverDetail.phone})`
                    : 'Loading Driver Profile…'}
                </h3>
                {selectedDriverDetail && (
                  <p className="mt-0.5 text-xs text-slate-400">
                    Rating: ★ {Number(selectedDriverDetail.ratingAvg ?? 5).toFixed(2)} • Total Trips:{' '}
                    {selectedDriverDetail.totalTrips ?? 0} •{' '}
                    {selectedDriverDetail.isActingDriver ? 'Acting Driver (No Vehicle)' : 'Vehicle Owner / Driver'}
                  </p>
                )}
              </div>
              <button
                onClick={() => setDriverModalOpen(false)}
                className="rounded-lg border border-slate-700 px-3 py-1.5 text-xs font-semibold text-slate-300 hover:bg-slate-800"
              >
                ✕ Close
              </button>
            </div>

            {driverModalLoading ? (
              <div className="py-12 text-center text-sm text-slate-400">
                Loading presigned S3 KYC documents &amp; trip history…
              </div>
            ) : (
              selectedDriverDetail && (
                <div className="space-y-6">
                  {/* SECTION 1: PRIVATE S3 KYC PHOTOS (LIVE SELFIE, LICENSE, RC BOOK) */}
                  <div>
                    <h4 className="mb-2.5 text-xs font-bold uppercase tracking-wider text-amber-400">
                      Private AWS S3 KYC Verification Photos (15-min Presigned URLs)
                    </h4>
                    <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                      {[
                        { label: 'Live Selfie', url: selectedDriverDetail.selfieUrl },
                        { label: 'Driving License', url: selectedDriverDetail.licenseDocUrl },
                        {
                          label: selectedDriverDetail.isActingDriver
                            ? 'RC Book (Not Required — Acting Driver)'
                            : 'Vehicle RC Book',
                          url: selectedDriverDetail.rcDocUrl,
                        },
                      ].map((doc) => (
                        <div
                          key={doc.label}
                          className="rounded-xl border border-slate-800 bg-slate-950 p-3"
                        >
                          <div className="mb-2 text-xs font-semibold text-slate-300">{doc.label}</div>
                          {doc.url ? (
                            <a href={doc.url} target="_blank" rel="noreferrer" className="block">
                              <img
                                src={doc.url}
                                alt={doc.label}
                                className="h-44 w-full rounded-lg border border-slate-800 object-cover transition hover:opacity-90"
                              />
                              <div className="mt-1.5 text-center text-[11px] font-semibold text-sky-400">
                                Click to view full resolution ↗
                              </div>
                            </a>
                          ) : (
                            <div className="flex h-44 items-center justify-center rounded-lg border border-dashed border-slate-800 text-xs text-slate-500">
                              Not uploaded yet
                            </div>
                          )}
                        </div>
                      ))}
                    </div>
                  </div>

                  {/* SECTION 2: EDIT DRIVER & VEHICLE DETAILS */}
                  <form
                    onSubmit={saveDriverEdits}
                    className="rounded-xl border border-slate-800 bg-slate-950 p-4"
                  >
                    <h4 className="mb-3 text-xs font-bold uppercase tracking-wider text-sky-400">
                      Edit Driver &amp; Vehicle Profile
                    </h4>
                    <div className="grid grid-cols-1 gap-3 text-xs sm:grid-cols-3">
                      <label className="block">
                        <span className="text-slate-400">Full Name</span>
                        <input
                          value={driverEditForm.name}
                          onChange={(e) => setDriverEditForm({ ...driverEditForm, name: e.target.value })}
                          className="mt-1 w-full rounded border border-slate-700 bg-slate-800 px-2.5 py-1.5 text-white"
                        />
                      </label>
                      <label className="block">
                        <span className="text-slate-400">Mobile Phone</span>
                        <input
                          value={driverEditForm.phone}
                          onChange={(e) => setDriverEditForm({ ...driverEditForm, phone: e.target.value })}
                          className="mt-1 w-full rounded border border-slate-700 bg-slate-800 px-2.5 py-1.5 text-white"
                        />
                      </label>
                      <label className="block">
                        <span className="text-slate-400">Driving License No</span>
                        <input
                          value={driverEditForm.licenseNo}
                          onChange={(e) =>
                            setDriverEditForm({ ...driverEditForm, licenseNo: e.target.value })
                          }
                          className="mt-1 w-full rounded border border-slate-700 bg-slate-800 px-2.5 py-1.5 text-white"
                        />
                      </label>

                      <label className="block">
                        <span className="text-slate-400">KYC Status</span>
                        <select
                          value={driverEditForm.kycStatus}
                          onChange={(e) =>
                            setDriverEditForm({
                              ...driverEditForm,
                              kycStatus: e.target.value as 'PENDING' | 'APPROVED' | 'REJECTED',
                            })
                          }
                          className="mt-1 w-full rounded border border-slate-700 bg-slate-800 px-2.5 py-1.5 text-white"
                        >
                          <option value="PENDING">PENDING</option>
                          <option value="APPROVED">APPROVED</option>
                          <option value="REJECTED">REJECTED</option>
                        </select>
                      </label>

                      <label className="block">
                        <span className="text-slate-400">Billing Model</span>
                        <select
                          value={driverEditForm.billingModel}
                          onChange={(e) =>
                            setDriverEditForm({
                              ...driverEditForm,
                              billingModel: e.target.value as 'COMMISSION' | 'SUBSCRIPTION',
                            })
                          }
                          className="mt-1 w-full rounded border border-slate-700 bg-slate-800 px-2.5 py-1.5 text-white"
                        >
                          <option value="COMMISSION">COMMISSION</option>
                          <option value="SUBSCRIPTION">SUBSCRIPTION</option>
                        </select>
                      </label>

                      <label className="block">
                        <span className="text-slate-400">Credit Limit (₹)</span>
                        <input
                          type="number"
                          value={driverEditForm.creditLimit}
                          onChange={(e) =>
                            setDriverEditForm({ ...driverEditForm, creditLimit: e.target.value })
                          }
                          className="mt-1 w-full rounded border border-slate-700 bg-slate-800 px-2.5 py-1.5 text-white"
                        />
                      </label>

                      <label className="block">
                        <span className="text-slate-400">Vehicle Category</span>
                        <select
                          value={driverEditForm.categoryId}
                          onChange={(e) =>
                            setDriverEditForm({ ...driverEditForm, categoryId: e.target.value })
                          }
                          className="mt-1 w-full rounded border border-slate-700 bg-slate-800 px-2.5 py-1.5 text-white"
                        >
                          <option value="">-- Select Category --</option>
                          {categories.map((c) => (
                            <option key={c.id} value={c.id}>
                              {c.name}
                            </option>
                          ))}
                        </select>
                      </label>

                      <label className="block">
                        <span className="text-slate-400">Vehicle Reg No</span>
                        <input
                          value={driverEditForm.regNumber}
                          onChange={(e) =>
                            setDriverEditForm({ ...driverEditForm, regNumber: e.target.value })
                          }
                          className="mt-1 w-full rounded border border-slate-700 bg-slate-800 px-2.5 py-1.5 text-white"
                        />
                      </label>

                      <label className="block">
                        <span className="text-slate-400">Vehicle Model / Transmission</span>
                        <input
                          value={driverEditForm.vehicleModel}
                          onChange={(e) =>
                            setDriverEditForm({ ...driverEditForm, vehicleModel: e.target.value })
                          }
                          className="mt-1 w-full rounded border border-slate-700 bg-slate-800 px-2.5 py-1.5 text-white"
                        />
                      </label>
                    </div>

                    <div className="mt-4 flex flex-wrap items-center justify-between gap-4">
                      <div className="flex flex-wrap items-center gap-4 text-xs">
                        <label className="flex items-center gap-2 text-slate-300">
                          <input
                            type="checkbox"
                            checked={driverEditForm.isActive}
                            onChange={(e) =>
                              setDriverEditForm({ ...driverEditForm, isActive: e.target.checked })
                            }
                          />
                          Account Active (Uncheck to Suspend)
                        </label>
                        <label className="flex items-center gap-2 text-slate-300">
                          <input
                            type="checkbox"
                            checked={driverEditForm.isActingDriver}
                            onChange={(e) =>
                              setDriverEditForm({
                                ...driverEditForm,
                                isActingDriver: e.target.checked,
                              })
                            }
                          />
                          Acting Driver (No Vehicle)
                        </label>
                      </div>

                      <button
                        type="submit"
                        disabled={driverModalSaving}
                        className="rounded-lg bg-amber-500 px-5 py-2 text-xs font-bold text-slate-950 hover:bg-amber-400 disabled:opacity-50"
                      >
                        {driverModalSaving ? 'Saving Changes…' : 'Save Driver Changes'}
                      </button>
                    </div>
                  </form>

                  {/* SECTION 3: DRIVER COMPLETE TRIP & EARNINGS HISTORY */}
                  <div>
                    <h4 className="mb-2.5 text-xs font-bold uppercase tracking-wider text-emerald-400">
                      Driver Trip &amp; Earnings History ({selectedDriverHistory.length})
                    </h4>
                    <div className="overflow-x-auto rounded-xl border border-slate-800 bg-slate-950">
                      <table className="w-full text-left text-xs">
                        <thead className="border-b border-slate-800 uppercase text-slate-400">
                          <tr>
                            <th className="p-2.5">Date</th>
                            <th className="p-2.5">Customer &amp; Route</th>
                            <th className="p-2.5">Status</th>
                            <th className="p-2.5">Fare / Earning</th>
                            <th className="p-2.5">Customer Rating</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-800">
                          {selectedDriverHistory.map((h) => (
                            <tr key={h.id}>
                              <td className="p-2.5 text-slate-400">
                                {new Date(h.createdAt).toLocaleString()}
                              </td>
                              <td className="max-w-xs p-2.5">
                                <div className="font-semibold text-white">
                                  {h.customerName} ({h.customerPhone}) • {h.categoryName}
                                </div>
                                <div className="truncate text-slate-300">From: {h.pickupAddress}</div>
                                {h.dropAddress && (
                                  <div className="truncate text-slate-400">To: {h.dropAddress}</div>
                                )}
                              </td>
                              <td className="p-2.5">
                                <span className="rounded bg-slate-800 px-2 py-0.5 font-semibold text-amber-300">
                                  {h.status}
                                </span>
                              </td>
                              <td className="p-2.5">
                                <div className="font-bold text-emerald-400">
                                  ₹{h.finalFare ?? h.estimatedFare}
                                </div>
                                {h.driverEarning !== null && h.driverEarning !== undefined && (
                                  <div className="text-[10px] text-slate-400">
                                    Net ₹{h.driverEarning} • Comm ₹{h.commissionAmount ?? 0}
                                  </div>
                                )}
                              </td>
                              <td className="p-2.5">
                                {h.ratingScore ? (
                                  <div>
                                    <span className="font-bold text-amber-400">
                                      ★ {h.ratingScore}/5
                                    </span>
                                    {h.ratingComment && (
                                      <div className="text-[10px] text-slate-400">
                                        {h.ratingComment}
                                      </div>
                                    )}
                                  </div>
                                ) : (
                                  <span className="text-slate-500">Not rated</span>
                                )}
                              </td>
                            </tr>
                          ))}
                          {selectedDriverHistory.length === 0 && (
                            <tr>
                              <td colSpan={5} className="p-6 text-center text-slate-500">
                                No trips completed by this driver yet.
                              </td>
                            </tr>
                          )}
                        </tbody>
                      </table>
                    </div>
                  </div>
                </div>
              )
            )}
          </div>
        </div>
      )}
    </div>
  );
}
export default App;
