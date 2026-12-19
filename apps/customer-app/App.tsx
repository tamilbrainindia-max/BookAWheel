import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Alert,
  Linking,
  Modal,
  Platform,
  SafeAreaView,
  ScrollView,
  StatusBar as RNStatusBar,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { StatusBar } from 'expo-status-bar';
import { Ionicons, MaterialCommunityIcons } from '@expo/vector-icons';
import * as Location from 'expo-location';
import { io, Socket } from 'socket.io-client';
import { API_BASE, apiRequest } from './src/lib/api';
import {
  AppUpdateInfo,
  checkForAppUpdate,
  CURRENT_BUILD_NUMBER,
  downloadAppUpdate,
} from './src/lib/appUpdate';
import { initNotifications, notifyOutsideApp } from './src/lib/notifications';
import {
  authenticateWithDeviceLock,
  clearSession,
  loadSession,
  SavedSession,
  saveSession,
} from './src/lib/authSession';
import {
  addSavedPlace,
  loadRecentPlaces,
  loadSavedPlaces,
  RecentPlace,
  recordRecentPlace,
  removeSavedPlace,
  SavedPlace,
  SavedPlaceIcon,
} from './src/lib/placesStore';

type BottomTab = 'PASSENGER' | 'NON_PASSENGER' | 'PREBOOK';
type VehicleGroup = 'PASSENGER' | 'NON_PASSENGER';

interface CabTier {
  id: 'mini' | 'sedan' | 'suv';
  name: string;
  seats: string;
  badge: string;
  desc: string;
  multiplier: number;
  baseHint: string;
  icon: keyof typeof Ionicons.glyphMap;
}

const CAB_TIERS: CabTier[] = [
  {
    id: 'mini',
    name: 'Mini Hatchback',
    seats: '4 Seats',
    badge: 'AC • Budget',
    desc: 'Swift, WagonR or similar for quick town rides',
    multiplier: 1.0,
    baseHint: '₹80 base • ₹18/km',
    icon: 'car-outline',
  },
  {
    id: 'sedan',
    name: 'Prime Sedan',
    seats: '4 Seats',
    badge: 'AC • Extra Boot',
    desc: 'Dzire, Etios or similar for railway & airport drops',
    multiplier: 1.15,
    baseHint: '₹95 base • ₹21/km',
    icon: 'car-sport-outline',
  },
  {
    id: 'suv',
    name: 'Family SUV',
    seats: '7 Seats',
    badge: 'AC • Spacious',
    desc: 'Innova, Ertiga or similar for family & outstation',
    multiplier: 1.45,
    baseHint: '₹120 base • ₹26/km',
    icon: 'bus-outline',
  },
];

const HOUR_PRESETS = ['1', '2', '4', '8'];
const ACTING_HOUR_PRESETS = ['2', '4', '8', '12'];
const CUSTOMER_VEHICLE_TYPES = ['Manual Car', 'Automatic Car', 'SUV / Van'] as const;
const RATING_TAGS = ['Polite', 'Safe Driving', 'On Time', 'Clean'] as const;
const SAVED_ICON_OPTIONS: Array<{ icon: SavedPlaceIcon; label: string }> = [
  { icon: 'home-outline', label: 'Home' },
  { icon: 'briefcase-outline', label: 'Work' },
  { icon: 'medkit-outline', label: 'Hospital' },
  { icon: 'school-outline', label: 'School' },
  { icon: 'cart-outline', label: 'Market' },
  { icon: 'train-outline', label: 'Station' },
  { icon: 'star-outline', label: 'Favorite' },
];

const SCHEDULE_DAYS = [
  { label: 'Today', offsetDays: 0 },
  { label: 'Tomorrow', offsetDays: 1 },
  { label: 'In 2 Days', offsetDays: 2 },
];

const SCHEDULE_TIMES = [
  { label: '06:00 AM', hour: 6, minute: 0 },
  { label: '08:00 AM', hour: 8, minute: 0 },
  { label: '10:30 AM', hour: 10, minute: 30 },
  { label: '02:00 PM', hour: 14, minute: 0 },
  { label: '05:30 PM', hour: 17, minute: 30 },
  { label: '08:00 PM', hour: 20, minute: 0 },
];

function classifyGroup(cat: any): VehicleGroup {
  if (cat.vehicleGroup === 'PASSENGER' || cat.vehicleGroup === 'NON_PASSENGER') {
    return cat.vehicleGroup;
  }
  const slug = String(cat.slug || '').toLowerCase();
  if (cat.bookingMode === 'HOURLY_SITE' || slug === 'jcb' || slug === 'tractor') {
    return 'NON_PASSENGER';
  }
  return 'PASSENGER';
}

function getVehicleIcon(slug: string): keyof typeof MaterialCommunityIcons.glyphMap {
  switch (slug) {
    case 'auto':
      return 'rickshaw';
    case 'car':
      return 'car-hatchback';
    case 'car-sedan':
      return 'car-sedan';
    case 'car-suv':
      return 'car-estate';
    case 'van':
      return 'van-passenger';
    case 'acting-driver':
      return 'steering';
    case 'load-auto':
      return 'truck-delivery-outline';
    case 'tempo-goods':
      return 'truck-pickup';
    case 'lorry':
      return 'dump-truck';
    case 'tractor':
      return 'tractor-variant';
    case 'jcb':
      return 'excavator';
    default:
      return 'car';
  }
}

function getShortTown(address: string): string {
  if (!address) return 'Locate GPS';
  const first = address.split(',')[0]?.trim() || 'Live GPS';
  return first.length > 16 ? `${first.slice(0, 15)}…` : first;
}

const ANDROID_TOP_INSET = Platform.OS === 'android' ? (RNStatusBar.currentHeight ?? 32) + 8 : 4;

