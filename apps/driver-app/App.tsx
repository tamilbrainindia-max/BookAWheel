import React, { useEffect, useRef, useState } from 'react';
import {
  Alert,
  Image,
  Linking,
  Modal,
  Platform,
  SafeAreaView,
  ScrollView,
  StatusBar as RNStatusBar,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { StatusBar } from 'expo-status-bar';
import { Ionicons } from '@expo/vector-icons';
import * as ImagePicker from 'expo-image-picker';
import * as Location from 'expo-location';
import { io, Socket } from 'socket.io-client';
import { API_BASE, apiRequest } from './src/lib/api';
import {
  AppUpdateInfo,
  checkForAppUpdate,
  CURRENT_BUILD_NUMBER,
  downloadAppUpdate,
} from './src/lib/appUpdate';
import {
  setTrackingContext,
  startDriverGpsTracking,
  stopDriverGpsTracking,
} from './src/lib/locationTask';
import { initNotifications, notifyOutsideApp } from './src/lib/notifications';
import {
  authenticateWithDeviceLock,
  clearSession,
  loadSession,
  SavedSession,
  saveSession,
} from './src/lib/authSession';

type DriverTab = 'JOBS' | 'PREBOOK' | 'EARNINGS';

const ACTIVE_STATUSES = [
  'DRIVER_ASSIGNED',
  'DRIVER_ARRIVED',
  'IN_PROGRESS',
  'PAUSED',
  'COMPLETED',
];

const ANDROID_TOP_INSET = Platform.OS === 'android' ? (RNStatusBar.currentHeight ?? 32) + 8 : 4;

function formatElapsed(startedAt?: string | null): string {
  if (!startedAt) return '00:00:00';
  const diffSec = Math.max(0, Math.floor((Date.now() - new Date(startedAt).getTime()) / 1000));
  const hrs = String(Math.floor(diffSec / 3600)).padStart(2, '0');
  const mins = String(Math.floor((diffSec % 3600) / 60)).padStart(2, '0');
  const secs = String(diffSec % 60).padStart(2, '0');
  return `${hrs}:${mins}:${secs}`;
}

export default function App() {
  const [token, setToken] = useState<string | null>(null);
  const [savedSession, setSavedSession] = useState<SavedSession | null>(null);
  const [bootingSession, setBootingSession] = useState(true);
  const [authMode, setAuthMode] = useState<'login' | 'register'>('login');
  const [nameInput, setNameInput] = useState('');
  const [phone, setPhone] = useState('');
  const [pin, setPin] = useState('');

  // Clean empty KYC inputs (no fake hardcoded defaults)
  const [isActingDriver, setIsActingDriver] = useState(false);
  const [transmissionSkills, setTransmissionSkills] = useState<'Manual' | 'Automatic' | 'Both'>('Both');
  const [licenseNo, setLicenseNo] = useState('');
  const [regNumber, setRegNumber] = useState('');
  const [vehicleModel, setVehicleModel] = useState('');
  const [categories, setCategories] = useState<any[]>([]);
  const [selectedCatId, setSelectedCatId] = useState<string>('');
  const [selfieKey, setSelfieKey] = useState('');
  const [selfiePreview, setSelfiePreview] = useState('');
  const [licenseDocKey, setLicenseDocKey] = useState('');
  const [licensePreview, setLicensePreview] = useState('');
  const [rcDocKey, setRcDocKey] = useState('');
  const [rcPreview, setRcPreview] = useState('');
  const [uploadingDoc, setUploadingDoc] = useState<'selfie' | 'license' | 'rc' | null>(null);

  const [driverName, setDriverName] = useState('');
  const [vehicle, setVehicle] = useState<any>(null);
  const [kycStatus, setKycStatus] = useState('PENDING');

  const [activeTab, setActiveTab] = useState<DriverTab>('JOBS');
  const [isOnline, setIsOnline] = useState(false);
  const [coords, setCoords] = useState<{ lat: number; lng: number; speed: number } | null>(null);
  const [gpsAddress, setGpsAddress] = useState('');
  const [earnings, setEarnings] = useState<any>({
    todayEarnings: 0,
    todayTrips: 0,
    walletBalance: 0,
    billingModel: 'COMMISSION',
    commissionDue: 0,
    creditLimit: 500,
    subscriptionExpiresAt: null,
  });

  const [incomingRequest, setIncomingRequest] = useState<any>(null);
  const [scheduledOpen, setScheduledOpen] = useState<any[]>([]);
  const [activeBooking, setActiveBooking] = useState<any>(null);
  const [history, setHistory] = useState<any[]>([]);
  const [startOtpInput, setStartOtpInput] = useState('');
  const [elapsedTick, setElapsedTick] = useState(0);
  const [updateInfo, setUpdateInfo] = useState<AppUpdateInfo | null>(null);
  const [locationDisclosureOpen, setLocationDisclosureOpen] = useState(false);
  const [locationDisclosed, setLocationDisclosed] = useState(false);

  const socketRef = useRef<Socket | null>(null);
  const activeBookingIdRef = useRef<string | null>(null);

  useEffect(() => {
    activeBookingIdRef.current = activeBooking?.id ?? null;
  }, [activeBooking?.id]);

  // Auto-check for newer Driver APK release + restore encrypted session with Fingerprint / Phone Lock
  useEffect(() => {
    void checkForAppUpdate('driver').then((info) => {
      if (info?.hasUpdate) setUpdateInfo(info);
    });
    void (async () => {
      const existing = await loadSession();
      if (existing) {
        setSavedSession(existing);
        setBootingSession(false);
        const ok = await authenticateWithDeviceLock('Unlock BookAWheel Driver');
        if (ok) {
          try {
            setToken(existing.token);
            setDriverName(existing.name);
            await loadProfile(existing.token);
            setSavedSession(null);
          } catch {
            await clearSession();
            setToken(null);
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
    const ok = await authenticateWithDeviceLock('Unlock BookAWheel Driver');
    if (ok) {
      try {
        setToken(savedSession.token);
        setDriverName(savedSession.name);
        await loadProfile(savedSession.token);
        setSavedSession(null);
      } catch {
        await clearSession();
        setToken(null);
        setSavedSession(null);
        Alert.alert('Session Expired', 'Please sign in again.');
      }
    }
  }

  // Live 1-second timer tick for JCB/Tractor hourly jobs while IN_PROGRESS
  useEffect(() => {
    if (activeBooking?.status !== 'IN_PROGRESS') return;
    const id = setInterval(() => setElapsedTick((t) => t + 1), 1000);
    return () => clearInterval(id);
  }, [activeBooking?.status]);

  async function handleManualUpdateCheck() {
    const info = await checkForAppUpdate('driver');
    if (info?.hasUpdate) {
      setUpdateInfo(info);
      Alert.alert(
        `Update Available (v${info.latestVersion})`,
        'A newer version of BookAWheel Driver is ready. Download and install now?',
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

  async function handleLogin() {
    try {
      const res = await apiRequest<{ token: string; user: any }>('/api/v1/auth/login', null, {
        method: 'POST',
        body: JSON.stringify({ phone: phone.trim(), pin: pin.trim() }),
      });
      if (res.user.role !== 'DRIVER') {
        Alert.alert('Access Denied', 'Please sign in with a Driver account');
        return;
      }
      await saveSession({ token: res.token, name: res.user.name, phone: res.user.phone || phone.trim() });
      setToken(res.token);
      setDriverName(res.user.name);
      await loadProfile(res.token);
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
          role: 'DRIVER',
        }),
      });
      await saveSession({ token: res.token, name: res.user.name, phone: res.user.phone || phone.trim() });
      setToken(res.token);
      setDriverName(res.user.name);
      await loadProfile(res.token);
    } catch (err) {
      Alert.alert('Registration Failed', (err as Error).message);
    }
  }

  async function uploadKycPhoto(docType: 'selfie' | 'license' | 'rc', useCamera: boolean) {
    if (!token || uploadingDoc) return;
    try {
      if (useCamera) {
        const perm = await ImagePicker.requestCameraPermissionsAsync();
        if (perm.status !== 'granted') {
          Alert.alert('Camera Permission Required', 'Allow camera access to capture your KYC photo.');
          return;
        }
      } else {
        const perm = await ImagePicker.requestMediaLibraryPermissionsAsync();
        if (perm.status !== 'granted') {
          Alert.alert('Gallery Permission Required', 'Allow photo access to upload your document.');
          return;
        }
      }

      const result = useCamera
        ? await ImagePicker.launchCameraAsync({
            mediaTypes: ['images'],
            cameraType:
              docType === 'selfie'
                ? ImagePicker.CameraType.front
                : ImagePicker.CameraType.back,
            quality: 0.72,
          })
        : await ImagePicker.launchImageLibraryAsync({
            mediaTypes: ['images'],
            quality: 0.72,
          });

      if (result.canceled || !result.assets?.[0]) return;
      const asset = result.assets[0];
      const uri = asset.uri;
      const mime = asset.mimeType || 'image/jpeg';
      const ext = mime.includes('png') ? 'png' : 'jpg';

      setUploadingDoc(docType);
      const formData = new FormData();
      formData.append('file', {
        uri,
        name: `${docType}.${ext}`,
        type: mime,
      } as any);

      const resp = await fetch(`${API_BASE}/api/v1/drivers/upload-doc?docType=${docType}`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
        body: formData,
      });
      const json = await resp.json().catch(() => ({}));
      if (!resp.ok || !json.url) {
        throw new Error(json.error || `Upload failed (${resp.status})`);
      }

      if (docType === 'selfie') {
        setSelfieKey(json.url);
        setSelfiePreview(uri);
      } else if (docType === 'license') {
        setLicenseDocKey(json.url);
        setLicensePreview(uri);
      } else {
        setRcDocKey(json.url);
        setRcPreview(uri);
      }
    } catch (err) {
      Alert.alert('Upload Failed', (err as Error).message);
    } finally {
      setUploadingDoc(null);
    }
  }

  function promptDocumentSource(docType: 'license' | 'rc', title: string) {
    Alert.alert(title, 'Choose how to upload your clear document photo:', [
      { text: 'Take Photo (Camera)', onPress: () => void uploadKycPhoto(docType, true) },
      { text: 'Choose from Gallery', onPress: () => void uploadKycPhoto(docType, false) },
      { text: 'Cancel', style: 'cancel' },
    ]);
  }

  async function submitVehicleKyc() {
    if (!token) return;
    if (!licenseNo.trim()) {
      Alert.alert('License Number Required', 'Enter your Driving License number.');
      return;
    }
    if (!selfieKey) {
      Alert.alert('Live Selfie Required', 'Please take a live front-camera selfie for verification.');
      return;
    }
    if (!licenseDocKey) {
      Alert.alert('Driving License Photo Required', 'Please upload a clear photo of your Driving License.');
      return;
    }
    if (!isActingDriver) {
      if (!selectedCatId || !regNumber.trim() || !vehicleModel.trim()) {
        Alert.alert('Missing Vehicle Details', 'Select your vehicle category and enter Reg No & Model.');
        return;
      }
      if (!rcDocKey) {
        Alert.alert('RC Book Photo Required', 'Please upload a clear photo of your Vehicle RC Book.');
        return;
      }
    }
    try {
      await apiRequest('/api/v1/drivers/kyc', token, {
        method: 'POST',
        body: JSON.stringify(
          isActingDriver
            ? {
                isActingDriver: true,
                licenseNo: licenseNo.trim(),
                selfieUrl: selfieKey,
                licenseDocUrl: licenseDocKey,
                transmissionSkills,
              }
            : {
                isActingDriver: false,
                licenseNo: licenseNo.trim(),
                selfieUrl: selfieKey,
                licenseDocUrl: licenseDocKey,
                rcDocUrl: rcDocKey,
                categoryId: selectedCatId,
                regNumber: regNumber.trim().toUpperCase(),
                model: vehicleModel.trim(),
              }
        ),
      });
      Alert.alert(
        'KYC Submitted!',
        isActingDriver
          ? 'Your Acting Driver Selfie & License were securely uploaded to AWS S3 for Admin approval.'
          : 'Your Selfie, License & RC Book were securely uploaded to AWS S3 for Admin approval.'
      );
      await loadProfile(token);
    } catch (err) {
      Alert.alert('KYC Error', (err as Error).message);
    }
  }

  async function loadProfile(authToken: string) {
    void initNotifications(authToken);
    const [me, catRes, earn, hist, open, sched] = await Promise.all([
      apiRequest<any>('/api/v1/auth/me', authToken),
      apiRequest<{ categories: any[] }>('/api/v1/categories', authToken),
      apiRequest<any>('/api/v1/drivers/earnings', authToken),
      apiRequest<{ bookings: any[] }>('/api/v1/bookings', authToken),
      apiRequest<{ bookings: any[] }>('/api/v1/bookings/open/available', authToken).catch(() => ({
        bookings: [],
      })),
      apiRequest<{ bookings: any[] }>('/api/v1/bookings/scheduled/open', authToken).catch(() => ({
        bookings: [],
      })),
    ]);

    setKycStatus(me.driverProfile?.kyc_status || 'PENDING');
    setVehicle(me.vehicles?.[0] || null);
    setCategories(catRes.categories);
    if (!selectedCatId && catRes.categories.length > 0) {
      setSelectedCatId(catRes.categories[0].id);
    }
    setEarnings(earn);
    setHistory(hist.bookings || []);
    setScheduledOpen(sched.bookings || []);

    // Auto-restore active job if driver re-opens app mid-trip.
    // Future assigned pre-bookings (>45 min away) stay in Pre-Book/History so they don't block today's instant rides.
    const nowMs = Date.now();
    const ongoing = (hist.bookings || []).find((b: any) => {
      if (!ACTIVE_STATUSES.includes(b.status)) return false;
      if (['DRIVER_ARRIVED', 'IN_PROGRESS', 'PAUSED', 'COMPLETED'].includes(b.status)) return true;
      if (!b.isScheduled) return true;
      if (b.scheduledAt) {
        return new Date(b.scheduledAt).getTime() <= nowMs + 45 * 60 * 1000;
      }
      return false;
    });
    if (ongoing) {
      setActiveBooking(ongoing);
    } else if (open.bookings.length > 0) {
      setIncomingRequest(open.bookings[0]);
    }
  }

  useEffect(() => {
    if (!token) return;
    const socket = io(API_BASE, { auth: { token } });
    socketRef.current = socket;

    // Rejoin active booking room automatically after any mobile signal drop / reconnect
    socket.on('connect', () => {
      if (activeBookingIdRef.current) {
        socket.emit('booking:join', activeBookingIdRef.current);
      }
    });

    socket.on('booking:new_request', (payload: { booking: any }) => {
      setIncomingRequest(payload.booking);
      setActiveTab('JOBS');
      const b = payload.booking;
      void notifyOutsideApp(
        `🚕 New ${b?.categoryName || 'Booking'} Request • ₹${b?.estimatedFare ?? ''}`,
        `Pickup: ${b?.pickupAddress || 'Nearby'}${b?.workNotes ? ` (${b.workNotes})` : ''}`
      );
    });

    const onPrebookingAlert = (payload: any) => {
      void notifyOutsideApp(
        payload?.title || '⏰ Pre-Booking Update',
        payload?.body || 'Open BookAWheel Driver to see your scheduled pickup.'
      );
      // Refresh only the job list so the booking appears in "My Jobs & History" without disturbing activeBooking
      apiRequest<{ bookings: any[] }>('/api/v1/bookings', token)
        .then((res) => setHistory(res.bookings || []))
        .catch(() => null);
    };
    socket.on('booking:prebooking_assigned', onPrebookingAlert);
    socket.on('booking:prebooking_reminder', onPrebookingAlert);

    socket.on('booking:prebooking_unassigned', (payload: any) => {
      void notifyOutsideApp(
        payload?.title || '🔄 Pre-Booking Reassigned',
        payload?.body || 'A pre-booking was reassigned by BookAWheel Admin.'
      );
      if (payload?.bookingId && activeBookingIdRef.current === payload.bookingId) {
        setTrackingContext({ bookingId: undefined });
        setActiveBooking(null);
      }
      apiRequest<{ bookings: any[] }>('/api/v1/bookings', token)
        .then((res) => setHistory(res.bookings || []))
        .catch(() => null);
    });

    socket.on('booking:updated', (updated: any) => {
      if (!updated?.id) return;
      const isCurrentActive = Boolean(
        activeBookingIdRef.current && updated.id === activeBookingIdRef.current
      );
      const isTerminal =
        updated?.status &&
        ['CANCELLED_BY_CUSTOMER', 'CANCELLED_BY_DRIVER', 'EXPIRED', 'COMPLETED', 'PAID'].includes(
          updated.status
        );

      // Only clear live GPS booking link if THIS exact active booking ended — never disrupt another active ride
      if (isCurrentActive && isTerminal) {
        setTrackingContext({ bookingId: undefined });
      }

      if (updated?.status === 'CANCELLED_BY_CUSTOMER') {
        if (isCurrentActive) {
          void notifyOutsideApp(
            '❌ Booking Cancelled by Customer',
            `Pickup at ${updated.pickupAddress || 'customer location'} was cancelled.`
          );
          Alert.alert(
            'Booking Cancelled',
            'The customer cancelled this booking. You are free for new requests.'
          );
        } else {
          void notifyOutsideApp(
            '❌ Pre-Booking Cancelled by Customer',
            `Scheduled pickup at ${updated.pickupAddress || 'customer location'} was cancelled.`
          );
          apiRequest<{ bookings: any[] }>('/api/v1/bookings', token)
            .then((res) => setHistory(res.bookings || []))
            .catch(() => null);
        }
      }

      setActiveBooking((prev: any) => {
        if (!prev || prev.id !== updated.id) return prev;
        if (['CANCELLED_BY_CUSTOMER', 'CANCELLED_BY_DRIVER', 'EXPIRED'].includes(updated.status)) {
          return null;
        }
        return updated;
      });
    });

    return () => {
      socket.disconnect();
      void stopDriverGpsTracking();
    };
  }, [token]);

  async function toggleOnline(nextOnline: boolean, skipDisclosure = false) {
    if (!token || !vehicle) {
      Alert.alert('Vehicle Required', 'Register and get your vehicle approved first.');
      return;
    }
    if (nextOnline && !skipDisclosure && !locationDisclosed) {
      const existing = await Location.getForegroundPermissionsAsync().catch(() => null);
      if (!existing || existing.status !== 'granted') {
        setLocationDisclosureOpen(true);
        return;
      }
      setLocationDisclosed(true);
    }
    try {
      if (nextOnline) {
        const enabled = await Location.hasServicesEnabledAsync();
        if (!enabled) {
          Alert.alert('Enable GPS', 'Please turn on phone Location / GPS to go Online.');
          return;
        }
        const fg = await Location.requestForegroundPermissionsAsync();
        if (fg.status !== 'granted') {
          Alert.alert('Permission Needed', 'Enable location access to receive bookings.');
          return;
        }
        let pos = await Location.getLastKnownPositionAsync({});
        try {
          pos = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced });
        } catch {
          // Keep lastKnownPosition if indoor GPS lock takes too long
        }
        if (!pos) {
          Alert.alert('GPS Signal Weak', 'Move near a window or outdoors and try going Online again.');
          return;
        }

        const lat = pos.coords.latitude;
        const lng = pos.coords.longitude;
        setCoords({ lat, lng, speed: pos.coords.speed ?? 0 });

        // Reverse geocode for readable town/road display
        apiRequest<{ address: string }>(`/api/v1/maps/reverse?lat=${lat}&lng=${lng}`, token)
          .then((rev) => setGpsAddress(rev.address || ''))
          .catch(() => null);

        // Enforce KYC, credit limit, and subscription status on server FIRST before going online
        await apiRequest('/api/v1/drivers/status', token, {
          method: 'POST',
          body: JSON.stringify({ isOnline: true, categoryId: vehicle.category_id, lat, lng }),
        });

        setTrackingContext({
          token,
          categoryId: vehicle.category_id,
          bookingId: activeBooking?.id,
          onUpdate: (c) => {
            setCoords({ lat: c.lat, lng: c.lng, speed: c.speed });
            socketRef.current?.emit('driver:location_update', {
              ...c,
              categoryId: vehicle.category_id,
              bookingId: activeBooking?.id,
            });
          },
        });

        await startDriverGpsTracking(Boolean(activeBooking));
        socketRef.current?.emit('driver:go_online', {
          categoryId: vehicle.category_id,
          lat,
          lng,
        });
      } else {
        await stopDriverGpsTracking();
        socketRef.current?.emit('driver:go_offline', { categoryId: vehicle.category_id });
        await apiRequest('/api/v1/drivers/status', token, {
          method: 'POST',
          body: JSON.stringify({ isOnline: false, categoryId: vehicle.category_id }),
        });
      }
      setIsOnline(nextOnline);
    } catch (err) {
      Alert.alert('Status Error', (err as Error).message);
    }
  }

  function openGoogleMaps(lat: number, lng: number) {
    const url = `https://www.google.com/maps/dir/?api=1&destination=${lat},${lng}&travelmode=driving`;
    void Linking.openURL(url);
  }

  function callCustomer(customerPhone?: string) {
    if (!customerPhone) return;
    void Linking.openURL(`tel:${customerPhone}`);
  }

  async function acceptBooking(bookingId: string) {
    if (!token) return;
    try {
      const res = await apiRequest<{ booking: any }>(`/api/v1/bookings/${bookingId}/accept`, token, {
        method: 'POST',
      });
      setActiveBooking(res.booking);
      setHistory((prev) => [res.booking, ...prev.filter((b) => b.id !== bookingId)]);
      setIncomingRequest(null);
      setScheduledOpen((prev) => prev.filter((b) => b.id !== bookingId));
      setActiveTab('JOBS');
      socketRef.current?.emit('booking:join', bookingId);
      setTrackingContext({ bookingId });
      if (isOnline) await startDriverGpsTracking(true);
    } catch (err) {
      Alert.alert('Could Not Accept', (err as Error).message);
      setIncomingRequest(null);
      await loadProfile(token);
    }
  }

  async function markArrived() {
    if (!token || !activeBooking) return;
    const res = await apiRequest<{ booking: any }>(
      `/api/v1/bookings/${activeBooking.id}/arrive`,
      token,
      { method: 'POST' }
    );
    setActiveBooking(res.booking);
  }

  async function startRideWithOtp() {
    if (!token || !activeBooking) return;
    if (startOtpInput.length !== 4) {
      Alert.alert('Enter OTP', 'Ask the customer for their 4-digit Start OTP');
      return;
    }
    try {
      const res = await apiRequest<{ booking: any }>(
        `/api/v1/bookings/${activeBooking.id}/start`,
        token,
        { method: 'POST', body: JSON.stringify({ otp: startOtpInput }) }
      );
      setActiveBooking(res.booking);
      setStartOtpInput('');
    } catch (err) {
      Alert.alert('Invalid OTP', (err as Error).message);
    }
  }

  async function pauseOrResume(action: 'pause' | 'resume') {
    if (!token || !activeBooking) return;
    const res = await apiRequest<{ booking: any }>(
      `/api/v1/bookings/${activeBooking.id}/${action}`,
      token,
      { method: 'POST' }
    );
    setActiveBooking(res.booking);
  }

  async function completeBooking() {
    if (!token || !activeBooking) return;
    const res = await apiRequest<{ booking: any }>(
      `/api/v1/bookings/${activeBooking.id}/complete`,
      token,
      { method: 'POST' }
    );
    setActiveBooking(res.booking);
    setTrackingContext({ bookingId: undefined });
    if (isOnline) await startDriverGpsTracking(false);
    await loadProfile(token);
  }

  async function confirmPayment() {
    if (!token || !activeBooking) return;
    await apiRequest(`/api/v1/bookings/${activeBooking.id}/confirm-payment`, token, {
      method: 'POST',
    });
    Alert.alert('Trip Closed', 'Payment confirmed and added to your earnings.');
    setActiveBooking(null);
    await loadProfile(token);
  }

  function cancelActiveBooking() {
    if (!token || !activeBooking) return;
    Alert.alert(
      'Cancel & Re-dispatch Job?',
      'This booking will be released back to nearby drivers immediately.',
      [
        { text: 'Keep Job', style: 'cancel' },
        {
          text: 'Cancel Job',
          style: 'destructive',
          onPress: async () => {
            try {
              await apiRequest(`/api/v1/bookings/${activeBooking.id}/cancel`, token, {
                method: 'POST',
                body: JSON.stringify({ reason: 'Driver cancelled before pickup' }),
              });
              setActiveBooking(null);
              setTrackingContext({ bookingId: undefined });
              if (isOnline) await startDriverGpsTracking(false);
              await loadProfile(token);
            } catch (err) {
              Alert.alert('Cancel Failed', (err as Error).message);
            }
          },
        },
      ]
    );
  }

  function handleDeleteAccount() {
    if (!token) return;
    Alert.alert(
      'Delete Driver Account Permanently?',
      'Your name, mobile number, KYC documents, and push token will be permanently removed. This cannot be undone.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Delete Account',
          style: 'destructive',
          onPress: async () => {
            try {
              await stopDriverGpsTracking();
              await apiRequest('/api/v1/auth/me', token, { method: 'DELETE' });
              await clearSession();
              setIsOnline(false);
              setActiveBooking(null);
              setToken(null);
              Alert.alert('Account Deleted', 'Your BookAWheel Driver account and personal data have been deleted.');
            } catch (err) {
              Alert.alert('Could Not Delete', (err as Error).message);
            }
          },
        },
      ]
    );
  }

  // ==================== BIOMETRIC LOCK / LOGIN ====================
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
              <Text style={styles.authBrand}>BOOKAWHEEL DRIVER</Text>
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
                <Text style={styles.authBrand}>BOOKAWHEEL DRIVER</Text>
                <Text style={styles.authTagline}>Welcome back, {savedSession.name}</Text>
              </View>
            </View>

            <View style={[styles.card, { alignItems: 'center', paddingVertical: 26 }]}>
              <Ionicons name="finger-print" size={56} color="#f59e0b" />
              <Text style={[styles.sectionTitle, { marginTop: 8 }]}>Driver App Locked</Text>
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
              <Text style={styles.authBrand}>BOOKAWHEEL DRIVER</Text>
              <Text style={styles.authTagline}>Auto • Cab • Van • JCB • Tractor Partner</Text>
            </View>
          </View>

          <View style={styles.card}>
            <Text style={styles.sectionTitle}>
              {authMode === 'login' ? 'Driver Sign In' : 'Register New Driver'}
            </Text>
            <Text style={styles.mutedText}>
              Keep up to 100% of fares with our 0% Commission Pass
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
                {authMode === 'login' ? 'Sign In as Driver' : 'Create Driver Account'}
              </Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={styles.ghostBtn}
              onPress={() => setAuthMode(authMode === 'login' ? 'register' : 'login')}
            >
              <Text style={styles.ghostBtnText}>
                {authMode === 'login' ? 'New Driver? Register Here' : 'Already Registered? Sign In'}
              </Text>
            </TouchableOpacity>

            {authMode === 'login' && (
              <TouchableOpacity
                style={styles.ghostBtn}
                onPress={() =>
                  Alert.alert(
                    'Forgot Your Driver PIN?',
                    'Contact BookAWheel Admin Support to reset your Driver PIN immediately.',
                    [
                      {
                        text: 'Email Support',
                        onPress: () =>
                          void Linking.openURL(
                            `mailto:support@bookawheel.com?subject=Driver%20PIN%20Reset&body=Please%20reset%20my%20BookAWheel%20Driver%20PIN%20for%20mobile%20${encodeURIComponent(phone.trim() || 'my number')}`
                          ),
                      },
                      { text: 'Close', style: 'cancel' },
                    ]
                  )
                }
              >
                <Text style={[styles.mutedText, { textDecorationLine: 'underline' }]}>
                  Forgot PIN? Contact Admin Support
                </Text>
              </TouchableOpacity>
            )}
          </View>
        </View>
      </SafeAreaView>
    );
  }

  const isCommBlocked =
    earnings.billingModel === 'COMMISSION' &&
    (earnings.commissionDue ?? 0) >= (earnings.creditLimit ?? 500);
  const isPassExpired =
    earnings.billingModel === 'SUBSCRIPTION' &&
    (!earnings.subscriptionExpiresAt ||
      new Date(earnings.subscriptionExpiresAt).getTime() < Date.now());

  // Keep lint happy on elapsedTick
  void elapsedTick;

  return (
    <SafeAreaView style={styles.screen}>
      <StatusBar style="light" />

      {/* CLEAN TOP HEADER (ON/OFF REMOVED FROM TOP BAR) */}
      <View style={styles.topHeader}>
        <View style={styles.headerLeft}>
          <View style={styles.logoMarkSm}>
            <Text style={styles.logoTextSm}>BW</Text>
          </View>
          <View style={{ flex: 1, minWidth: 0 }}>
            <Text style={styles.headerBrand} numberOfLines={1}>
              {driverName}
            </Text>
            <Text style={styles.headerSub} numberOfLines={1}>
              {vehicle ? `${vehicle.category_name} • ${vehicle.reg_number}` : `KYC: ${kycStatus}`}
            </Text>
          </View>
        </View>

        <View style={styles.headerRight}>
          <TouchableOpacity
            style={styles.iconBtn}
            onPress={handleManualUpdateCheck}
            accessibilityLabel="Check Update"
          >
            <Ionicons
              name={updateInfo?.hasUpdate ? 'cloud-download' : 'cloud-download-outline'}
              size={18}
              color={updateInfo?.hasUpdate ? '#fbbf24' : '#94a3b8'}
            />
          </TouchableOpacity>

          <TouchableOpacity
            style={styles.iconBtn}
            onPress={async () => {
              await stopDriverGpsTracking();
              await clearSession();
              setSavedSession(null);
              setIsOnline(false);
              setToken(null);
              setActiveBooking(null);
            }}
            accessibilityLabel="Sign Out"
          >
            <Ionicons name="log-out-outline" size={18} color="#94a3b8" />
          </TouchableOpacity>
        </View>
      </View>

      {/* AUTO-UPDATE BANNER */}
      {updateInfo?.hasUpdate && (
        <TouchableOpacity
          style={styles.updateBanner}
          onPress={() => void downloadAppUpdate(updateInfo.downloadUrl)}
        >
          <Ionicons name="arrow-up-circle" size={18} color="#020617" />
          <Text style={styles.updateBannerText}>
            New Driver Update v{updateInfo.latestVersion} — Tap to Auto-Download &amp; Upgrade
          </Text>
        </TouchableOpacity>
      )}

      <ScrollView style={{ flex: 1 }} contentContainerStyle={styles.scrollContent}>
        {/* PAYMENT PENDING / PASS EXPIRED BANNER (VISIBLE ACROSS TABS) */}
        {(isCommBlocked || isPassExpired) && (
          <View style={[styles.card, { borderColor: '#f43f5e', borderWidth: 1.5 }]}>
            <Text style={{ color: '#fb7185', fontWeight: '800', fontSize: 13 }}>
              {isPassExpired
                ? 'SUBSCRIPTION PASS EXPIRED — BOOKINGS PAUSED'
                : 'PAYMENT PENDING — BOOKINGS PAUSED'}
            </Text>
            <Text style={styles.meta}>
              {isPassExpired
                ? 'Renew your 0% Commission Pass (₹149/7d or ₹499/30d) with BookAWheel Admin.'
                : `Commission Due: ₹${earnings.commissionDue} (Limit ₹${earnings.creditLimit ?? 500}). Settle via UPI/Cash with Admin.`}
            </Text>
            <TouchableOpacity style={styles.secondaryBtn} onPress={() => token && loadProfile(token)}>
              <Text style={styles.secondaryBtnText}>Refresh Payment Status</Text>
            </TouchableOpacity>
          </View>
        )}

        {/* ==================== TAB 1: JOBS ==================== */}
        {activeTab === 'JOBS' && (
          <>
            {/* KYC Onboarding Card if driver hasn't registered a vehicle / acting driver profile yet */}
            {!vehicle && (
              <View style={[styles.card, { borderColor: '#f59e0b', borderWidth: 1.2 }]}>
                <Text style={styles.sectionTitle}>Driver Registration &amp; KYC</Text>
                <Text style={styles.mutedText}>
                  Choose how you want to drive on BookAWheel. All photos are encrypted in AWS S3.
                </Text>

                {/* WITH VEHICLE vs ACTING DRIVER TOGGLE */}
                <View style={styles.segmentWrap}>
                  <TouchableOpacity
                    style={[styles.segmentBtn, !isActingDriver && styles.segmentBtnActive]}
                    onPress={() => setIsActingDriver(false)}
                  >
                    <Ionicons
                      name="car-sport"
                      size={15}
                      color={!isActingDriver ? '#020617' : '#94a3b8'}
                    />
                    <Text style={[styles.segmentText, !isActingDriver && styles.segmentTextActive]}>
                      With My Vehicle
                    </Text>
                  </TouchableOpacity>

                  <TouchableOpacity
                    style={[styles.segmentBtn, isActingDriver && styles.segmentBtnActive]}
                    onPress={() => setIsActingDriver(true)}
                  >
                    <Ionicons
                      name="person"
                      size={15}
                      color={isActingDriver ? '#020617' : '#94a3b8'}
                    />
                    <Text style={[styles.segmentText, isActingDriver && styles.segmentTextActive]}>
                      Acting Driver
                    </Text>
                  </TouchableOpacity>
                </View>

                {isActingDriver ? (
                  <View style={{ gap: 6 }}>
                    <Text style={styles.meta}>
                      No vehicle needed — drive customers&apos; own cars/vans. Select transmission skills:
                    </Text>
                    <View style={{ flexDirection: 'row', gap: 8 }}>
                      {(['Manual', 'Automatic', 'Both'] as const).map((tr) => (
                        <TouchableOpacity
                          key={tr}
                          onPress={() => setTransmissionSkills(tr)}
                          style={[
                            styles.miniChip,
                            transmissionSkills === tr && styles.miniChipActive,
                          ]}
                        >
                          <Text
                            style={[
                              styles.miniChipText,
                              transmissionSkills === tr && styles.miniChipTextActive,
                            ]}
                          >
                            {tr}
                          </Text>
                        </TouchableOpacity>
                      ))}
                    </View>
                  </View>
                ) : (
                  <ScrollView horizontal showsHorizontalScrollIndicator={false}>
                    {categories
                      .filter((c) => c.slug !== 'acting-driver')
                      .map((cat) => (
                        <TouchableOpacity
                          key={cat.id}
                          onPress={() => setSelectedCatId(cat.id)}
                          style={[
                            styles.miniChip,
                            selectedCatId === cat.id && styles.miniChipActive,
                            { marginRight: 8 },
                          ]}
                        >
                          <Text
                            style={[
                              styles.miniChipText,
                              selectedCatId === cat.id && styles.miniChipTextActive,
                            ]}
                          >
                            {cat.name}
                          </Text>
                        </TouchableOpacity>
                      ))}
                  </ScrollView>
                )}

                <TextInput
                  style={styles.input}
                  placeholder="Driving License No (e.g. TN72-2024-00123)"
                  placeholderTextColor="#64748b"
                  value={licenseNo}
                  onChangeText={setLicenseNo}
                />

                {!isActingDriver && (
                  <>
                    <TextInput
                      style={styles.input}
                      placeholder="Vehicle Reg No (e.g. TN-72-AB-1234)"
                      placeholderTextColor="#64748b"
                      autoCapitalize="characters"
                      value={regNumber}
                      onChangeText={setRegNumber}
                    />
                    <TextInput
                      style={styles.input}
                      placeholder="Vehicle Model (e.g. Bajaj Auto / Swift Dzire / JCB 3DX)"
                      placeholderTextColor="#64748b"
                      value={vehicleModel}
                      onChangeText={setVehicleModel}
                    />
                  </>
                )}

                {/* S3 DOCUMENT UPLOAD BUTTONS: LIVE SELFIE + LICENSE + (RC BOOK IF WITH VEHICLE) */}
                <TouchableOpacity
                  style={[styles.uploadBox, selfieKey && styles.uploadBoxDone]}
                  onPress={() => void uploadKycPhoto('selfie', true)}
                  disabled={uploadingDoc !== null}
                >
                  {selfiePreview ? (
                    <Image source={{ uri: selfiePreview }} style={styles.uploadThumb} />
                  ) : (
                    <Ionicons name="camera" size={22} color="#fbbf24" />
                  )}
                  <View style={{ flex: 1 }}>
                    <Text style={styles.uploadTitle}>
                      {uploadingDoc === 'selfie'
                        ? 'Uploading Selfie to S3…'
                        : selfieKey
                          ? 'Live Selfie Uploaded ✓'
                          : 'Take Live Selfie (Required)'}
                    </Text>
                    <Text style={styles.mutedText}>Opens front camera to verify your face</Text>
                  </View>
                  <Ionicons
                    name={selfieKey ? 'checkmark-circle' : 'chevron-forward'}
                    size={20}
                    color={selfieKey ? '#10b981' : '#64748b'}
                  />
                </TouchableOpacity>

                <TouchableOpacity
                  style={[styles.uploadBox, licenseDocKey && styles.uploadBoxDone]}
                  onPress={() => promptDocumentSource('license', 'Upload Driving License')}
                  disabled={uploadingDoc !== null}
                >
                  {licensePreview ? (
                    <Image source={{ uri: licensePreview }} style={styles.uploadThumb} />
                  ) : (
                    <Ionicons name="card-outline" size={22} color="#fbbf24" />
                  )}
                  <View style={{ flex: 1 }}>
                    <Text style={styles.uploadTitle}>
                      {uploadingDoc === 'license'
                        ? 'Uploading License to S3…'
                        : licenseDocKey
                          ? 'Driving License Uploaded ✓'
                          : 'Upload Driving License (Required)'}
                    </Text>
                    <Text style={styles.mutedText}>Clear photo of front of your DL</Text>
                  </View>
                  <Ionicons
                    name={licenseDocKey ? 'checkmark-circle' : 'chevron-forward'}
                    size={20}
                    color={licenseDocKey ? '#10b981' : '#64748b'}
                  />
                </TouchableOpacity>

                {!isActingDriver && (
                  <TouchableOpacity
                    style={[styles.uploadBox, rcDocKey && styles.uploadBoxDone]}
                    onPress={() => promptDocumentSource('rc', 'Upload Vehicle RC Book')}
                    disabled={uploadingDoc !== null}
                  >
                    {rcPreview ? (
                      <Image source={{ uri: rcPreview }} style={styles.uploadThumb} />
                    ) : (
                      <Ionicons name="document-text-outline" size={22} color="#fbbf24" />
                    )}
                    <View style={{ flex: 1 }}>
                      <Text style={styles.uploadTitle}>
                        {uploadingDoc === 'rc'
                          ? 'Uploading RC Book to S3…'
                          : rcDocKey
                            ? 'RC Book Uploaded ✓'
                            : 'Upload Vehicle RC Book (Required)'}
                      </Text>
                      <Text style={styles.mutedText}>Clear photo of Registration Certificate</Text>
                    </View>
                    <Ionicons
                      name={rcDocKey ? 'checkmark-circle' : 'chevron-forward'}
                      size={20}
                      color={rcDocKey ? '#10b981' : '#64748b'}
                    />
                  </TouchableOpacity>
                )}

                <TouchableOpacity style={styles.primaryBtn} onPress={submitVehicleKyc}>
                  <Text style={styles.primaryBtnText}>
                    {isActingDriver
                      ? 'Submit Acting Driver KYC for Approval'
                      : 'Submit Vehicle & KYC for Approval'}
                  </Text>
                </TouchableOpacity>
              </View>
            )}

            {/* HERO BIG GO ONLINE / YOU ARE ONLINE CARD */}
            <View style={[styles.heroOnlineCard, isOnline && styles.heroOnlineCardActive]}>
              <View style={styles.rowBetween}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                  <View
                    style={[
                      styles.radarDot,
                      { backgroundColor: isOnline ? '#10b981' : '#64748b' },
                    ]}
                  />
                  <Text style={styles.heroStatusTitle}>
                    {isOnline ? 'YOU ARE ONLINE' : 'YOU ARE OFFLINE'}
                  </Text>
                </View>
                <TouchableOpacity onPress={() => token && loadProfile(token)}>
                  <Ionicons name="refresh" size={18} color="#fbbf24" />
                </TouchableOpacity>
              </View>

              <Text style={styles.meta}>
                {isOnline
                  ? `📍 ${gpsAddress || (coords ? `${coords.lat.toFixed(5)}, ${coords.lng.toFixed(5)}` : 'Live GPS broadcasting')}`
                  : 'Go online to start receiving nearby instant rides & JCB bookings.'}
              </Text>

              <TouchableOpacity
                style={[styles.bigOnlineBtn, isOnline ? styles.bigOfflineBtn : styles.bigGoOnlineBtn]}
                onPress={() => void toggleOnline(!isOnline)}
              >
                <Ionicons
                  name={isOnline ? 'power' : 'radio'}
                  size={22}
                  color={isOnline ? '#ecfdf5' : '#020617'}
                />
                <View>
                  <Text
                    style={[
                      styles.bigOnlineBtnTitle,
                      isOnline && { color: '#ecfdf5' },
                    ]}
                  >
                    {isOnline ? 'ONLINE — Tap to Go Offline' : 'GO ONLINE — Start Receiving Rides'}
                  </Text>
                  <Text
                    style={[
                      styles.bigOnlineBtnSub,
                      isOnline && { color: '#a7f3d0' },
                    ]}
                  >
                    {isOnline
                      ? 'Live GPS & outside-app job alerts active'
                      : 'Turns on live GPS & instant booking alerts'}
                  </Text>
                </View>
              </TouchableOpacity>
            </View>

            {/* COMPACT 3-STAT QUICK STRIP */}
            <View style={styles.statsRow}>
              <View style={styles.statCard}>
                <Text style={styles.statLabel}>Today</Text>
                <Text style={styles.statVal}>₹{earnings.todayEarnings}</Text>
              </View>
              <View style={styles.statCard}>
                <Text style={styles.statLabel}>Trips</Text>
                <Text style={styles.statVal}>{earnings.todayTrips}</Text>
              </View>
              <View style={styles.statCard}>
                <Text style={styles.statLabel}>
                  {earnings.billingModel === 'SUBSCRIPTION' ? '0% Pass' : 'Comm. Due'}
                </Text>
                <Text style={[styles.statVal, { color: '#fbbf24', fontSize: 14 }]}>
                  {earnings.billingModel === 'SUBSCRIPTION'
                    ? 'Active'
                    : `₹${earnings.commissionDue ?? 0}`}
                </Text>
              </View>
            </View>

            {/* Incoming Instant Request */}
            {incomingRequest && !activeBooking && (
              <View style={[styles.card, { borderColor: '#f59e0b', borderWidth: 1.5 }]}>
                <View style={styles.rowBetween}>
                  <Text style={styles.alertTitle}>NEW BOOKING REQUEST</Text>
                  <Text style={styles.fareHero}>₹{incomingRequest.estimatedFare}</Text>
                </View>
                <Text style={styles.jobHeadline}>
                  {incomingRequest.categoryName} • {incomingRequest.bookingMode}
                </Text>
                <Text style={styles.meta}>📍 Pickup / Site: {incomingRequest.pickupAddress}</Text>
                {incomingRequest.dropAddress && (
                  <Text style={styles.meta}>🏁 Drop: {incomingRequest.dropAddress}</Text>
                )}
                {incomingRequest.workNotes && (
                  <View style={styles.noteBox}>
                    <Text style={styles.noteText}>📝 {incomingRequest.workNotes}</Text>
                  </View>
                )}
                <View style={styles.rowBtns}>
                  <TouchableOpacity
                    style={[styles.primaryBtn, { flex: 1.4 }]}
                    onPress={() => acceptBooking(incomingRequest.id)}
                  >
                    <Text style={styles.primaryBtnText}>Accept Job</Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    style={[styles.secondaryBtn, { flex: 1 }]}
                    onPress={() => setIncomingRequest(null)}
                  >
                    <Text style={styles.secondaryBtnText}>Skip</Text>
                  </TouchableOpacity>
                </View>
              </View>
            )}

            {/* Active Job Workflow */}
            {activeBooking && (
              <View style={[styles.card, { borderColor: '#10b981', borderWidth: 1.5 }]}>
                <View style={styles.rowBetween}>
                  <Text style={styles.sectionTitle}>Active Job</Text>
                  <View style={styles.statusChip}>
                    <Text style={styles.statusChipText}>{activeBooking.status}</Text>
                  </View>
                </View>

                <Text style={styles.jobHeadline}>
                  {activeBooking.customerName} ({activeBooking.customerPhone})
                </Text>
                <Text style={styles.meta}>📍 Pickup / Site: {activeBooking.pickupAddress}</Text>
                {activeBooking.dropAddress && (
                  <Text style={styles.meta}>🏁 Drop: {activeBooking.dropAddress}</Text>
                )}
                {activeBooking.workNotes && (
                  <View style={styles.noteBox}>
                    <Text style={styles.noteText}>📝 {activeBooking.workNotes}</Text>
                  </View>
                )}

                {/* 1-Tap Free Google Maps Navigation + Call Customer */}
                <View style={styles.rowBtns}>
                  <TouchableOpacity
                    style={[styles.navActionBtn, { flex: 1 }]}
                    onPress={() => {
                      const goDrop =
                        activeBooking.status === 'IN_PROGRESS' &&
                        activeBooking.dropLat &&
                        activeBooking.dropLng;
                      openGoogleMaps(
                        goDrop ? activeBooking.dropLat : activeBooking.pickupLat,
                        goDrop ? activeBooking.dropLng : activeBooking.pickupLng
                      );
                    }}
                  >
                    <Ionicons name="navigate" size={16} color="#020617" />
                    <Text style={styles.navActionText}>
                      {activeBooking.status === 'IN_PROGRESS' && activeBooking.dropLat
                        ? 'Navigate to Drop'
                        : 'Navigate to Pickup'}
                    </Text>
                  </TouchableOpacity>

                  <TouchableOpacity
                    style={[styles.callBtn, { flex: 0.7 }]}
                    onPress={() => callCustomer(activeBooking.customerPhone)}
                  >
                    <Ionicons name="call" size={16} color="#6ee7b7" />
                    <Text style={styles.callBtnText}>Call</Text>
                  </TouchableOpacity>
                </View>

                {/* Live JCB/Tractor Work Timer */}
                {activeBooking.bookingMode === 'HOURLY_SITE' &&
                  (activeBooking.status === 'IN_PROGRESS' || activeBooking.status === 'PAUSED') && (
                    <View style={styles.timerBox}>
                      <Text style={styles.timerLabel}>
                        {activeBooking.status === 'PAUSED'
                          ? 'WORK TIMER PAUSED'
                          : 'LIVE HOURLY WORK TIMER'}
                      </Text>
                      <Text style={styles.timerValue}>
                        {formatElapsed(activeBooking.startedAt)}
                      </Text>
                    </View>
                  )}

                {activeBooking.status === 'DRIVER_ASSIGNED' && (
                  <View style={{ gap: 8 }}>
                    <TouchableOpacity style={styles.primaryBtn} onPress={markArrived}>
                      <Text style={styles.primaryBtnText}>I Have Arrived at Pickup</Text>
                    </TouchableOpacity>
                    {activeBooking.isScheduled && (
                      <TouchableOpacity
                        style={styles.secondaryBtn}
                        onPress={() => {
                          setActiveBooking(null);
                          setTrackingContext({ bookingId: undefined });
                          if (isOnline) void startDriverGpsTracking(false);
                        }}
                      >
                        <Text style={styles.secondaryBtnText}>Back to Requests</Text>
                      </TouchableOpacity>
                    )}
                    <TouchableOpacity style={styles.dangerBtn} onPress={cancelActiveBooking}>
                      <Text style={styles.dangerBtnText}>Cancel &amp; Re-dispatch</Text>
                    </TouchableOpacity>
                  </View>
                )}

                {activeBooking.status === 'DRIVER_ARRIVED' && (
                  <View style={{ gap: 8, marginTop: 4 }}>
                    <TextInput
                      style={styles.input}
                      placeholder="Enter Customer 4-Digit Start OTP"
                      placeholderTextColor="#64748b"
                      keyboardType="number-pad"
                      maxLength={4}
                      value={startOtpInput}
                      onChangeText={setStartOtpInput}
                    />
                    <TouchableOpacity style={styles.primaryBtn} onPress={startRideWithOtp}>
                      <Text style={styles.primaryBtnText}>Verify OTP &amp; Start Trip</Text>
                    </TouchableOpacity>
                    <TouchableOpacity style={styles.dangerBtn} onPress={cancelActiveBooking}>
                      <Text style={styles.dangerBtnText}>Cancel &amp; Re-dispatch</Text>
                    </TouchableOpacity>
                  </View>
                )}

                {(activeBooking.status === 'IN_PROGRESS' || activeBooking.status === 'PAUSED') && (
                  <View style={{ gap: 10, marginTop: 4 }}>
                    {activeBooking.bookingMode === 'HOURLY_SITE' && (
                      <TouchableOpacity
                        style={styles.secondaryBtn}
                        onPress={() =>
                          pauseOrResume(activeBooking.status === 'PAUSED' ? 'resume' : 'pause')
                        }
                      >
                        <Text style={styles.secondaryBtnText}>
                          {activeBooking.status === 'PAUSED' ? '▶ Resume Work' : '⏸ Pause Work'}
                        </Text>
                      </TouchableOpacity>
                    )}
                    <TouchableOpacity style={styles.primaryBtn} onPress={completeBooking}>
                      <Text style={styles.primaryBtnText}>
                        {activeBooking.bookingMode === 'HOURLY_SITE'
                          ? 'End Work & Generate Bill'
                          : 'Complete Ride'}
                      </Text>
                    </TouchableOpacity>
                  </View>
                )}

                {activeBooking.status === 'COMPLETED' && (
                  <View style={{ gap: 8, marginTop: 4 }}>
                    <Text style={styles.fareHero}>
                      Collect Final Fare: ₹{activeBooking.finalFare}
                    </Text>
                    <TouchableOpacity style={styles.primaryBtn} onPress={confirmPayment}>
                      <Text style={styles.primaryBtnText}>Confirm Cash / UPI Received</Text>
                    </TouchableOpacity>
                  </View>
                )}
              </View>
            )}

            {!activeBooking && !incomingRequest && vehicle && (
              <View style={styles.emptyBox}>
                <Ionicons name="checkmark-circle-outline" size={34} color="#334155" />
                <Text style={styles.emptyTitle}>
                  {isOnline ? 'Waiting for Nearby Requests…' : 'Ready to Drive?'}
                </Text>
                <Text style={styles.mutedText}>
                  {isOnline
                    ? 'Stay online — instant bookings will pop up here automatically.'
                    : 'Toggle ON at top right or check the Pre-Book tab for scheduled jobs.'}
                </Text>
              </View>
            )}
          </>
        )}

        {/* ==================== TAB 2: PRE-BOOKINGS ==================== */}
        {activeTab === 'PREBOOK' && (
          <View style={styles.card}>
            <View style={styles.rowBetween}>
              <Text style={styles.sectionTitle}>
                Open Pre-Bookings ({scheduledOpen.length})
              </Text>
              <TouchableOpacity onPress={() => token && loadProfile(token)}>
                <Ionicons name="refresh" size={18} color="#fbbf24" />
              </TouchableOpacity>
            </View>
            <Text style={styles.mutedText}>
              Scheduled rides &amp; JCB jobs opening within 5 hours appear here to claim.
            </Text>

            {scheduledOpen.length === 0 ? (
              <Text style={[styles.meta, { marginTop: 10 }]}>
                No open pre-bookings right now. Tap refresh to check again.
              </Text>
            ) : (
              scheduledOpen.map((b) => (
                <View key={b.id} style={styles.schedCard}>
                  <View style={styles.rowBetween}>
                    <Text style={styles.jobHeadline}>{b.categoryName}</Text>
                    <Text style={styles.fareHero}>₹{b.estimatedFare}</Text>
                  </View>
                  {b.scheduledAt && (
                    <Text style={styles.amberText}>
                      🗓 {new Date(b.scheduledAt).toLocaleString()}
                    </Text>
                  )}
                  <Text style={styles.meta}>📍 {b.pickupAddress}</Text>
                  {b.dropAddress && <Text style={styles.meta}>🏁 {b.dropAddress}</Text>}
                  {b.workNotes && <Text style={styles.meta}>📝 {b.workNotes}</Text>}
                  <TouchableOpacity
                    style={styles.primaryBtn}
                    onPress={() => acceptBooking(b.id)}
                  >
                    <Text style={styles.primaryBtnText}>Claim Scheduled Job</Text>
                  </TouchableOpacity>
                </View>
              ))
            )}
          </View>
        )}

        {/* ==================== TAB 3: EARNINGS & HISTORY ==================== */}
        {activeTab === 'EARNINGS' && (
          <>
            <View style={styles.statsRow}>
              <View style={styles.statCard}>
                <Text style={styles.statLabel}>Today</Text>
                <Text style={styles.statVal}>₹{earnings.todayEarnings}</Text>
              </View>
              <View style={styles.statCard}>
                <Text style={styles.statLabel}>Trips</Text>
                <Text style={styles.statVal}>{earnings.todayTrips}</Text>
              </View>
              <View style={styles.statCard}>
                <Text style={styles.statLabel}>
                  {earnings.billingModel === 'SUBSCRIPTION' ? '0% Pass' : 'Comm. Due'}
                </Text>
                <Text style={[styles.statVal, { color: '#fbbf24', fontSize: 15 }]}>
                  {earnings.billingModel === 'SUBSCRIPTION'
                    ? earnings.subscriptionExpiresAt
                      ? new Date(earnings.subscriptionExpiresAt).toLocaleDateString()
                      : 'Expired'
                    : `₹${earnings.commissionDue ?? 0}`}
                </Text>
              </View>
            </View>

            <View style={styles.card}>
              <Text style={styles.sectionTitle}>My Jobs &amp; History ({history.length})</Text>
              {history.length === 0 ? (
                <Text style={styles.meta}>No rides or jobs yet.</Text>
              ) : (
                history.map((b) => {
                  const canOpen = ACTIVE_STATUSES.includes(b.status);
                  return (
                    <TouchableOpacity
                      key={b.id}
                      style={styles.historyRow}
                      disabled={!canOpen}
                      onPress={() => {
                        setActiveBooking(b);
                        setTrackingContext({ bookingId: b.id });
                        if (isOnline) void startDriverGpsTracking(true);
                        socketRef.current?.emit('booking:join', b.id);
                        setActiveTab('JOBS');
                      }}
                    >
                      <View style={styles.rowBetween}>
                        <Text style={styles.jobHeadline}>
                          {b.categoryName} • {b.status}
                        </Text>
                        <Text style={styles.earnText}>
                          ₹{b.driverEarning ?? b.finalFare ?? b.estimatedFare}
                        </Text>
                      </View>
                      {b.isScheduled && b.scheduledAt && (
                        <Text style={styles.amberText}>
                          🗓 {new Date(b.scheduledAt).toLocaleString()}
                        </Text>
                      )}
                      <Text style={styles.meta}>Customer: {b.customerName}</Text>
                      <Text style={styles.meta}>From: {b.pickupAddress}</Text>
                      {b.dropAddress && <Text style={styles.meta}>To: {b.dropAddress}</Text>}
                      {canOpen && (
                        <Text style={[styles.amberText, { marginTop: 4 }]}>
                          Tap to open / manage job →
                        </Text>
                      )}
                    </TouchableOpacity>
                  );
                })
              )}
            </View>

            <TouchableOpacity style={styles.dangerBtn} onPress={handleDeleteAccount}>
              <Text style={styles.dangerBtnText}>Delete My Driver Account &amp; Data</Text>
            </TouchableOpacity>
          </>
        )}
      </ScrollView>

      {/* GOOGLE PLAY PROMINENT BACKGROUND LOCATION DISCLOSURE MODAL */}
      <Modal
        visible={locationDisclosureOpen}
        animationType="fade"
        transparent
        onRequestClose={() => setLocationDisclosureOpen(false)}
      >
        <View style={styles.modalOverlay}>
          <View style={styles.modalCard}>
            <View style={{ alignItems: 'center', marginBottom: 8 }}>
              <Ionicons name="location" size={38} color="#f59e0b" />
            </View>
            <Text style={[styles.sectionTitle, { textAlign: 'center', fontSize: 17 }]}>
              Background Location Access
            </Text>
            <Text style={[styles.meta, { textAlign: 'center', marginTop: 6 }]}>
              BookAWheel Driver collects location data to enable nearby ride/JCB booking dispatch
              and live customer trip tracking even when the app is closed or not in use while you
              are switched ON.
            </Text>
            <Text style={[styles.mutedText, { textAlign: 'center', marginTop: 6 }]}>
              Location sharing stops immediately whenever you switch OFF.
            </Text>
            <View style={[styles.rowBtns, { marginTop: 16 }]}>
              <TouchableOpacity
                style={[styles.secondaryBtn, { flex: 1 }]}
                onPress={() => setLocationDisclosureOpen(false)}
              >
                <Text style={styles.secondaryBtnText}>Not Now</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.primaryBtn, { flex: 1.3 }]}
                onPress={() => {
                  setLocationDisclosureOpen(false);
                  setLocationDisclosed(true);
                  void toggleOnline(true, true);
                }}
              >
                <Text style={styles.primaryBtnText}>Continue &amp; Allow</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>

      {/* 3-TAB BOTTOM NAVIGATION BAR */}
      <View style={styles.bottomNav}>
        <TouchableOpacity
          style={[styles.navItem, activeTab === 'JOBS' && styles.navItemActive]}
          onPress={() => setActiveTab('JOBS')}
        >
          <Ionicons
            name={activeTab === 'JOBS' ? 'car-sport' : 'car-sport-outline'}
            size={22}
            color={activeTab === 'JOBS' ? '#f59e0b' : '#94a3b8'}
          />
          <Text style={[styles.navLabel, activeTab === 'JOBS' && styles.navLabelActive]}>Jobs</Text>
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
            Pre-Book{scheduledOpen.length > 0 ? ` (${scheduledOpen.length})` : ''}
          </Text>
        </TouchableOpacity>

        <TouchableOpacity
          style={[styles.navItem, activeTab === 'EARNINGS' && styles.navItemActive]}
          onPress={() => setActiveTab('EARNINGS')}
        >
          <Ionicons
            name={activeTab === 'EARNINGS' ? 'wallet' : 'wallet-outline'}
            size={22}
            color={activeTab === 'EARNINGS' ? '#f59e0b' : '#94a3b8'}
          />
          <Text style={[styles.navLabel, activeTab === 'EARNINGS' && styles.navLabelActive]}>
            Earnings
          </Text>
        </TouchableOpacity>
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  screen: {
    flex: 1,
    backgroundColor: '#020617',
    paddingTop: ANDROID_TOP_INSET,
  },
  authWrap: { flex: 1, justifyContent: 'center', padding: 20, gap: 18 },
  authLogoRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 12 },
  logoMark: {
    width: 48,
    height: 48,
    borderRadius: 14,
    backgroundColor: '#f59e0b',
    alignItems: 'center',
    justifyContent: 'center',
  },
  logoText: { color: '#020617', fontWeight: '900', fontSize: 20 },
  authBrand: { color: '#f8fafc', fontSize: 20, fontWeight: '900' },
  authTagline: { color: '#94a3b8', fontSize: 12 },

  topHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    paddingHorizontal: 12,
    paddingBottom: 10,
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
  headerSub: { color: '#94a3b8', fontSize: 11 },
  headerRight: { flexShrink: 0, flexDirection: 'row', alignItems: 'center', gap: 5 },
  onlinePill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 0,
    backgroundColor: '#0f172a',
    borderWidth: 1,
    borderColor: '#1e293b',
    paddingLeft: 8,
    paddingRight: 0,
    borderRadius: 999,
  },
  onlinePillActive: { borderColor: '#10b98166', backgroundColor: '#064e3b44' },
  onlinePillText: { color: '#94a3b8', fontSize: 10, fontWeight: '800' },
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
  updateBannerText: { color: '#020617', fontSize: 12, fontWeight: '800' },

  scrollContent: { padding: 16, paddingBottom: 28, gap: 14 },
  card: {
    backgroundColor: '#0f172a',
    borderWidth: 1,
    borderColor: '#1e293b',
    borderRadius: 18,
    padding: 15,
    gap: 10,
  },
  rowBetween: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  sectionTitle: { color: '#f8fafc', fontSize: 15, fontWeight: '800' },
  alertTitle: { color: '#fbbf24', fontSize: 13, fontWeight: '900', letterSpacing: 0.5 },
  jobHeadline: { color: '#f8fafc', fontSize: 14, fontWeight: '700' },
  mutedText: { color: '#94a3b8', fontSize: 12 },
  meta: { color: '#cbd5e1', fontSize: 12, lineHeight: 18 },
  amberText: { color: '#fbbf24', fontSize: 12, fontWeight: '700' },
  fareHero: { color: '#10b981', fontSize: 18, fontWeight: '900' },
  noteBox: {
    backgroundColor: '#451a0366',
    borderWidth: 1,
    borderColor: '#f59e0b55',
    borderRadius: 10,
    padding: 9,
  },
  noteText: { color: '#fde68a', fontSize: 12, fontWeight: '600' },
  statusChip: {
    backgroundColor: '#10b98122',
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 999,
  },
  statusChipText: { color: '#34d399', fontSize: 11, fontWeight: '800' },

  input: {
    backgroundColor: '#1e293b',
    color: '#f8fafc',
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 12,
    fontSize: 14,
  },
  rowBtns: { flexDirection: 'row', gap: 10 },
  primaryBtn: {
    backgroundColor: '#f59e0b',
    borderRadius: 12,
    paddingVertical: 13,
    alignItems: 'center',
  },
  primaryBtnText: { color: '#020617', fontWeight: '800', fontSize: 14 },
  secondaryBtn: {
    backgroundColor: '#1e293b',
    borderRadius: 12,
    paddingVertical: 13,
    alignItems: 'center',
  },
  secondaryBtnText: { color: '#e2e8f0', fontWeight: '700', fontSize: 14 },
  ghostBtn: { paddingVertical: 10, alignItems: 'center' },
  ghostBtnText: { color: '#fbbf24', fontSize: 13, fontWeight: '600' },

  navActionBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    backgroundColor: '#38bdf8',
    borderRadius: 12,
    paddingVertical: 11,
  },
  navActionText: { color: '#020617', fontWeight: '800', fontSize: 13 },
  callBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    backgroundColor: '#064e3b',
    borderWidth: 1,
    borderColor: '#10b98166',
    borderRadius: 12,
    paddingVertical: 11,
  },
  callBtnText: { color: '#6ee7b7', fontWeight: '800', fontSize: 13 },

  timerBox: {
    backgroundColor: '#020617',
    borderWidth: 1,
    borderColor: '#f59e0b55',
    borderRadius: 14,
    padding: 12,
    alignItems: 'center',
  },
  timerLabel: { color: '#fde68a', fontSize: 10, fontWeight: '800', letterSpacing: 1 },
  timerValue: { color: '#fbbf24', fontSize: 28, fontWeight: '900', marginTop: 2 },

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

  emptyBox: { alignItems: 'center', paddingVertical: 32, gap: 6 },
  emptyTitle: { color: '#e2e8f0', fontSize: 15, fontWeight: '700' },
  schedCard: {
    borderTopWidth: 1,
    borderTopColor: '#1e293b',
    paddingTop: 12,
    marginTop: 6,
    gap: 6,
  },
  statsRow: { flexDirection: 'row', gap: 10 },
  statCard: {
    flex: 1,
    backgroundColor: '#0f172a',
    borderWidth: 1,
    borderColor: '#1e293b',
    borderRadius: 14,
    padding: 13,
  },
  statLabel: { color: '#94a3b8', fontSize: 11 },
  statVal: { color: '#f8fafc', fontSize: 18, fontWeight: '900', marginTop: 4 },
  historyRow: {
    borderTopWidth: 1,
    borderTopColor: '#1e293b',
    paddingTop: 10,
    marginTop: 6,
    gap: 3,
  },
  earnText: { color: '#10b981', fontWeight: '800', fontSize: 13 },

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
  navItemActive: { backgroundColor: '#f59e0b18' },
  navLabel: { color: '#94a3b8', fontSize: 11, fontWeight: '700' },
  navLabelActive: { color: '#f59e0b' },
  dangerBtn: {
    backgroundColor: '#450a0a',
    borderWidth: 1,
    borderColor: '#ef444466',
    borderRadius: 12,
    paddingVertical: 13,
    alignItems: 'center',
  },
  dangerBtnText: { color: '#fca5a5', fontWeight: '700', fontSize: 13 },
  modalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(2, 6, 23, 0.82)',
    justifyContent: 'center',
    padding: 20,
  },
  modalCard: {
    backgroundColor: '#0f172a',
    borderWidth: 1,
    borderColor: '#f59e0b66',
    borderRadius: 20,
    padding: 20,
  },
  heroOnlineCard: {
    backgroundColor: '#0f172a',
    borderWidth: 1.5,
    borderColor: '#334155',
    borderRadius: 20,
    padding: 16,
    gap: 10,
  },
  heroOnlineCardActive: {
    backgroundColor: '#022c22',
    borderColor: '#10b981',
  },
  radarDot: {
    width: 10,
    height: 10,
    borderRadius: 5,
  },
  heroStatusTitle: {
    color: '#f8fafc',
    fontSize: 15,
    fontWeight: '900',
    letterSpacing: 0.5,
  },
  bigOnlineBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 12,
    borderRadius: 16,
    paddingVertical: 16,
    paddingHorizontal: 16,
    marginTop: 4,
  },
  bigGoOnlineBtn: {
    backgroundColor: '#f59e0b',
  },
  bigOfflineBtn: {
    backgroundColor: '#059669',
    borderWidth: 1,
    borderColor: '#34d399',
  },
  bigOnlineBtnTitle: {
    color: '#020617',
    fontSize: 15,
    fontWeight: '900',
  },
  bigOnlineBtnSub: {
    color: '#451a03',
    fontSize: 11,
    fontWeight: '600',
    marginTop: 1,
  },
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
  segmentText: { color: '#94a3b8', fontWeight: '700', fontSize: 12 },
  segmentTextActive: { color: '#020617' },
  uploadBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    backgroundColor: '#020617',
    borderWidth: 1,
    borderColor: '#334155',
    borderStyle: 'dashed',
    borderRadius: 14,
    padding: 12,
  },
  uploadBoxDone: {
    borderColor: '#10b981',
    borderStyle: 'solid',
    backgroundColor: '#022c22',
  },
  uploadThumb: {
    width: 44,
    height: 44,
    borderRadius: 10,
    backgroundColor: '#1e293b',
  },
  uploadTitle: { color: '#f8fafc', fontWeight: '700', fontSize: 13 },
});