export default function App() {
  const [token, setToken] = useState<string | null>(null);
  const [savedSession, setSavedSession] = useState<SavedSession | null>(null);
  const [bootingSession, setBootingSession] = useState(true);
  const [authMode, setAuthMode] = useState<'login' | 'register'>('login');
  const [nameInput, setNameInput] = useState('');
  const [phone, setPhone] = useState('');
  const [pin, setPin] = useState('');
  const [customerName, setCustomerName] = useState('');
  const [customerPhone, setCustomerPhone] = useState('');
  const [profileOpen, setProfileOpen] = useState(false);
  const [activeLocField, setActiveLocField] = useState<'pickup' | 'drop'>('drop');
  const [savedPlaces, setSavedPlaces] = useState<SavedPlace[]>([]);
  const [recentPlaces, setRecentPlaces] = useState<RecentPlace[]>([]);
  const [addPlaceModalOpen, setAddPlaceModalOpen] = useState(false);
  const [newPlaceLabel, setNewPlaceLabel] = useState('');
  const [newPlaceIcon, setNewPlaceIcon] = useState<SavedPlaceIcon>('home-outline');
  const [newPlaceSource, setNewPlaceSource] = useState<'pickup' | 'drop'>('pickup');
  const [actingVehicleType, setActingVehicleType] =
    useState<(typeof CUSTOMER_VEHICLE_TYPES)[number]>('Manual Car');

  // Post-ride 1-5 star driver rating state
  const [ratingScore, setRatingScore] = useState(0);
  const [ratingTags, setRatingTags] = useState<string[]>([]);
  const [ratingComment, setRatingComment] = useState('');
  const [ratingSubmitting, setRatingSubmitting] = useState(false);
  const [ratedBookingIds, setRatedBookingIds] = useState<Record<string, number>>({});

  const [activeTab, setActiveTab] = useState<BottomTab>('PASSENGER');
  const [prebookGroup, setPrebookGroup] = useState<VehicleGroup>('PASSENGER');
  const [scheduleDayIdx, setScheduleDayIdx] = useState(1);
  const [scheduleTimeIdx, setScheduleTimeIdx] = useState(1);

  const [categories, setCategories] = useState<any[]>([]);
  const [selectedCat, setSelectedCat] = useState<any>(null);
  const [selectedCabTier, setSelectedCabTier] = useState<CabTier>(CAB_TIERS[1]);
  const [paymentMethod, setPaymentMethod] = useState<'CASH' | 'UPI'>('CASH');

  const [pickupAddress, setPickupAddress] = useState('');
  const [pickupCoords, setPickupCoords] = useState<{ lat: number; lng: number } | null>(null);
  const [dropAddress, setDropAddress] = useState('');
  const [dropCoords, setDropCoords] = useState<{ lat: number; lng: number } | null>(null);
  const [locLoading, setLocLoading] = useState(false);
  const [locStatus, setLocStatus] = useState('');
  const [pickupSuggestions, setPickupSuggestions] = useState<
    Array<{ displayName: string; lat: number; lng: number }>
  >([]);
  const [dropSuggestions, setDropSuggestions] = useState<
    Array<{ displayName: string; lat: number; lng: number }>
  >([]);

  const [estimatedHours, setEstimatedHours] = useState('2');
  const [workNotes, setWorkNotes] = useState('');

  const [estimate, setEstimate] = useState<any>(null);
  const [activeBooking, setActiveBooking] = useState<any>(null);
  const [history, setHistory] = useState<any[]>([]);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [updateInfo, setUpdateInfo] = useState<AppUpdateInfo | null>(null);
  const [driverLiveLoc, setDriverLiveLoc] = useState<{
    lat: number;
    lng: number;
    speed: number;
    heading: number;
  } | null>(null);

  const socketRef = useRef<Socket | null>(null);
  const lastNotifiedRef = useRef<string>('');

  function notifyBookingStatusChange(b: any) {
    if (!b?.id || !b?.status) return;
    const key = `${b.id}:${b.status}`;
    if (lastNotifiedRef.current === key) return;
    lastNotifiedRef.current = key;

    if (b.status === 'DRIVER_ASSIGNED') {
      void notifyOutsideApp(
        '🚗 Driver Assigned!',
        `${b.driverName || 'Your driver'} (${b.vehicleRegNumber || b.categoryName || 'BookAWheel'}) is on the way.`
      );
    } else if (b.status === 'DRIVER_ARRIVED') {
      void notifyOutsideApp(
        '📍 Driver Has Arrived!',
        `${b.driverName || 'Your driver'} is at your pickup. Share OTP ${b.startOtp || ''} to start.`
      );
    } else if (b.status === 'IN_PROGRESS') {
      void notifyOutsideApp('✅ Trip / Work Started', 'Live GPS tracking is now active on BookAWheel.');
    } else if (b.status === 'COMPLETED') {
      void notifyOutsideApp(
        '🏁 Trip Completed',
        `Final Fare: ₹${b.finalFare ?? b.estimatedFare}. Thank you for riding with BookAWheel!`
      );
    }
  }

  useEffect(() => {
    void checkForAppUpdate('customer').then((info) => {
      if (info?.hasUpdate) setUpdateInfo(info);
    });
    void (async () => {
      const existing = await loadSession();
      if (existing) {
        setSavedSession(existing);
        setBootingSession(false);
        const ok = await authenticateWithDeviceLock('Unlock BookAWheel');
        if (ok) {
          try {
            await initAfterAuth(existing.token, existing.name);
            setSavedSession(null);
          } catch {
            await clearSession();
            setSavedSession(null);
          }
        }
      } else {
        setBootingSession(false);
      }
    })();
  }, []);

  async function unlockSavedSession() {
    if (!savedSession) return;
    const ok = await authenticateWithDeviceLock('Unlock BookAWheel');
    if (ok) {
      try {
        await initAfterAuth(savedSession.token, savedSession.name);
        setSavedSession(null);
      } catch {
        await clearSession();
        setSavedSession(null);
        Alert.alert('Session Expired', 'Please sign in again.');
      }
    }
  }

  async function handleManualUpdateCheck() {
    const info = await checkForAppUpdate('customer');
    if (info?.hasUpdate) {
      setUpdateInfo(info);
      Alert.alert(
        `Update Available (v${info.latestVersion})`,
        'A newer version of BookAWheel Customer is ready. Download and install now?',
        [
          { text: 'Later', style: 'cancel' },
          { text: 'Download & Upgrade', onPress: () => void downloadAppUpdate(info.downloadUrl) },
        ]
      );
    } else {
      Alert.alert(
        'Up to Date',
        `You are running the latest version (Build #${CURRENT_BUILD_NUMBER || 'Dev'}).`
      );
    }
  }

  const currentGroup: VehicleGroup =
    activeTab === 'PREBOOK' ? prebookGroup : activeTab;

  const filteredCategories = useMemo(() => {
    return categories
      .filter((c) => classifyGroup(c) === currentGroup)
      .sort((a, b) => {
        const aOrder =
          String(a.slug || '').toLowerCase() === 'acting-driver' ? 999 : (a.sortOrder ?? 10);
        const bOrder =
          String(b.slug || '').toLowerCase() === 'acting-driver' ? 999 : (b.sortOrder ?? 10);
        return aOrder - bOrder;
      });
  }, [categories, currentGroup]);

  // Keep selectedCat synced with the active Passenger / Non-Passenger filter
  useEffect(() => {
    if (filteredCategories.length === 0) return;
    if (!selectedCat || !filteredCategories.some((c) => c.id === selectedCat.id)) {
      setSelectedCat(filteredCategories[0]);
      setEstimate(null);
    }
  }, [filteredCategories, selectedCat]);

  async function detectCurrentLocation(authToken: string | null) {
    setLocLoading(true);
    setLocStatus('Detecting your live GPS location...');
    try {
      const enabled = await Location.hasServicesEnabledAsync();
      if (!enabled) {
        setLocStatus('Turn on GPS / Location on your phone.');
        Alert.alert(
          'Enable GPS',
          'Please turn on Location / GPS on your phone and tap "Use My Current Location".'
        );
        return;
      }

      const perm = await Location.requestForegroundPermissionsAsync();
      if (perm.status !== 'granted') {
        setLocStatus('Location permission denied.');
        Alert.alert(
          'Permission Needed',
          'Allow location permission so BookAWheel can detect your pickup address.'
        );
        return;
      }

      let pos = await Location.getLastKnownPositionAsync({});
      try {
        pos = await Location.getCurrentPositionAsync({
          accuracy: Location.Accuracy.Balanced,
        });
      } catch {
        // Keep lastKnownPosition if fresh lock times out indoors
      }

      if (!pos) {
        setLocStatus('Could not get GPS lock. Try outdoors or search below.');
        return;
      }

      const lat = pos.coords.latitude;
      const lng = pos.coords.longitude;
      setPickupCoords({ lat, lng });

      try {
        const rev = await apiRequest<{ address: string }>(
          `/api/v1/maps/reverse?lat=${lat}&lng=${lng}`,
          authToken
        );
        setPickupAddress(rev.address || `Live GPS (${lat.toFixed(5)}, ${lng.toFixed(5)})`);
      } catch {
        setPickupAddress(`Live GPS (${lat.toFixed(5)}, ${lng.toFixed(5)})`);
      }
      setPickupSuggestions([]);
      setLocStatus('Live GPS locked');
    } catch (err) {
      setLocStatus(`GPS error: ${(err as Error).message}`);
    } finally {
      setLocLoading(false);
    }
  }

  async function searchPlaces(query: string, target: 'pickup' | 'drop') {
    if (target === 'pickup') {
      setPickupAddress(query);
      if (query.trim().length < 3) {
        setPickupSuggestions([]);
        return;
      }
    } else {
      setDropAddress(query);
      if (query.trim().length < 3) {
        setDropSuggestions([]);
        return;
      }
    }

    try {
      const bias = pickupCoords ? `&lat=${pickupCoords.lat}&lng=${pickupCoords.lng}` : '';
      const res = await apiRequest<{
        results: Array<{ displayName: string; lat: number; lng: number }>;
      }>(`/api/v1/maps/search?q=${encodeURIComponent(query.trim())}${bias}`, token);
      if (target === 'pickup') setPickupSuggestions(res.results || []);
      else setDropSuggestions(res.results || []);
    } catch {
      // Ignore transient search errors while typing
    }
  }

  async function initAfterAuth(authToken: string, userName: string, userPhone = '') {
    setToken(authToken);
    setCustomerName(userName);
    if (userPhone) setCustomerPhone(userPhone);
    void initNotifications(authToken);

    const [catRes, histRes, saved, recent, meRes] = await Promise.all([
      apiRequest<{ categories: any[] }>('/api/v1/categories', authToken),
      apiRequest<{ bookings: any[] }>('/api/v1/bookings', authToken),
      loadSavedPlaces(),
      loadRecentPlaces(),
      apiRequest<any>('/api/v1/auth/me', authToken).catch(() => null),
    ]);
    setCategories(catRes.categories);
    const firstPassenger = catRes.categories.find((c) => classifyGroup(c) === 'PASSENGER');
    if (firstPassenger) setSelectedCat(firstPassenger);
    else if (catRes.categories.length > 0) setSelectedCat(catRes.categories[0]);

    setHistory(histRes.bookings);
    // Auto-restore only active instant/in-progress rides (never let a future SCHEDULED pre-booking block booking today)
    const ongoing = (histRes.bookings || []).find((b: any) => {
      if (['DRIVER_ARRIVED', 'IN_PROGRESS', 'PAUSED'].includes(b.status)) return true;
      if (!b.isScheduled && ['SEARCHING', 'DRIVER_ASSIGNED'].includes(b.status)) return true;
      return false;
    });
    if (ongoing) {
      setActiveBooking(ongoing);
      socketRef.current?.emit('booking:join', ongoing.id);
    }
    setSavedPlaces(saved);
    setRecentPlaces(recent);
    if (meRes?.user?.phone) setCustomerPhone(meRes.user.phone);

    await detectCurrentLocation(authToken);
  }

  function applyPlaceToField(
    place: { address: string; lat: number; lng: number },
    target: 'pickup' | 'drop'
  ) {
    if (target === 'pickup') {
      setPickupAddress(place.address);
      setPickupCoords({ lat: place.lat, lng: place.lng });
      setPickupSuggestions([]);
    } else {
      setDropAddress(place.address);
      setDropCoords({ lat: place.lat, lng: place.lng });
      setDropSuggestions([]);
    }
    setEstimate(null);
  }

  function openAddPlaceModal() {
    const defaultSrc: 'pickup' | 'drop' =
      activeLocField === 'drop' && !isHourlyMode && dropCoords ? 'drop' : 'pickup';
    setNewPlaceSource(defaultSrc);
    setNewPlaceLabel('');
    setNewPlaceIcon('home-outline');
    setAddPlaceModalOpen(true);
  }

  async function handleSaveNewPlace() {
    const label = newPlaceLabel.trim();
    if (!label) {
      Alert.alert('Enter a Label', 'Name this place (e.g. Home, Office, Hospital, Parents).');
      return;
    }
    const usePickup = newPlaceSource === 'pickup' || isHourlyMode;
    const addr = usePickup ? pickupAddress.trim() : dropAddress.trim();
    const coords = usePickup ? pickupCoords : dropCoords;
    if (!addr || !coords) {
      Alert.alert(
        'Select a Location First',
        `Detect GPS or choose a ${usePickup ? 'From (Pickup)' : 'To (Drop)'} address before saving.`
      );
      return;
    }
    const updated = await addSavedPlace({
      label,
      icon: newPlaceIcon,
      address: addr,
      lat: coords.lat,
      lng: coords.lng,
    });
    setSavedPlaces(updated);
    setAddPlaceModalOpen(false);
    Alert.alert('Saved!', `"${addr.split(',')[0]}" saved as ${label}.`);
  }

  async function handleSubmitRating(bookingId: string) {
    if (!token || ratingSubmitting) return;
    if (ratingScore < 1 || ratingScore > 5) {
      Alert.alert('Tap a Star', 'Please select 1 to 5 stars to rate your driver.');
      return;
    }
    setRatingSubmitting(true);
    try {
      const combinedComment = [...ratingTags, ratingComment.trim()].filter(Boolean).join(' • ');
      await apiRequest(`/api/v1/bookings/${bookingId}/rate`, token, {
        method: 'POST',
        body: JSON.stringify({
          score: ratingScore,
          ...(combinedComment ? { comment: combinedComment } : {}),
        }),
      });
      setRatedBookingIds((prev) => ({ ...prev, [bookingId]: ratingScore }));
      setActiveBooking((prev: any) =>
        prev && prev.id === bookingId
          ? { ...prev, ratingScore, ratingComment: combinedComment || null }
          : prev
      );
      setHistory((prev) =>
        prev.map((b) =>
          b.id === bookingId
            ? { ...b, ratingScore, ratingComment: combinedComment || null }
            : b
        )
      );
      setRatingScore(0);
      setRatingTags([]);
      setRatingComment('');
      Alert.alert('Thank You! ⭐', 'Your driver rating has been submitted.');
    } catch (err) {
      Alert.alert('Rating Error', (err as Error).message);
    } finally {
      setRatingSubmitting(false);
    }
  }

  async function handleLogin() {
    try {
      const res = await apiRequest<{ token: string; user: any }>('/api/v1/auth/login', null, {
        method: 'POST',
        body: JSON.stringify({ phone: phone.trim(), pin: pin.trim() }),
      });
      await saveSession({ token: res.token, name: res.user.name, phone: res.user.phone || phone.trim() });
      await initAfterAuth(res.token, res.user.name);
    } catch (err) {
      Alert.alert('Login Failed', (err as Error).message);
    }
  }

  async function handleRegister() {
    try {
      if (!nameInput.trim() || phone.trim().length < 10) {
        Alert.alert('Missing Info', 'Enter your name and 10-digit mobile number');
        return;
      }
      const res = await apiRequest<{ token: string; user: any }>('/api/v1/auth/register', null, {
        method: 'POST',
        body: JSON.stringify({
          name: nameInput.trim(),
          phone: phone.trim(),
          pin: pin.trim(),
          role: 'CUSTOMER',
        }),
      });
      await saveSession({ token: res.token, name: res.user.name, phone: res.user.phone || phone.trim() });
      await initAfterAuth(res.token, res.user.name);
    } catch (err) {
      Alert.alert('Registration Failed', (err as Error).message);
    }
  }

  useEffect(() => {
    if (!token) return;
    const socket = io(API_BASE, { auth: { token } });
    socketRef.current = socket;

    socket.on('connect', () => {
      if (activeBooking?.id) {
        socket.emit('booking:join', activeBooking.id);
      }
    });

    socket.on('booking:updated', (updated: any) => {
      if (!updated?.id) return;
      // Keep history fresh for any booking update (including background pre-bookings)
      setHistory((prev) =>
        prev.map((b) => (b.id === updated.id ? { ...b, ...updated } : b))
      );
      setActiveBooking((prev: any) => {
        // Ignore updates for a DIFFERENT booking while another booking is open on screen
        if (!prev || prev.id !== updated.id) return prev;
        const merged = { ...prev, ...updated };
        notifyBookingStatusChange(merged);
        return merged;
      });
    });

    socket.on('booking:driver_location', (loc: any) => {
      setDriverLiveLoc({
        lat: loc.lat,
        lng: loc.lng,
        speed: loc.speed ?? 0,
        heading: loc.heading ?? 0,
      });
    });

    return () => {
      socket.disconnect();
    };
  }, [token]);

  // Reliable 4-second polling fallback so Customer screen NEVER gets stuck on SEARCHING/IN_PROGRESS
  useEffect(() => {
    if (!token || !activeBooking?.id) return;
    if (['PAID', 'CANCELLED_BY_CUSTOMER', 'CANCELLED_BY_DRIVER', 'EXPIRED'].includes(activeBooking.status)) return;

    const bookingId = activeBooking.id;
    const poll = async () => {
      try {
        const res = await apiRequest<{ booking: any }>(`/api/v1/bookings/${bookingId}`, token);
        if (res.booking) {
          setActiveBooking((prev: any) => {
            const merged = prev && prev.id === res.booking.id ? { ...prev, ...res.booking } : prev;
            if (merged) notifyBookingStatusChange(merged);
            return merged;
          });
          if (
            ['COMPLETED', 'PAID', 'CANCELLED_BY_CUSTOMER', 'CANCELLED_BY_DRIVER', 'EXPIRED'].includes(
              res.booking.status
            )
          ) {
            const histRes = await apiRequest<{ bookings: any[] }>('/api/v1/bookings', token).catch(
              () => null
            );
            if (histRes?.bookings) setHistory(histRes.bookings);
          }
        }
      } catch {
        // Silent retry on next tick
      }
    };

    const timer = setInterval(() => void poll(), 4000);
    return () => clearInterval(timer);
  }, [token, activeBooking?.id, activeBooking?.status]);

  const isCabSelected = String(selectedCat?.slug || '').toLowerCase() === 'car';
  const isActingDriver = String(selectedCat?.slug || '').toLowerCase() === 'acting-driver';
  const isHourlyMode = selectedCat?.bookingMode === 'HOURLY_SITE';
  const isPrebookMode = activeTab === 'PREBOOK';

  const displayedFare = useMemo(() => {
    if (!estimate) return null;
    if (isCabSelected && estimate.tierFares?.[selectedCabTier.id] !== undefined) {
      return Number(estimate.tierFares[selectedCabTier.id]);
    }
    return Math.round(Number(estimate.estimatedFare || 0));
  }, [estimate, isCabSelected, selectedCabTier]);

  function buildScheduledIso(): string {
    const dayCfg = SCHEDULE_DAYS[scheduleDayIdx];
    const timeCfg = SCHEDULE_TIMES[scheduleTimeIdx];
    const d = new Date();
    d.setDate(d.getDate() + dayCfg.offsetDays);
    d.setHours(timeCfg.hour, timeCfg.minute, 0, 0);
    // Ensure scheduled time is always at least 45 minutes in the future
    if (d.getTime() < Date.now() + 45 * 60 * 1000) {
      d.setDate(d.getDate() + 1);
    }
    return d.toISOString();
  }

  async function fetchEstimate() {
    if (!selectedCat || !token) return;
    if (!pickupCoords) {
      Alert.alert(
        'Pickup Needed',
        'Tap "Use My Current Location" or choose a pickup place from suggestions.'
      );
      return;
    }
    if (!isHourlyMode && !dropCoords) {
      Alert.alert('Drop Location Needed', 'Type your drop location and tap a suggested place.');
      return;
    }
    try {
      const res = await apiRequest<any>('/api/v1/categories/estimate', token, {
        method: 'POST',
        body: JSON.stringify({
          categoryId: selectedCat.id,
          pickupLat: pickupCoords.lat,
          pickupLng: pickupCoords.lng,
          ...(isCabSelected ? { cabTier: selectedCabTier.id } : {}),
          ...(isHourlyMode
            ? { estimatedHours: Number(estimatedHours) || 1 }
            : { dropLat: dropCoords!.lat, dropLng: dropCoords!.lng }),
        }),
      });
      setEstimate(res);
    } catch (err) {
      Alert.alert('Estimate Error', (err as Error).message);
    }
  }

  async function createBooking() {
    if (!selectedCat || !token || submitting) return;
    if (!pickupCoords || !pickupAddress.trim()) {
      Alert.alert(
        'Pickup Needed',
        'Tap "Use My Current Location" or choose a pickup place from suggestions.'
      );
      return;
    }
    if (!isHourlyMode && (!dropCoords || !dropAddress.trim())) {
      Alert.alert('Drop Location Needed', 'Type your drop location and tap a suggested place.');
      return;
    }

    const cabNote = isCabSelected
      ? `Cab Option: ${selectedCabTier.name} (${selectedCabTier.seats}, ${selectedCabTier.badge})`
      : isActingDriver
        ? `Acting Driver • Customer Vehicle: ${actingVehicleType}`
        : '';
    const combinedNotes = [cabNote, workNotes.trim()].filter(Boolean).join(' • ');

    setSubmitting(true);
    try {
      const res = await apiRequest<{ booking: any; dispatchedToDrivers: number }>(
        '/api/v1/bookings',
        token,
        {
          method: 'POST',
          body: JSON.stringify({
            categoryId: selectedCat.id,
            pickupLat: pickupCoords.lat,
            pickupLng: pickupCoords.lng,
            pickupAddress: pickupAddress.trim(),
            ...(isHourlyMode
              ? { estimatedHours: Number(estimatedHours) || 1 }
              : {
                  dropLat: dropCoords!.lat,
                  dropLng: dropCoords!.lng,
                  dropAddress: dropAddress.trim(),
                }),
            ...(combinedNotes ? { workNotes: combinedNotes } : {}),
            ...(isCabSelected ? { cabTier: selectedCabTier.id } : {}),
            paymentMethod,
            ...(isPrebookMode
              ? { isScheduled: true, scheduledAt: buildScheduledIso() }
              : { isScheduled: false }),
          }),
        }
      );
      setActiveBooking(res.booking);
      setHistory((prev) => [res.booking, ...prev]);
      socketRef.current?.emit('booking:join', res.booking.id);
      // Save Pickup & Drop into Recent Places for 1-tap reuse next time
      let nextRecents = await recordRecentPlace({
        address: pickupAddress.trim(),
        lat: pickupCoords.lat,
        lng: pickupCoords.lng,
      });
      if (!isHourlyMode && dropCoords && dropAddress.trim()) {
        nextRecents = await recordRecentPlace({
          address: dropAddress.trim(),
          lat: dropCoords.lat,
          lng: dropCoords.lng,
        });
      }
      setRecentPlaces(nextRecents);
    } catch (err) {
      Alert.alert('Booking Failed', (err as Error).message);
    } finally {
      setSubmitting(false);
    }
  }

  async function cancelBooking() {
    if (!token || !activeBooking) return;
    await apiRequest(`/api/v1/bookings/${activeBooking.id}/cancel`, token, {
      method: 'POST',
      body: JSON.stringify({ reason: 'Customer cancelled' }),
    });
    setActiveBooking(null);
    setDriverLiveLoc(null);
  }

  function handleDeleteAccount() {
    if (!token) return;
    Alert.alert(
      'Delete Account Permanently?',
      'Your name, phone number, email, and saved push token will be permanently removed. This cannot be undone.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Delete Account',
          style: 'destructive',
          onPress: async () => {
            try {
              await apiRequest('/api/v1/auth/me', token, { method: 'DELETE' });
              await clearSession();
              setHistoryOpen(false);
              setActiveBooking(null);
              setToken(null);
              Alert.alert('Account Deleted', 'Your BookAWheel account and personal data have been deleted.');
            } catch (err) {
              Alert.alert('Could Not Delete', (err as Error).message);
            }
          },
        },
      ]
    );
  }

  // ==================== BIOMETRIC LOCK / LOGIN SCREEN ====================
  if (!token) {
    if (bootingSession) {
      return (
        <SafeAreaView style={styles.screen}>
          <StatusBar style="light" />
          <View style={styles.authWrap}>
            <View style={styles.authLogoRow}>
              <View style={styles.logoMark}>
                <Text style={styles.logoText}>BW</Text>
              </View>
              <Text style={styles.authBrand}>BOOKAWHEEL</Text>
            </View>
          </View>
        </SafeAreaView>
      );
    }

    if (savedSession) {
      return (
        <SafeAreaView style={styles.screen}>
          <StatusBar style="light" />
          <View style={styles.authWrap}>
            <View style={styles.authLogoRow}>
              <View style={styles.logoMark}>
                <Text style={styles.logoText}>BW</Text>
              </View>
              <View>
                <Text style={styles.authBrand}>BOOKAWHEEL</Text>
                <Text style={styles.authTagline}>Welcome back, {savedSession.name}</Text>
              </View>
            </View>

            <View style={[styles.card, { alignItems: 'center', paddingVertical: 26 }]}>
              <Ionicons name="finger-print" size={56} color="#f59e0b" />
              <Text style={[styles.sectionTitle, { marginTop: 8 }]}>App Locked</Text>
              <Text style={[styles.mutedText, { textAlign: 'center' }]}>
                Use your phone fingerprint, face unlock, or screen lock PIN to continue.
              </Text>
              <TouchableOpacity
                style={[styles.primaryBtn, { width: '100%', marginTop: 10 }]}
                onPress={unlockSavedSession}
              >
                <Text style={styles.primaryBtnText}>Unlock with Fingerprint / Phone Lock</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={styles.ghostBtn}
                onPress={async () => {
                  await clearSession();
                  setSavedSession(null);
                }}
              >
                <Text style={styles.ghostBtnText}>Switch Account / Sign In with PIN</Text>
              </TouchableOpacity>
            </View>
          </View>
        </SafeAreaView>
      );
    }

    return (
      <SafeAreaView style={styles.screen}>
        <StatusBar style="light" />
        <View style={styles.authWrap}>
          <View style={styles.authLogoRow}>
            <View style={styles.logoMark}>
              <Text style={styles.logoText}>BW</Text>
            </View>
            <View>
              <Text style={styles.authBrand}>BOOKAWHEEL</Text>
              <Text style={styles.authTagline}>Auto • Cab • Van • JCB • Tractor</Text>
            </View>
          </View>

          <View style={styles.card}>
            <Text style={styles.sectionTitle}>
              {authMode === 'login' ? 'Welcome Back' : 'Create Customer Account'}
            </Text>
            <Text style={styles.mutedText}>
              Transparent fares, live GPS &amp; 4-digit Start-Ride OTP
            </Text>

            {authMode === 'register' && (
              <TextInput
                style={styles.input}
                placeholder="Your Full Name"
                placeholderTextColor="#64748b"
                value={nameInput}
                onChangeText={setNameInput}
              />
            )}
            <TextInput
              style={styles.input}
              placeholder="10-Digit Mobile Number"
              placeholderTextColor="#64748b"
              value={phone}
              onChangeText={setPhone}
              keyboardType="phone-pad"
            />
            <TextInput
              style={styles.input}
              placeholder="4-Digit PIN"
              placeholderTextColor="#64748b"
              value={pin}
              onChangeText={setPin}
              secureTextEntry
            />

            <TouchableOpacity
              style={styles.primaryBtn}
              onPress={authMode === 'login' ? handleLogin : handleRegister}
            >
              <Text style={styles.primaryBtnText}>
                {authMode === 'login' ? 'Sign In' : 'Create Account'}
              </Text>
            </TouchableOpacity>

            <TouchableOpacity
              style={styles.ghostBtn}
              onPress={() => setAuthMode(authMode === 'login' ? 'register' : 'login')}
            >
              <Text style={styles.ghostBtnText}>
                {authMode === 'login'
                  ? 'New to BookAWheel? Register Free'
                  : 'Already have an account? Sign In'}
              </Text>
            </TouchableOpacity>

            {authMode === 'login' && (
              <TouchableOpacity
                style={styles.ghostBtn}
                onPress={() =>
                  Alert.alert(
                    'Forgot Your PIN?',
                    'Contact BookAWheel 24/7 Support to reset your PIN immediately.',
                    [
                      {
                        text: 'Email Support',
                        onPress: () =>
                          void Linking.openURL(
                            `mailto:support@bookawheel.com?subject=PIN%20Reset%20Request&body=Please%20reset%20my%20BookAWheel%20Customer%20PIN%20for%20mobile%20${encodeURIComponent(phone.trim() || 'my number')}`
                          ),
                      },
                      { text: 'Close', style: 'cancel' },
                    ]
                  )
                }
              >
                <Text style={[styles.mutedText, { textDecorationLine: 'underline' }]}>
                  Forgot PIN? Get instant help
                </Text>
              </TouchableOpacity>
            )}
          </View>
        </View>
      </SafeAreaView>
    );
  }

  // ==================== MAIN APP SCREEN ====================
  return (
    <SafeAreaView style={styles.screen}>
      <StatusBar style="light" />

      {/* FIXED TOP BRAND HEADER (ANDROID SAFE-AREA AWARE) */}
      <View style={styles.topHeader}>
        <View style={styles.headerLeft}>
          <View style={styles.logoMarkSm}>
            <Text style={styles.logoTextSm}>BW</Text>
          </View>
          <View style={{ flex: 1, minWidth: 0 }}>
            <Text style={styles.headerBrand} numberOfLines={1}>
              BookAWheel
            </Text>
            <Text style={styles.headerGreeting} numberOfLines={1}>
              Hi, {customerName}
            </Text>
          </View>
        </View>

        <View style={styles.headerRight}>
          <TouchableOpacity
            style={styles.gpsPill}
            onPress={() => detectCurrentLocation(token)}
            disabled={locLoading}
          >
            <Ionicons name="location" size={12} color="#34d399" />
            <Text style={styles.gpsPillText} numberOfLines={1}>
              {locLoading ? 'GPS…' : getShortTown(pickupAddress)}
            </Text>
          </TouchableOpacity>

          <TouchableOpacity
            style={styles.iconBtn}
            onPress={() => setHistoryOpen(true)}
            accessibilityLabel="Ride History"
          >
            <Ionicons name="receipt-outline" size={18} color="#e2e8f0" />
          </TouchableOpacity>

          <TouchableOpacity
            style={styles.iconBtn}
            onPress={() => setProfileOpen(true)}
            accessibilityLabel="My Profile"
          >
            <Ionicons
              name={updateInfo?.hasUpdate ? 'person-circle' : 'person-circle-outline'}
              size={20}
              color={updateInfo?.hasUpdate ? '#fbbf24' : '#e2e8f0'}
            />
          </TouchableOpacity>
        </View>
      </View>

      {/* AUTO-UPDATE BANNER (SHOWN AUTOMATICALLY WHEN NEW APK BUILD IS AVAILABLE) */}
      {updateInfo?.hasUpdate && (
        <TouchableOpacity
          style={styles.updateBanner}
          onPress={() => void downloadAppUpdate(updateInfo.downloadUrl)}
        >
          <Ionicons name="arrow-up-circle" size={18} color="#020617" />
          <Text style={styles.updateBannerText}>
            New Update v{updateInfo.latestVersion} Ready — Tap to Auto-Download &amp; Upgrade
          </Text>
        </TouchableOpacity>
      )}

      <ScrollView
        style={{ flex: 1 }}
        contentContainerStyle={styles.scrollContent}
        keyboardShouldPersistTaps="handled"
      >
        {/* ACTIVE BOOKING TRACKING VIEW */}
        {activeBooking ? (
          <View style={[styles.card, { borderColor: '#f59e0b', borderWidth: 1.5 }]}>
            <View style={styles.rowBetween}>
              <Text style={styles.sectionTitle}>{activeBooking.categoryName}</Text>
              <View style={styles.statusChip}>
                <Text style={styles.statusChipText}>{activeBooking.status}</Text>
              </View>
            </View>

            {activeBooking.isScheduled && activeBooking.scheduledAt && (
              <View style={styles.scheduleBadge}>
                <Ionicons name="calendar" size={14} color="#fbbf24" />
                <Text style={styles.scheduleBadgeText}>
                  Scheduled: {new Date(activeBooking.scheduledAt).toLocaleString()}
                </Text>
              </View>
            )}

            {activeBooking.startOtp &&
              ['SEARCHING', 'SCHEDULED', 'DRIVER_ASSIGNED', 'DRIVER_ARRIVED'].includes(
                activeBooking.status
              ) && (
                <View style={styles.otpBanner}>
                  <Text style={styles.otpLabel}>
                    START-RIDE OTP (Share verbally with driver at pickup)
                  </Text>
                  <Text style={styles.otpCode}>{activeBooking.startOtp}</Text>
                </View>
              )}

            <View style={styles.routeSummary}>
              <Text style={styles.meta}>📍 Pickup / Site: {activeBooking.pickupAddress}</Text>
              {activeBooking.dropAddress && (
                <Text style={styles.meta}>🏁 Drop: {activeBooking.dropAddress}</Text>
              )}
              {activeBooking.workNotes && (
                <Text style={styles.meta}>📝 {activeBooking.workNotes}</Text>
              )}
              {activeBooking.driverName && (
                <Text style={[styles.meta, { color: '#f8fafc', fontWeight: '700' }]}>
                  Driver: {activeBooking.driverName} ({activeBooking.driverPhone}) •{' '}
                  {activeBooking.vehicleRegNumber}
                </Text>
              )}
            </View>

            <View style={styles.liveBox}>
              <Text style={styles.liveTitle}>Live Vehicle GPS Tracking</Text>
              <Text style={styles.meta}>
                {driverLiveLoc
                  ? `Driver GPS: ${driverLiveLoc.lat.toFixed(5)}, ${driverLiveLoc.lng.toFixed(5)} (${driverLiveLoc.speed.toFixed(1)} m/s)`
                  : activeBooking.status === 'SCHEDULED'
                    ? 'Pre-booking confirmed • Driver will be assigned before your scheduled time.'
                    : activeBooking.status === 'SEARCHING'
                      ? 'Searching nearby verified drivers...'
                      : 'Waiting for driver GPS update...'}
              </Text>
            </View>

            <Text style={styles.fareHero}>
              {activeBooking.finalFare
                ? `Final Fare: ₹${activeBooking.finalFare}`
                : `Estimated Fare: ₹${activeBooking.estimatedFare}`}
            </Text>

            {['SEARCHING', 'SCHEDULED', 'DRIVER_ASSIGNED', 'DRIVER_ARRIVED'].includes(
              activeBooking.status
            ) && (
              <View style={{ gap: 8 }}>
                {activeBooking.isScheduled &&
                  ['SCHEDULED', 'DRIVER_ASSIGNED'].includes(activeBooking.status) && (
                    <TouchableOpacity
                      style={styles.secondaryBtn}
                      onPress={() => {
                        setActiveBooking(null);
                        setDriverLiveLoc(null);
                      }}
                    >
                      <Text style={styles.secondaryBtnText}>Book Another Ride Now</Text>
                    </TouchableOpacity>
                  )}
                <TouchableOpacity style={styles.dangerBtn} onPress={cancelBooking}>
                  <Text style={styles.dangerBtnText}>Cancel Booking</Text>
                </TouchableOpacity>
              </View>
            )}

            {['EXPIRED', 'CANCELLED_BY_CUSTOMER', 'CANCELLED_BY_DRIVER'].includes(
              activeBooking.status
            ) && (
              <View style={{ gap: 10 }}>
                <Text style={[styles.meta, { color: '#fbbf24', textAlign: 'center', fontWeight: '700' }]}>
                  {activeBooking.status === 'EXPIRED'
                    ? 'No driver found within 15 minutes — this booking has expired.'
                    : 'This booking was cancelled.'}
                </Text>
                <TouchableOpacity
                  style={styles.primaryBtn}
                  onPress={() => {
                    setActiveBooking(null);
                    setDriverLiveLoc(null);
                  }}
                >
                  <Text style={styles.primaryBtnText}>Book Again</Text>
                </TouchableOpacity>
              </View>
            )}

            {['COMPLETED', 'PAID'].includes(activeBooking.status) && (
              <>
                {activeBooking.ratingScore || ratedBookingIds[activeBooking.id] ? (
                  <View style={styles.ratingDoneBox}>
                    <Ionicons name="star" size={18} color="#fbbf24" />
                    <Text style={styles.ratingDoneText}>
                      You rated {activeBooking.driverName || 'your driver'}{' '}
                      {activeBooking.ratingScore || ratedBookingIds[activeBooking.id]}/5 ⭐
                    </Text>
                  </View>
                ) : (
                  <View style={styles.ratingCard}>
                    <Text style={styles.sectionTitle}>
                      Rate {activeBooking.driverName || 'Your Driver'}
                    </Text>
                    <Text style={styles.mutedText}>
                      How was your ride? Your feedback helps keep BookAWheel drivers 5-star.
                    </Text>
                    <View style={styles.starRow}>
                      {[1, 2, 3, 4, 5].map((star) => (
                        <TouchableOpacity
                          key={star}
                          onPress={() => setRatingScore(star)}
                          style={{ padding: 4 }}
                        >
                          <Ionicons
                            name={star <= ratingScore ? 'star' : 'star-outline'}
                            size={34}
                            color={star <= ratingScore ? '#f59e0b' : '#475569'}
                          />
                        </TouchableOpacity>
                      ))}
                    </View>
                    <View style={styles.chipRow}>
                      {RATING_TAGS.map((tag) => {
                        const active = ratingTags.includes(tag);
                        return (
                          <TouchableOpacity
                            key={tag}
                            style={[styles.miniChip, active && styles.miniChipActive]}
                            onPress={() =>
                              setRatingTags((prev) =>
                                prev.includes(tag) ? prev.filter((t) => t !== tag) : [...prev, tag]
                              )
                            }
                          >
                            <Text
                              style={[styles.miniChipText, active && styles.miniChipTextActive]}
                            >
                              {tag}
                            </Text>
                          </TouchableOpacity>
                        );
                      })}
                    </View>
                    <TextInput
                      style={styles.input}
                      placeholder="Optional feedback for driver..."
                      placeholderTextColor="#64748b"
                      value={ratingComment}
                      onChangeText={setRatingComment}
                    />
                    <TouchableOpacity
                      style={[styles.primaryBtn, ratingScore === 0 && { opacity: 0.55 }]}
                      onPress={() => void handleSubmitRating(activeBooking.id)}
                      disabled={ratingSubmitting}
                    >
                      <Text style={styles.primaryBtnText}>
                        {ratingSubmitting ? 'Submitting…' : 'Submit Driver Rating'}
                      </Text>
                    </TouchableOpacity>
                  </View>
                )}

                <TouchableOpacity
                  style={styles.secondaryBtn}
                  onPress={() => {
                    setActiveBooking(null);
                    setDriverLiveLoc(null);
                    setRatingScore(0);
                    setRatingTags([]);
                    setRatingComment('');
                  }}
                >
                  <Text style={styles.secondaryBtnText}>Book Another Vehicle</Text>
                </TouchableOpacity>
              </>
            )}
          </View>
        ) : (
          <>
            {/* PRE-BOOK MODE: PASSENGER / NON-PASSENGER TOGGLE + DATE & TIME PICKER */}
            {isPrebookMode && (
              <View style={styles.card}>
                <View style={styles.rowBetween}>
                  <Text style={styles.sectionTitle}>Schedule Pre-Booking</Text>
                  <View style={styles.amberPill}>
                    <Ionicons name="alarm-outline" size={12} color="#fbbf24" />
                    <Text style={styles.amberPillText}>30-min reminder</Text>
                  </View>
                </View>

                <View style={styles.segmentWrap}>
                  <TouchableOpacity
                    style={[
                      styles.segmentBtn,
                      prebookGroup === 'PASSENGER' && styles.segmentBtnActive,
                    ]}
                    onPress={() => setPrebookGroup('PASSENGER')}
                  >
                    <Ionicons
                      name="car-sport"
                      size={15}
                      color={prebookGroup === 'PASSENGER' ? '#020617' : '#94a3b8'}
                    />
                    <Text
                      style={[
                        styles.segmentText,
                        prebookGroup === 'PASSENGER' && styles.segmentTextActive,
                      ]}
                    >
                      Passenger
                    </Text>
                  </TouchableOpacity>

                  <TouchableOpacity
                    style={[
                      styles.segmentBtn,
                      prebookGroup === 'NON_PASSENGER' && styles.segmentBtnActive,
                    ]}
                    onPress={() => setPrebookGroup('NON_PASSENGER')}
                  >
                    <Ionicons
                      name="construct"
                      size={15}
                      color={prebookGroup === 'NON_PASSENGER' ? '#020617' : '#94a3b8'}
                    />
                    <Text
                      style={[
                        styles.segmentText,
                        prebookGroup === 'NON_PASSENGER' && styles.segmentTextActive,
                      ]}
                    >
                      Non-Passenger
                    </Text>
                  </TouchableOpacity>
                </View>

                <Text style={styles.fieldLabel}>Select Date</Text>
                <View style={styles.chipRow}>
                  {SCHEDULE_DAYS.map((d, idx) => (
                    <TouchableOpacity
                      key={d.label}
                      style={[styles.miniChip, scheduleDayIdx === idx && styles.miniChipActive]}
                      onPress={() => setScheduleDayIdx(idx)}
                    >
                      <Text
                        style={[
                          styles.miniChipText,
                          scheduleDayIdx === idx && styles.miniChipTextActive,
                        ]}
                      >
                        {d.label}
                      </Text>
                    </TouchableOpacity>
                  ))}
                </View>

                <Text style={styles.fieldLabel}>Select Pickup / Start Time</Text>
                <View style={styles.chipRow}>
                  {SCHEDULE_TIMES.map((t, idx) => (
                    <TouchableOpacity
                      key={t.label}
                      style={[styles.miniChip, scheduleTimeIdx === idx && styles.miniChipActive]}
                      onPress={() => setScheduleTimeIdx(idx)}
                    >
                      <Text
                        style={[
                          styles.miniChipText,
                          scheduleTimeIdx === idx && styles.miniChipTextActive,
                        ]}
                      >
                        {t.label}
                      </Text>
                    </TouchableOpacity>
                  ))}
                </View>
              </View>
            )}

            {/* FILTERED VEHICLE PICKER (PASSENGER ONLY OR NON-PASSENGER ONLY) */}
            <View style={styles.sectionHeaderRow}>
              <Text style={styles.sectionLabel}>
                {currentGroup === 'PASSENGER'
                  ? 'PASSENGER VEHICLES'
                  : 'NON-PASSENGER • HEAVY & SITE WORK'}
              </Text>
              <Text style={styles.sectionHint}>{filteredCategories.length} options</Text>
            </View>

            <View style={styles.vehicleGrid}>
              {filteredCategories.map((cat) => {
                const active = selectedCat?.id === cat.id;
                const slug = String(cat.slug || '').toLowerCase();
                return (
                  <TouchableOpacity
                    key={cat.id}
                    onPress={() => {
                      setSelectedCat(cat);
                      setEstimate(null);
                    }}
                    style={[styles.vehicleCard, active && styles.vehicleCardActive]}
                  >
                    <View style={[styles.vehicleIconBox, active && styles.vehicleIconBoxActive]}>
                      <MaterialCommunityIcons
                        name={getVehicleIcon(slug)}
                        size={24}
                        color={active ? '#020617' : '#fbbf24'}
                      />
                    </View>
                    <Text style={[styles.vehicleName, active && { color: '#fef3c7' }]} numberOfLines={1}>
                      {cat.name}
                    </Text>
                    <Text style={styles.vehicleRate}>
                      {cat.bookingMode === 'HOURLY_SITE'
                        ? `₹${cat.perHourRate}/hr`
                        : `From ₹${cat.baseFare}`}
                    </Text>
                  </TouchableOpacity>
                );
              })}
            </View>

            {/* EXPANDED CAB SEAT & TIER SELECTOR (ONLY WHEN CAB IS SELECTED) */}
            {isCabSelected && (
              <View style={styles.card}>
                <View style={styles.rowBetween}>
                  <Text style={styles.sectionTitle}>Choose Cab Type &amp; Seats</Text>
                  <Text style={styles.amberTiny}>AC Verified</Text>
                </View>

                {CAB_TIERS.map((tier) => {
                  const active = selectedCabTier.id === tier.id;
                  const tierEst =
                    estimate?.tierFares?.[tier.id] !== undefined
                      ? Number(estimate.tierFares[tier.id])
                      : null;
                  return (
                    <TouchableOpacity
                      key={tier.id}
                      style={[styles.cabRow, active && styles.cabRowActive]}
                      onPress={() => setSelectedCabTier(tier)}
                    >
                      <View style={styles.cabIconWrap}>
                        <Ionicons
                          name={tier.icon}
                          size={22}
                          color={active ? '#fbbf24' : '#94a3b8'}
                        />
                      </View>
                      <View style={{ flex: 1 }}>
                        <View style={styles.cabTitleRow}>
                          <Text style={styles.cabName}>{tier.name}</Text>
                          <View style={styles.seatBadge}>
                            <Ionicons name="people" size={11} color="#cbd5e1" />
                            <Text style={styles.seatBadgeText}>{tier.seats}</Text>
                          </View>
                        </View>
                        <Text style={styles.cabDesc}>{tier.desc}</Text>
                      </View>
                      <View style={{ alignItems: 'flex-end' }}>
                        <Text style={styles.cabPrice}>
                          {tierEst ? `₹${tierEst}` : tier.baseHint.split('•')[0].trim()}
                        </Text>
                        <Text style={styles.cabSubPrice}>{tier.badge}</Text>
                      </View>
                    </TouchableOpacity>
                  );
                })}
              </View>
            )}

            {/* ROUTE / WORK-SITE LOCATION CARD */}
            <View style={styles.card}>
              <View style={styles.rowBetween}>
                <Text style={styles.sectionTitle}>
                  {isActingDriver
                    ? 'Acting Driver Pickup & Hours'
                    : isHourlyMode
                      ? 'Work-Site Details'
                      : 'Pickup & Drop Location'}
                </Text>
                <TouchableOpacity
                  style={styles.locateBtn}
                  onPress={() => detectCurrentLocation(token)}
                  disabled={locLoading}
                >
                  <Ionicons name="locate" size={14} color="#fbbf24" />
                  <Text style={styles.locateBtnText}>
                    {locLoading ? 'Locating…' : 'Use Current GPS'}
                  </Text>
                </TouchableOpacity>
              </View>

              {!!locStatus && <Text style={styles.locStatusText}>{locStatus}</Text>}

              <View style={styles.inputRow}>
                <View style={[styles.dot, { backgroundColor: '#10b981' }]} />
                <TextInput
                  style={styles.routeInput}
                  placeholder={
                    isActingDriver
                      ? 'From: Where should driver meet your car?'
                      : isHourlyMode
                        ? 'From: Search Work-Site Address'
                        : 'From: Search Pickup Address'
                  }
                  placeholderTextColor="#64748b"
                  value={pickupAddress}
                  onFocus={() => setActiveLocField('pickup')}
                  onChangeText={(txt) => searchPlaces(txt, 'pickup')}
                />
                {pickupAddress.length > 0 && (
                  <TouchableOpacity
                    style={styles.clearInputBtn}
                    accessibilityLabel="Clear From Address"
                    onPress={() => {
                      setPickupAddress('');
                      setPickupCoords(null);
                      setPickupSuggestions([]);
                      setEstimate(null);
                      setActiveLocField('pickup');
                    }}
                  >
                    <Ionicons name="close" size={14} color="#cbd5e1" />
                  </TouchableOpacity>
                )}
              </View>

              {pickupSuggestions.map((s, idx) => (
                <TouchableOpacity
                  key={`p-${idx}`}
                  style={styles.suggestionRow}
                  onPress={async () => {
                    applyPlaceToField({ address: s.displayName, lat: s.lat, lng: s.lng }, 'pickup');
                    setRecentPlaces(
                      await recordRecentPlace({ address: s.displayName, lat: s.lat, lng: s.lng })
                    );
                  }}
                >
                  <Ionicons name="location-outline" size={14} color="#fbbf24" />
                  <Text style={styles.suggestionText} numberOfLines={2}>
                    {s.displayName}
                  </Text>
                </TouchableOpacity>
              ))}

              {isHourlyMode ? (
                <>
                  {isActingDriver && (
                    <>
                      <Text style={styles.fieldLabel}>Your Vehicle Type</Text>
                      <View style={styles.chipRow}>
                        {CUSTOMER_VEHICLE_TYPES.map((vt) => (
                          <TouchableOpacity
                            key={vt}
                            style={[styles.miniChip, actingVehicleType === vt && styles.miniChipActive]}
                            onPress={() => setActingVehicleType(vt)}
                          >
                            <Text
                              style={[
                                styles.miniChipText,
                                actingVehicleType === vt && styles.miniChipTextActive,
                              ]}
                            >
                              {vt}
                            </Text>
                          </TouchableOpacity>
                        ))}
                      </View>
                    </>
                  )}
                  <Text style={styles.fieldLabel}>
                    {isActingDriver ? 'Driver Duration (Hours)' : 'Estimated Work Duration (Hours)'}
                  </Text>
                  <View style={styles.chipRow}>
                    {(isActingDriver ? ACTING_HOUR_PRESETS : HOUR_PRESETS).map((h) => (
                      <TouchableOpacity
                        key={h}
                        style={[styles.miniChip, estimatedHours === h && styles.miniChipActive]}
                        onPress={() => {
                          setEstimatedHours(h);
                          setEstimate(null);
                        }}
                      >
                        <Text
                          style={[
                            styles.miniChipText,
                            estimatedHours === h && styles.miniChipTextActive,
                          ]}
                        >
                          {h} {h === '1' ? 'hr' : 'hrs'}
                        </Text>
                      </TouchableOpacity>
                    ))}
                  </View>
                  <TextInput
                    style={[styles.input, { marginTop: 10 }]}
                    placeholder={
                      isActingDriver
                        ? 'Trip Notes (e.g. Outstation to Madurai, Return same day)'
                        : 'Work Notes (e.g. Foundation digging, plot clearing)'
                    }
                    placeholderTextColor="#64748b"
                    value={workNotes}
                    onChangeText={setWorkNotes}
                  />
                </>
              ) : (
                <>
                  <View style={styles.inputRow}>
                    <View style={[styles.dot, { backgroundColor: '#f59e0b' }]} />
                    <TextInput
                      style={styles.routeInput}
                      placeholder="To: Search Drop Address (e.g. Vallioor Bus Stand)"
                      placeholderTextColor="#64748b"
                      value={dropAddress}
                      onFocus={() => setActiveLocField('drop')}
                      onChangeText={(txt) => searchPlaces(txt, 'drop')}
                    />
                    {dropAddress.length > 0 && (
                      <TouchableOpacity
                        style={styles.clearInputBtn}
                        accessibilityLabel="Clear To Address"
                        onPress={() => {
                          setDropAddress('');
                          setDropCoords(null);
                          setDropSuggestions([]);
                          setEstimate(null);
                          setActiveLocField('drop');
                        }}
                      >
                        <Ionicons name="close" size={14} color="#cbd5e1" />
                      </TouchableOpacity>
                    )}
                  </View>

                  {dropSuggestions.map((s, idx) => (
                    <TouchableOpacity
                      key={`d-${idx}`}
                      style={styles.suggestionRow}
                      onPress={async () => {
                        applyPlaceToField({ address: s.displayName, lat: s.lat, lng: s.lng }, 'drop');
                        setRecentPlaces(
                          await recordRecentPlace({ address: s.displayName, lat: s.lat, lng: s.lng })
                        );
                      }}
                    >
                      <Ionicons name="flag-outline" size={14} color="#34d399" />
                      <Text style={styles.suggestionText} numberOfLines={2}>
                        {s.displayName}
                      </Text>
                    </TouchableOpacity>
                  ))}
                </>
              )}

              {/* SAVED PLACES & RECENT PLACES (1-TAP FILL FOR PICKUP OR DROP) */}
              <View style={styles.placesBox}>
                <View style={styles.rowBetween}>
                  <Text style={styles.placesHeader}>
                    Saved Places (tap to set {isHourlyMode || activeLocField === 'pickup' ? 'From' : 'Drop'})
                  </Text>
                  <TouchableOpacity
                    onPress={() =>
                      setActiveLocField((f) => (f === 'pickup' ? 'drop' : 'pickup'))
                    }
                  >
                    <Text style={styles.amberTiny}>
                      Target: {isHourlyMode || activeLocField === 'pickup' ? 'From' : 'Drop'} ⇄
                    </Text>
                  </TouchableOpacity>
                </View>

                <ScrollView horizontal showsHorizontalScrollIndicator={false}>
                  <View style={{ flexDirection: 'row', gap: 8, paddingVertical: 2 }}>
                    {savedPlaces.map((sp) => (
                      <TouchableOpacity
                        key={sp.id}
                        style={[styles.savedChip, styles.savedChipFilled]}
                        onPress={() =>
                          applyPlaceToField(sp, isHourlyMode ? 'pickup' : activeLocField)
                        }
                      >
                        <Ionicons name={sp.icon || 'location-outline'} size={13} color="#fbbf24" />
                        <Text style={[styles.savedChipText, { color: '#fef3c7' }]}>{sp.label}</Text>
                      </TouchableOpacity>
                    ))}
                    <TouchableOpacity style={styles.savedChip} onPress={openAddPlaceModal}>
                      <Ionicons name="add-circle-outline" size={14} color="#fbbf24" />
                      <Text style={[styles.savedChipText, { color: '#fbbf24' }]}>Add Place</Text>
                    </TouchableOpacity>
                  </View>
                </ScrollView>

                {recentPlaces.length > 0 && (
                  <>
                    <Text style={[styles.placesHeader, { marginTop: 6 }]}>Recent Places</Text>
                    <ScrollView horizontal showsHorizontalScrollIndicator={false}>
                      {recentPlaces.map((rp, i) => (
                        <TouchableOpacity
                          key={`rp-${i}`}
                          style={styles.recentChip}
                          onPress={() =>
                            applyPlaceToField(rp, isHourlyMode ? 'pickup' : activeLocField)
                          }
                        >
                          <Ionicons name="time-outline" size={12} color="#94a3b8" />
                          <Text style={styles.recentChipText} numberOfLines={1}>
                            {rp.address.split(',')[0]}
                          </Text>
                        </TouchableOpacity>
                      ))}
                    </ScrollView>
                  </>
                )}
              </View>

              {/* PAYMENT METHOD TOGGLE */}
              <View style={styles.payRow}>
                <Text style={styles.payLabel}>Payment:</Text>
                {(['CASH', 'UPI'] as const).map((pm) => (
                  <TouchableOpacity
                    key={pm}
                    style={[styles.payChip, paymentMethod === pm && styles.payChipActive]}
                    onPress={() => setPaymentMethod(pm)}
                  >
                    <Text
                      style={[styles.payChipText, paymentMethod === pm && styles.payChipTextActive]}
                    >
                      {pm === 'CASH' ? 'Cash' : 'UPI Direct'}
                    </Text>
                  </TouchableOpacity>
                ))}
              </View>

              {estimate && (
                <View style={styles.estimateBox}>
                  <View style={styles.rowBetween}>
                    <Text style={styles.fareHero}>Est. ₹{displayedFare}</Text>
                    <Text style={styles.amberTiny}>
                      {isCabSelected ? `${selectedCabTier.name} • ${selectedCabTier.seats}` : selectedCat?.name}
                    </Text>
                  </View>
                  <Text style={styles.meta}>
                    {estimate.bookingMode === 'HOURLY_SITE'
                      ? `Live start/pause work timer • ${estimate.nearbyDriversCount} nearby operators`
                      : `${estimate.distanceKm} km (~${estimate.durationMin} min) • ${estimate.nearbyDriversCount} nearby drivers`}
                  </Text>
                </View>
              )}

              <View style={styles.ctaRow}>
                <TouchableOpacity style={[styles.secondaryBtn, { flex: 1 }]} onPress={fetchEstimate}>
                  <Text style={styles.secondaryBtnText}>Check Fare</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={[styles.primaryBtn, { flex: 1.4 }]}
                  onPress={createBooking}
                  disabled={submitting}
                >
                  <Text style={styles.primaryBtnText}>
                    {submitting
                      ? 'Booking…'
                      : isPrebookMode
                        ? 'Schedule Pre-Book'
                        : displayedFare
                          ? `Book • ₹${displayedFare}`
                          : 'Book Now'}
                  </Text>
                </TouchableOpacity>
              </View>
            </View>
          </>
        )}
      </ScrollView>

      {/* 3-TAB BOTTOM NAVIGATION BAR WITH CRISP LOGOS/ICONS */}
      <View style={styles.bottomNav}>
        <TouchableOpacity
          style={[styles.navItem, activeTab === 'PASSENGER' && styles.navItemActive]}
          onPress={() => setActiveTab('PASSENGER')}
        >
          <Ionicons
            name={activeTab === 'PASSENGER' ? 'car-sport' : 'car-sport-outline'}
            size={22}
            color={activeTab === 'PASSENGER' ? '#f59e0b' : '#94a3b8'}
          />
          <Text style={[styles.navLabel, activeTab === 'PASSENGER' && styles.navLabelActive]}>
            Passenger
          </Text>
        </TouchableOpacity>

        <TouchableOpacity
          style={[styles.navItem, activeTab === 'NON_PASSENGER' && styles.navItemActive]}
          onPress={() => setActiveTab('NON_PASSENGER')}
        >
          <Ionicons
            name={activeTab === 'NON_PASSENGER' ? 'construct' : 'construct-outline'}
            size={22}
            color={activeTab === 'NON_PASSENGER' ? '#f59e0b' : '#94a3b8'}
          />
          <Text style={[styles.navLabel, activeTab === 'NON_PASSENGER' && styles.navLabelActive]}>
            Non-Passenger
          </Text>
        </TouchableOpacity>

        <TouchableOpacity
          style={[styles.navItem, activeTab === 'PREBOOK' && styles.navItemActive]}
          onPress={() => setActiveTab('PREBOOK')}
        >
          <Ionicons
            name={activeTab === 'PREBOOK' ? 'calendar' : 'calendar-outline'}
            size={22}
            color={activeTab === 'PREBOOK' ? '#f59e0b' : '#94a3b8'}
          />
          <Text style={[styles.navLabel, activeTab === 'PREBOOK' && styles.navLabelActive]}>
            Pre-Book
          </Text>
        </TouchableOpacity>
      </View>

      {/* CUSTOMER PROFILE MODAL */}
      <Modal
        visible={profileOpen}
        animationType="slide"
        transparent
        onRequestClose={() => setProfileOpen(false)}
      >
        <View style={styles.modalOverlay}>
          <View style={styles.modalSheet}>
            <View style={styles.rowBetween}>
              <Text style={styles.sectionTitle}>My Profile</Text>
              <TouchableOpacity onPress={() => setProfileOpen(false)}>
                <Ionicons name="close-circle" size={26} color="#94a3b8" />
              </TouchableOpacity>
            </View>

            <View style={styles.profileHeaderCard}>
              <View style={styles.profileAvatar}>
                <Text style={styles.profileAvatarText}>
                  {(customerName || 'C').slice(0, 2).toUpperCase()}
                </Text>
              </View>
              <View style={{ flex: 1 }}>
                <Text style={styles.profileName}>{customerName || 'BookAWheel Customer'}</Text>
                <Text style={styles.meta}>📱 {customerPhone || 'Verified Mobile Account'}</Text>
                <Text style={styles.amberTiny}>Total Rides: {history.length}</Text>
              </View>
            </View>

            <Text style={[styles.fieldLabel, { marginTop: 12 }]}>
              Saved Places ({savedPlaces.length})
            </Text>
            {savedPlaces.length === 0 ? (
              <Text style={[styles.mutedText, { marginTop: 4 }]}>
                No saved places yet. Tap "+ Add Place" on the booking screen to save unlimited locations.
              </Text>
            ) : (
              <ScrollView style={{ maxHeight: 200 }}>
                {savedPlaces.map((sp) => (
                  <View key={sp.id} style={styles.profilePlaceRow}>
                    <Ionicons name={sp.icon || 'location-outline'} size={16} color="#fbbf24" />
                    <View style={{ flex: 1 }}>
                      <Text style={styles.historyTitle}>{sp.label}</Text>
                      <Text style={styles.meta} numberOfLines={1}>
                        {sp.address}
                      </Text>
                    </View>
                    <TouchableOpacity
                      onPress={async () => setSavedPlaces(await removeSavedPlace(sp.id))}
                    >
                      <Ionicons name="trash-outline" size={18} color="#f87171" />
                    </TouchableOpacity>
                  </View>
                ))}
              </ScrollView>
            )}

            <View style={{ gap: 10, marginTop: 16 }}>
              <TouchableOpacity
                style={styles.secondaryBtn}
                onPress={() => {
                  setProfileOpen(false);
                  void handleManualUpdateCheck();
                }}
              >
                <Text style={styles.secondaryBtnText}>
                  Check for App Update (Build #{CURRENT_BUILD_NUMBER || 'Dev'})
                </Text>
              </TouchableOpacity>

              <TouchableOpacity
                style={styles.secondaryBtn}
                onPress={async () => {
                  await clearSession();
                  setProfileOpen(false);
                  setSavedSession(null);
                  setToken(null);
                  setActiveBooking(null);
                  setEstimate(null);
                }}
              >
                <Text style={[styles.secondaryBtnText, { color: '#fbbf24' }]}>Sign Out</Text>
              </TouchableOpacity>

              <TouchableOpacity
                style={styles.dangerBtn}
                onPress={() => {
                  setProfileOpen(false);
                  handleDeleteAccount();
                }}
              >
                <Text style={styles.dangerBtnText}>Delete My Account &amp; Data</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>

      {/* RIDE HISTORY MODAL */}
      <Modal
        visible={historyOpen}
        animationType="slide"
        transparent
        onRequestClose={() => setHistoryOpen(false)}
      >
        <View style={styles.modalOverlay}>
          <View style={styles.modalSheet}>
            <View style={styles.rowBetween}>
              <Text style={styles.sectionTitle}>Ride History ({history.length})</Text>
              <TouchableOpacity onPress={() => setHistoryOpen(false)}>
                <Ionicons name="close-circle" size={26} color="#94a3b8" />
              </TouchableOpacity>
            </View>
            {/* AUTO-UPDATE BANNER (SHOWN AUTOMATICALLY WHEN NEW APK BUILD IS AVAILABLE) */}
      {updateInfo?.hasUpdate && (
        <TouchableOpacity
          style={styles.updateBanner}
          onPress={() => void downloadAppUpdate(updateInfo.downloadUrl)}
        >
          <Ionicons name="arrow-up-circle" size={18} color="#020617" />
          <Text style={styles.updateBannerText}>
            New Update v{updateInfo.latestVersion} Ready — Tap to Auto-Download &amp; Upgrade
          </Text>
        </TouchableOpacity>
      )}

      <ScrollView style={{ maxHeight: 420, marginTop: 10 }}>
              {history.length === 0 ? (
                <Text style={styles.meta}>No past bookings yet.</Text>
              ) : (
                history.map((b) => {
                  const canReopen = [
                    'SCHEDULED',
                    'SEARCHING',
                    'DRIVER_ASSIGNED',
                    'DRIVER_ARRIVED',
                    'IN_PROGRESS',
                    'PAUSED',
                  ].includes(b.status);
                  return (
                    <TouchableOpacity
                      key={b.id}
                      style={styles.historyItem}
                      disabled={!canReopen}
                      onPress={() => {
                        setActiveBooking(b);
                        socketRef.current?.emit('booking:join', b.id);
                        setHistoryOpen(false);
                      }}
                    >
                      <View style={styles.rowBetween}>
                        <Text style={styles.historyTitle}>
                          {b.categoryName} • {b.status}
                        </Text>
                        <Text style={styles.historyFare}>₹{b.finalFare ?? b.estimatedFare}</Text>
                      </View>
                      {b.isScheduled && b.scheduledAt && (
                        <Text style={styles.amberTiny}>
                          🗓 {new Date(b.scheduledAt).toLocaleString()}
                        </Text>
                      )}
                      <Text style={styles.meta}>From: {b.pickupAddress}</Text>
                      {b.dropAddress && <Text style={styles.meta}>To: {b.dropAddress}</Text>}
                      {b.workNotes && <Text style={styles.meta}>{b.workNotes}</Text>}
                      {canReopen && (
                        <Text style={[styles.amberTiny, { marginTop: 4 }]}>
                          Tap to view OTP / Manage booking →
                        </Text>
                      )}
                      {b.ratingScore ? (
                        <Text style={[styles.amberTiny, { marginTop: 4 }]}>
                          ⭐ Rated {b.ratingScore}/5{b.ratingComment ? ` • ${b.ratingComment}` : ''}
                        </Text>
                      ) : null}
                    </TouchableOpacity>
                  );
                })
              )}
            </ScrollView>

            <TouchableOpacity
              style={[styles.dangerBtn, { marginTop: 14 }]}
              onPress={handleDeleteAccount}
            >
              <Text style={styles.dangerBtnText}>Delete My Account &amp; Data</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>

      {/* ADD NEW SAVED PLACE MODAL (UNLIMITED PLACES) */}
      <Modal
        visible={addPlaceModalOpen}
        animationType="slide"
        transparent
        onRequestClose={() => setAddPlaceModalOpen(false)}
      >
        <View style={styles.modalOverlay}>
          <View style={styles.modalSheet}>
            <View style={styles.rowBetween}>
              <Text style={styles.sectionTitle}>Add Saved Place</Text>
              <TouchableOpacity onPress={() => setAddPlaceModalOpen(false)}>
                <Ionicons name="close-circle" size={26} color="#94a3b8" />
              </TouchableOpacity>
            </View>

            {!isHourlyMode && (
              <>
                <Text style={[styles.fieldLabel, { marginTop: 12 }]}>Save Address From</Text>
                <View style={styles.segmentWrap}>
                  <TouchableOpacity
                    style={[
                      styles.segmentBtn,
                      newPlaceSource === 'pickup' && styles.segmentBtnActive,
                    ]}
                    onPress={() => setNewPlaceSource('pickup')}
                  >
                    <Text
                      style={[
                        styles.segmentText,
                        newPlaceSource === 'pickup' && styles.segmentTextActive,
                      ]}
                    >
                      From (Pickup)
                    </Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    style={[
                      styles.segmentBtn,
                      newPlaceSource === 'drop' && styles.segmentBtnActive,
                    ]}
                    onPress={() => setNewPlaceSource('drop')}
                  >
                    <Text
                      style={[
                        styles.segmentText,
                        newPlaceSource === 'drop' && styles.segmentTextActive,
                      ]}
                    >
                      To (Drop)
                    </Text>
                  </TouchableOpacity>
                </View>
              </>
            )}

            <Text style={[styles.meta, { marginTop: 8 }]} numberOfLines={2}>
              📍{' '}
              {(newPlaceSource === 'pickup' || isHourlyMode ? pickupAddress : dropAddress) ||
                'No address selected yet'}
            </Text>

            <Text style={[styles.fieldLabel, { marginTop: 12 }]}>Place Name</Text>
            <TextInput
              style={[styles.input, { marginTop: 4 }]}
              placeholder="e.g. Home, Office, Hospital, Mom's House, Bus Stand"
              placeholderTextColor="#64748b"
              value={newPlaceLabel}
              onChangeText={setNewPlaceLabel}
            />

            <Text style={[styles.fieldLabel, { marginTop: 12 }]}>Choose Icon</Text>
            <View style={[styles.chipRow, { marginTop: 6 }]}>
              {SAVED_ICON_OPTIONS.map((opt) => {
                const active = newPlaceIcon === opt.icon;
                return (
                  <TouchableOpacity
                    key={opt.icon}
                    style={[styles.miniChip, active && styles.miniChipActive]}
                    onPress={() => {
                      setNewPlaceIcon(opt.icon);
                      if (!newPlaceLabel.trim()) setNewPlaceLabel(opt.label);
                    }}
                  >
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5 }}>
                      <Ionicons
                        name={opt.icon}
                        size={14}
                        color={active ? '#020617' : '#cbd5e1'}
                      />
                      <Text style={[styles.miniChipText, active && styles.miniChipTextActive]}>
                        {opt.label}
                      </Text>
                    </View>
                  </TouchableOpacity>
                );
              })}
            </View>

            <TouchableOpacity
              style={[styles.primaryBtn, { marginTop: 16 }]}
              onPress={() => void handleSaveNewPlace()}
            >
              <Text style={styles.primaryBtnText}>Save Place</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  screen: {
    flex: 1,
    backgroundColor: '#020617',
    paddingTop: ANDROID_TOP_INSET,
  },
  authWrap: {
    flex: 1,
    justifyContent: 'center',
    padding: 20,
    gap: 18,
  },
  authLogoRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    justifyContent: 'center',
  },
  logoMark: {
    width: 48,
    height: 48,
    borderRadius: 14,
    backgroundColor: '#f59e0b',
    alignItems: 'center',
    justifyContent: 'center',
  },
  logoText: { color: '#020617', fontWeight: '900', fontSize: 20 },
  authBrand: { color: '#f8fafc', fontSize: 22, fontWeight: '900', letterSpacing: 0.5 },
  authTagline: { color: '#94a3b8', fontSize: 12 },

  // TOP HEADER
  topHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    paddingHorizontal: 12,
    paddingBottom: 12,
    borderBottomWidth: 1,
    borderBottomColor: '#0f172a',
  },
  headerLeft: { flex: 1, minWidth: 0, flexDirection: 'row', alignItems: 'center', gap: 8 },
  logoMarkSm: {
    width: 34,
    height: 34,
    borderRadius: 10,
    backgroundColor: '#f59e0b',
    alignItems: 'center',
    justifyContent: 'center',
  },
  logoTextSm: { color: '#020617', fontWeight: '900', fontSize: 14 },
  headerBrand: { color: '#f8fafc', fontSize: 15, fontWeight: '800' },
  headerGreeting: { color: '#94a3b8', fontSize: 11 },
  headerRight: { flexShrink: 0, flexDirection: 'row', alignItems: 'center', gap: 5 },
  gpsPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    maxWidth: 96,
    backgroundColor: '#064e3b55',
    borderWidth: 1,
    borderColor: '#10b98155',
    paddingHorizontal: 7,
    paddingVertical: 5,
    borderRadius: 999,
  },
  gpsPillText: { color: '#6ee7b7', fontSize: 10, fontWeight: '700' },
  iconBtn: {
    width: 32,
    height: 32,
    borderRadius: 9,
    backgroundColor: '#0f172a',
    borderWidth: 1,
    borderColor: '#1e293b',
    alignItems: 'center',
    justifyContent: 'center',
  },
  updateBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    backgroundColor: '#f59e0b',
    paddingVertical: 9,
    paddingHorizontal: 14,
  },
  updateBannerText: {
    color: '#020617',
    fontSize: 12,
    fontWeight: '800',
  },

  scrollContent: {
    padding: 16,
    paddingBottom: 28,
    gap: 14,
  },
  sectionHeaderRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  sectionLabel: { color: '#94a3b8', fontSize: 11, fontWeight: '800', letterSpacing: 1 },
  sectionHint: { color: '#64748b', fontSize: 11 },

  // VEHICLE GRID
  vehicleGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    rowGap: 10,
  },
  vehicleCard: {
    width: '48.2%',
    height: 112,
    justifyContent: 'space-between',
    backgroundColor: '#0f172a',
    borderWidth: 1,
    borderColor: '#1e293b',
    borderRadius: 16,
    padding: 12,
  },
  vehicleCardActive: {
    borderColor: '#f59e0b',
    backgroundColor: '#451a0366',
  },
  vehicleIconBox: {
    width: 36,
    height: 36,
    borderRadius: 10,
    backgroundColor: '#1e293b',
    alignItems: 'center',
    justifyContent: 'center',
  },
  vehicleIconBoxActive: {
    backgroundColor: '#f59e0b',
  },
  vehicleName: { color: '#f8fafc', fontWeight: '700', fontSize: 13 },
  vehicleRate: { color: '#fbbf24', fontSize: 11, fontWeight: '600' },

  // CARDS & INPUTS
  card: {
    backgroundColor: '#0f172a',
    borderWidth: 1,
    borderColor: '#1e293b',
    borderRadius: 18,
    padding: 15,
    gap: 10,
  },
  sectionTitle: { color: '#f8fafc', fontSize: 15, fontWeight: '800' },
  mutedText: { color: '#94a3b8', fontSize: 12 },
  rowBetween: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  amberTiny: { color: '#fbbf24', fontSize: 11, fontWeight: '700' },
  amberPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: '#f59e0b22',
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 999,
  },
  amberPillText: { color: '#fbbf24', fontSize: 11, fontWeight: '700' },

  // CAB TIER ROWS
  cabRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    backgroundColor: '#020617',
    borderWidth: 1,
    borderColor: '#1e293b',
    borderRadius: 14,
    padding: 12,
  },
  cabRowActive: {
    borderColor: '#f59e0b',
    backgroundColor: '#451a0355',
  },
  cabIconWrap: {
    width: 40,
    height: 40,
    borderRadius: 12,
    backgroundColor: '#0f172a',
    alignItems: 'center',
    justifyContent: 'center',
  },
  cabTitleRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  cabName: { color: '#f8fafc', fontWeight: '700', fontSize: 14 },
  seatBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    backgroundColor: '#1e293b',
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 6,
  },
  seatBadgeText: { color: '#cbd5e1', fontSize: 10, fontWeight: '700' },
  cabDesc: { color: '#94a3b8', fontSize: 11, marginTop: 2 },
  cabPrice: { color: '#fbbf24', fontWeight: '800', fontSize: 14 },
  cabSubPrice: { color: '#94a3b8', fontSize: 10, marginTop: 2 },

  // LOCATION INPUTS
  locateBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: '#f59e0b1a',
    borderWidth: 1,
    borderColor: '#f59e0b66',
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 999,
  },
  locateBtnText: { color: '#fbbf24', fontSize: 11, fontWeight: '700' },
  locStatusText: { color: '#6ee7b7', fontSize: 11 },
  inputRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    backgroundColor: '#1e293b',
    borderRadius: 12,
    paddingHorizontal: 12,
  },
  dot: { width: 9, height: 9, borderRadius: 5 },
  routeInput: {
    flex: 1,
    color: '#f8fafc',
    paddingVertical: 12,
    fontSize: 14,
  },
  input: {
    backgroundColor: '#1e293b',
    color: '#f8fafc',
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 12,
    fontSize: 14,
  },
  suggestionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: '#020617',
    borderWidth: 1,
    borderColor: '#334155',
    borderRadius: 10,
    padding: 10,
  },
  suggestionText: { color: '#e2e8f0', fontSize: 12, flex: 1 },

  // CHIPS & SEGMENTS
  segmentWrap: {
    flexDirection: 'row',
    backgroundColor: '#020617',
    borderRadius: 12,
    padding: 4,
    gap: 4,
  },
  segmentBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingVertical: 9,
    borderRadius: 9,
  },
  segmentBtnActive: { backgroundColor: '#f59e0b' },
  segmentText: { color: '#94a3b8', fontWeight: '700', fontSize: 13 },
  segmentTextActive: { color: '#020617' },
  fieldLabel: { color: '#94a3b8', fontSize: 12, fontWeight: '600', marginTop: 2 },
  chipRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  miniChip: {
    backgroundColor: '#020617',
    borderWidth: 1,
    borderColor: '#334155',
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 10,
  },
  miniChipActive: { backgroundColor: '#f59e0b', borderColor: '#f59e0b' },
  miniChipText: { color: '#cbd5e1', fontSize: 12, fontWeight: '700' },
  miniChipTextActive: { color: '#020617' },

  // PAYMENT & ESTIMATE
  payRow: { flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 2 },
  payLabel: { color: '#94a3b8', fontSize: 12, fontWeight: '600' },
  payChip: {
    borderWidth: 1,
    borderColor: '#334155',
    paddingHorizontal: 12,
    paddingVertical: 5,
    borderRadius: 8,
  },
  payChipActive: { borderColor: '#10b981', backgroundColor: '#064e3b55' },
  payChipText: { color: '#94a3b8', fontSize: 12, fontWeight: '700' },
  payChipTextActive: { color: '#6ee7b7' },
  estimateBox: {
    backgroundColor: '#020617',
    borderWidth: 1,
    borderColor: '#f59e0b55',
    borderRadius: 14,
    padding: 12,
    gap: 4,
  },
  fareHero: { color: '#fbbf24', fontSize: 20, fontWeight: '900' },
  meta: { color: '#cbd5e1', fontSize: 12, lineHeight: 18 },

  // BUTTONS
  ctaRow: { flexDirection: 'row', gap: 10, marginTop: 4 },
  primaryBtn: {
    backgroundColor: '#f59e0b',
    borderRadius: 12,
    paddingVertical: 13,
    alignItems: 'center',
    justifyContent: 'center',
  },
  primaryBtnText: { color: '#020617', fontWeight: '800', fontSize: 14 },
  secondaryBtn: {
    backgroundColor: '#1e293b',
    borderRadius: 12,
    paddingVertical: 13,
    alignItems: 'center',
    justifyContent: 'center',
  },
  secondaryBtnText: { color: '#e2e8f0', fontWeight: '700', fontSize: 14 },
  ghostBtn: { paddingVertical: 10, alignItems: 'center' },
  ghostBtnText: { color: '#fbbf24', fontSize: 13, fontWeight: '600' },
  dangerBtn: {
    backgroundColor: '#450a0a',
    borderWidth: 1,
    borderColor: '#ef444466',
    borderRadius: 12,
    paddingVertical: 12,
    alignItems: 'center',
  },
  dangerBtnText: { color: '#fca5a5', fontWeight: '700', fontSize: 14 },

  // ACTIVE BOOKING EXTRAS
  statusChip: {
    backgroundColor: '#f59e0b22',
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 4,
  },
  statusChipText: { color: '#fbbf24', fontSize: 11, fontWeight: '800' },
  scheduleBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: '#1e293b',
    padding: 8,
    borderRadius: 10,
  },
  scheduleBadgeText: { color: '#fde68a', fontSize: 12, fontWeight: '600' },
  otpBanner: {
    backgroundColor: '#451a03',
    borderColor: '#f59e0b',
    borderWidth: 1.5,
    borderRadius: 14,
    padding: 12,
    alignItems: 'center',
  },
  otpLabel: { color: '#fde68a', fontSize: 10, fontWeight: '800', letterSpacing: 0.6 },
  otpCode: { color: '#fbbf24', fontSize: 32, fontWeight: '900', letterSpacing: 10, marginTop: 4 },
  routeSummary: { gap: 4 },
  liveBox: {
    backgroundColor: '#022c22',
    borderColor: '#10b98155',
    borderWidth: 1,
    borderRadius: 12,
    padding: 12,
    gap: 4,
  },
  liveTitle: { color: '#34d399', fontWeight: '800', fontSize: 13 },

  // BOTTOM NAVIGATION BAR (CLEAR OF ANDROID 3-BUTTON SYSTEM NAV)
  bottomNav: {
    flexDirection: 'row',
    backgroundColor: '#0f172a',
    borderTopWidth: 1,
    borderTopColor: '#1e293b',
    paddingTop: 10,
    paddingBottom: Platform.OS === 'android' ? 52 : 20,
    paddingHorizontal: 8,
  },
  navItem: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 3,
    paddingVertical: 4,
    borderRadius: 12,
  },
  navItemActive: {
    backgroundColor: '#f59e0b18',
  },
  navLabel: { color: '#94a3b8', fontSize: 11, fontWeight: '700' },
  navLabelActive: { color: '#f59e0b' },

  // HISTORY MODAL
  modalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(2, 6, 23, 0.78)',
    justifyContent: 'flex-end',
  },
  modalSheet: {
    backgroundColor: '#0f172a',
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    borderTopWidth: 1,
    borderColor: '#1e293b',
    padding: 20,
    paddingBottom: 32,
  },
  historyItem: {
    borderTopWidth: 1,
    borderTopColor: '#1e293b',
    paddingVertical: 12,
    gap: 3,
  },
  historyTitle: { color: '#f8fafc', fontWeight: '700', fontSize: 13 },
  historyFare: { color: '#10b981', fontWeight: '800', fontSize: 13 },
  placesBox: {
    borderTopWidth: 1,
    borderTopColor: '#1e293b',
    paddingTop: 10,
    gap: 6,
  },
  placesHeader: { color: '#94a3b8', fontSize: 11, fontWeight: '700' },
  savedChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: '#020617',
    borderWidth: 1,
    borderColor: '#334155',
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 999,
  },
  savedChipFilled: {
    borderColor: '#f59e0b66',
    backgroundColor: '#451a0355',
  },
  savedChipText: { color: '#cbd5e1', fontSize: 11, fontWeight: '700' },
  recentChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    maxWidth: 180,
    backgroundColor: '#1e293b',
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 999,
    marginRight: 8,
  },
  recentChipText: { color: '#e2e8f0', fontSize: 11, fontWeight: '600' },
  profileHeaderCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    backgroundColor: '#020617',
    borderWidth: 1,
    borderColor: '#1e293b',
    borderRadius: 16,
    padding: 14,
    marginTop: 12,
  },
  profileAvatar: {
    width: 48,
    height: 48,
    borderRadius: 24,
    backgroundColor: '#f59e0b',
    alignItems: 'center',
    justifyContent: 'center',
  },
  profileAvatarText: { color: '#020617', fontWeight: '900', fontSize: 18 },
  profileName: { color: '#f8fafc', fontWeight: '800', fontSize: 16 },
  profilePlaceRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    borderTopWidth: 1,
    borderTopColor: '#1e293b',
    paddingVertical: 10,
  },
  clearInputBtn: {
    width: 24,
    height: 24,
    borderRadius: 12,
    backgroundColor: '#334155',
    alignItems: 'center',
    justifyContent: 'center',
  },
  ratingCard: {
    backgroundColor: '#020617',
    borderWidth: 1,
    borderColor: '#f59e0b66',
    borderRadius: 16,
    padding: 14,
    gap: 10,
    marginTop: 4,
  },
  starRow: {
    flexDirection: 'row',
    justifyContent: 'center',
    alignItems: 'center',
    gap: 6,
    paddingVertical: 4,
  },
  ratingDoneBox: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    backgroundColor: '#451a0366',
    borderWidth: 1,
    borderColor: '#f59e0b66',
    borderRadius: 12,
    paddingVertical: 10,
    paddingHorizontal: 14,
  },
  ratingDoneText: { color: '#fde68a', fontWeight: '700', fontSize: 13 },
});
