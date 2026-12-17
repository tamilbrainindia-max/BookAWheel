import React, { useEffect, useRef, useState } from 'react';
import {
  Alert,
  SafeAreaView,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { StatusBar } from 'expo-status-bar';
import * as Location from 'expo-location';
import { io, Socket } from 'socket.io-client';
import { API_BASE, apiRequest } from './src/lib/api';
import {
  setTrackingContext,
  startDriverGpsTracking,
  stopDriverGpsTracking,
} from './src/lib/locationTask';

export default function App() {
  const [token, setToken] = useState<string | null>(null);
  const [authMode, setAuthMode] = useState<'login' | 'register'>('login');
  const [nameInput, setNameInput] = useState('');
  const [phone, setPhone] = useState('9000000002'); // Auto: 9000000002, JCB: 9000000003
  const [pin, setPin] = useState('1234');
  const [licenseNo, setLicenseNo] = useState('TN-01-2026-0001');
  const [regNumber, setRegNumber] = useState('TN-01-BW-9999');
  const [vehicleModel, setVehicleModel] = useState('Bajaj Auto / JCB');
  const [categories, setCategories] = useState<any[]>([]);
  const [selectedCatId, setSelectedCatId] = useState<string>('');
  const [driverName, setDriverName] = useState('');
  const [vehicle, setVehicle] = useState<any>(null);
  const [kycStatus, setKycStatus] = useState('PENDING');

  const [isOnline, setIsOnline] = useState(false);
  const [coords, setCoords] = useState<{ lat: number; lng: number; speed: number } | null>(null);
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
  const [activeBooking, setActiveBooking] = useState<any>(null);
  const [history, setHistory] = useState<any[]>([]);
  const [startOtpInput, setStartOtpInput] = useState('');

  const socketRef = useRef<Socket | null>(null);

  async function handleLogin() {
    try {
      const res = await apiRequest<{ token: string; user: any }>('/api/v1/auth/login', null, {
        method: 'POST',
        body: JSON.stringify({ phone, pin }),
      });
      if (res.user.role !== 'DRIVER') {
        Alert.alert('Access Denied', 'Please sign in with a Driver account');
        return;
      }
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
        body: JSON.stringify({ name: nameInput.trim(), phone: phone.trim(), pin, role: 'DRIVER' }),
      });
      setToken(res.token);
      setDriverName(res.user.name);
      await loadProfile(res.token);
    } catch (err) {
      Alert.alert('Registration Failed', (err as Error).message);
    }
  }

  async function submitVehicleKyc() {
    if (!token || !selectedCatId) return;
    try {
      await apiRequest('/api/v1/drivers/kyc', token, {
        method: 'POST',
        body: JSON.stringify({
          licenseNo,
          categoryId: selectedCatId,
          regNumber,
          model: vehicleModel,
        }),
      });
      Alert.alert('Submitted!', 'Now approve this driver in the Admin Panel -> Drivers & KYC tab.');
      await loadProfile(token);
    } catch (err) {
      Alert.alert('KYC Error', (err as Error).message);
    }
  }

  async function loadProfile(authToken: string) {
    const [me, catRes] = await Promise.all([
      apiRequest<any>('/api/v1/auth/me', authToken),
      apiRequest<{ categories: any[] }>('/api/v1/categories', authToken),
    ]);
    setKycStatus(me.driverProfile?.kyc_status || 'PENDING');
    setVehicle(me.vehicles?.[0] || null);
    setCategories(catRes.categories);
    if (!selectedCatId && catRes.categories.length > 0) {
      setSelectedCatId(catRes.categories[0].id);
    }

    const earn = await apiRequest<any>('/api/v1/drivers/earnings', authToken);
    setEarnings(earn);

    const hist = await apiRequest<{ bookings: any[] }>('/api/v1/bookings', authToken);
    setHistory(hist.bookings);

    const open = await apiRequest<{ bookings: any[] }>('/api/v1/bookings/open/available', authToken);
    if (open.bookings.length > 0 && !activeBooking) {
      setIncomingRequest(open.bookings[0]);
    }
  }

  useEffect(() => {
    if (!token) return;
    const socket = io(API_BASE, { auth: { token } });
    socketRef.current = socket;

    socket.on('booking:new_request', (payload: { booking: any }) => {
      setIncomingRequest(payload.booking);
    });

    socket.on('booking:updated', (updated: any) => {
      setActiveBooking((prev: any) => (prev && prev.id === updated.id ? updated : prev));
    });

    return () => {
      socket.disconnect();
      void stopDriverGpsTracking();
    };
  }, [token]);

  async function toggleOnline(nextOnline: boolean) {
    if (!token || !vehicle) {
      Alert.alert('Vehicle Required', 'No approved vehicle linked to your account.');
      return;
    }
    try {
      if (nextOnline) {
        const fg = await Location.requestForegroundPermissionsAsync();
        if (fg.status !== 'granted') {
          Alert.alert('Permission Needed', 'Enable location access to receive bookings.');
          return;
        }
        const pos = await Location.getCurrentPositionAsync({});
        const lat = pos.coords.latitude;
        const lng = pos.coords.longitude;
        setCoords({ lat, lng, speed: pos.coords.speed ?? 0 });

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
        await apiRequest('/api/v1/drivers/status', token, {
          method: 'POST',
          body: JSON.stringify({ isOnline: true, categoryId: vehicle.category_id, lat, lng }),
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
      Alert.alert('GPS Error', (err as Error).message);
    }
  }

  async function acceptBooking(bookingId: string) {
    if (!token) return;
    try {
      const res = await apiRequest<{ booking: any }>(`/api/v1/bookings/${bookingId}/accept`, token, {
        method: 'POST',
      });
      setActiveBooking(res.booking);
      setIncomingRequest(null);
      socketRef.current?.emit('booking:join', bookingId);
      setTrackingContext({ bookingId });
      if (isOnline) await startDriverGpsTracking(true);
    } catch (err) {
      Alert.alert('Could Not Accept', (err as Error).message);
      setIncomingRequest(null);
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

  if (!token) {
    return (
      <SafeAreaView style={styles.container}>
        <StatusBar style="light" />
        <View style={styles.card}>
          <Text style={styles.brand}>BookAWheel Driver</Text>
          <Text style={styles.sub}>Auto • Car • Van • JCB Operator App</Text>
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
            placeholder="Your 10-Digit Mobile Number"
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
              {authMode === 'login' ? 'Sign In as Driver' : 'Register New Driver'}
            </Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={styles.secondaryBtn}
            onPress={() => setAuthMode(authMode === 'login' ? 'register' : 'login')}
          >
            <Text style={styles.secondaryBtnText}>
              {authMode === 'login' ? 'New Driver? Register Here' : 'Already Registered? Sign In'}
            </Text>
          </TouchableOpacity>
        </View>
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView style={styles.container}>
      <StatusBar style="light" />
      <ScrollView contentContainerStyle={styles.scroll}>
        <View style={styles.headerRow}>
          <View>
            <Text style={styles.brand}>{driverName}</Text>
            <Text style={styles.sub}>
              {vehicle ? `${vehicle.category_name} • ${vehicle.reg_number}` : 'No vehicle'} | KYC:{' '}
              {kycStatus}
            </Text>
          </View>
          <View style={styles.onlineBox}>
            <Text style={{ color: isOnline ? '#10b981' : '#94a3b8', fontWeight: '700' }}>
              {isOnline ? 'ONLINE' : 'OFFLINE'}
            </Text>
            <Switch value={isOnline} onValueChange={toggleOnline} />
          </View>
        </View>

        {/* Vehicle KYC Form if driver hasn't registered a vehicle yet */}
        {!vehicle && (
          <View style={[styles.card, { borderColor: '#f59e0b', borderWidth: 1 }]}>
            <Text style={styles.sectionTitle}>Register Your Vehicle (KYC)</Text>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginVertical: 6 }}>
              {categories.map((cat) => (
                <TouchableOpacity
                  key={cat.id}
                  onPress={() => setSelectedCatId(cat.id)}
                  style={[
                    styles.secondaryBtn,
                    {
                      paddingHorizontal: 12,
                      paddingVertical: 8,
                      marginRight: 8,
                      marginTop: 0,
                      backgroundColor: selectedCatId === cat.id ? '#f59e0b' : '#1e293b',
                    },
                  ]}
                >
                  <Text
                    style={{
                      color: selectedCatId === cat.id ? '#020617' : '#e2e8f0',
                      fontWeight: '700',
                      fontSize: 12,
                    }}
                  >
                    {cat.name}
                  </Text>
                </TouchableOpacity>
              ))}
            </ScrollView>
            <TextInput
              style={styles.input}
              placeholder="License Number"
              placeholderTextColor="#64748b"
              value={licenseNo}
              onChangeText={setLicenseNo}
            />
            <TextInput
              style={styles.input}
              placeholder="Vehicle Reg Number (e.g. TN-01-XX-1234)"
              placeholderTextColor="#64748b"
              value={regNumber}
              onChangeText={setRegNumber}
            />
            <TextInput
              style={styles.input}
              placeholder="Vehicle Model (e.g. Bajaj Auto / JCB 3DX)"
              placeholderTextColor="#64748b"
              value={vehicleModel}
              onChangeText={setVehicleModel}
            />
            <TouchableOpacity style={styles.primaryBtn} onPress={submitVehicleKyc}>
              <Text style={styles.primaryBtnText}>Submit Vehicle for Approval</Text>
            </TouchableOpacity>
          </View>
        )}

        {/* Live GPS Status */}
        <View style={styles.card}>
          <Text style={styles.sectionTitle}>Live Mobile GPS Tracker</Text>
          <Text style={styles.meta}>
            {coords
              ? `Lat: ${coords.lat.toFixed(5)} | Lng: ${coords.lng.toFixed(5)} | Speed: ${coords.speed.toFixed(1)} m/s`
              : 'Toggle ONLINE to start streaming live vehicle GPS'}
          </Text>
        </View>

        {/* Earnings */}
        <View style={styles.statsRow}>
          <View style={styles.statCard}>
            <Text style={styles.statLabel}>Today</Text>
            <Text style={styles.statVal}>₹{earnings.todayEarnings}</Text>
          </View>
          <View style={styles.statCard}>
            <Text style={styles.statLabel}>Trips Today</Text>
            <Text style={styles.statVal}>{earnings.todayTrips}</Text>
          </View>
          <View style={styles.statCard}>
            <Text style={styles.statLabel}>
              {earnings.billingModel === 'SUBSCRIPTION' ? '0% Pass' : 'Comm. Due'}
            </Text>
            <Text style={[styles.statVal, { color: '#f59e0b' }]}>
              {earnings.billingModel === 'SUBSCRIPTION'
                ? earnings.subscriptionExpiresAt
                  ? new Date(earnings.subscriptionExpiresAt).toLocaleDateString()
                  : 'Expired'
                : `₹${earnings.commissionDue ?? 0}`}
            </Text>
          </View>
        </View>

        {/* Payment Pending Alert Banner */}
        {earnings.billingModel === 'COMMISSION' && (earnings.commissionDue ?? 0) > 0 && (
          <View
            style={[
              styles.card,
              {
                borderColor:
                  earnings.commissionDue >= (earnings.creditLimit ?? 500) ? '#f43f5e' : '#f59e0b',
                borderWidth: 1.5,
              },
            ]}
          >
            <Text
              style={{
                color:
                  earnings.commissionDue >= (earnings.creditLimit ?? 500) ? '#fb7185' : '#fbbf24',
                fontWeight: '800',
                fontSize: 13,
              }}
            >
              {earnings.commissionDue >= (earnings.creditLimit ?? 500)
                ? 'PAYMENT PENDING — BOOKINGS PAUSED'
                : 'PAYMENT PENDING TO ADMIN'}
            </Text>
            <Text style={styles.fareText}>
              Amount Due: ₹{earnings.commissionDue} (Limit: ₹{earnings.creditLimit ?? 500})
            </Text>
            <Text style={styles.meta}>
              Pay your pending commission via UPI/Cash to BookAWheel Admin to keep receiving rides.
            </Text>
            <TouchableOpacity style={styles.secondaryBtn} onPress={() => token && loadProfile(token)}>
              <Text style={styles.secondaryBtnText}>Refresh Payment Status</Text>
            </TouchableOpacity>
          </View>
        )}

        {earnings.billingModel === 'SUBSCRIPTION' &&
          (!earnings.subscriptionExpiresAt ||
            new Date(earnings.subscriptionExpiresAt).getTime() < Date.now()) && (
            <View style={[styles.card, { borderColor: '#f43f5e', borderWidth: 1.5 }]}>
              <Text style={{ color: '#fb7185', fontWeight: '800', fontSize: 13 }}>
                PAYMENT PENDING — PASS EXPIRED
              </Text>
              <Text style={styles.meta}>
                Renew your Zero-Commission Pass (₹149/7d or ₹499/30d) with BookAWheel Admin.
              </Text>
              <TouchableOpacity
                style={styles.secondaryBtn}
                onPress={() => token && loadProfile(token)}
              >
                <Text style={styles.secondaryBtnText}>Refresh Payment Status</Text>
              </TouchableOpacity>
            </View>
          )}

        {/* Incoming Request */}
        {incomingRequest && !activeBooking && (
          <View style={[styles.card, { borderColor: '#f59e0b', borderWidth: 1.5 }]}>
            <Text style={styles.alertTitle}>NEW BOOKING REQUEST</Text>
            <Text style={styles.meta}>
              {incomingRequest.categoryName} ({incomingRequest.bookingMode})
            </Text>
            <Text style={styles.meta}>Pickup/Site: {incomingRequest.pickupAddress}</Text>
            {incomingRequest.dropAddress && (
              <Text style={styles.meta}>Drop: {incomingRequest.dropAddress}</Text>
            )}
            <Text style={styles.fareText}>Est. Fare: ₹{incomingRequest.estimatedFare}</Text>
            <View style={styles.rowBtns}>
              <TouchableOpacity
                style={[styles.primaryBtn, { flex: 1 }]}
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

        {/* Active Job Card */}
        {activeBooking && (
          <View style={styles.card}>
            <Text style={styles.sectionTitle}>
              Active Job • {activeBooking.status} ({activeBooking.bookingMode})
            </Text>
            <Text style={styles.meta}>
              Customer: {activeBooking.customerName} ({activeBooking.customerPhone})
            </Text>
            <Text style={styles.meta}>Location: {activeBooking.pickupAddress}</Text>
            {activeBooking.dropAddress && (
              <Text style={styles.meta}>Drop: {activeBooking.dropAddress}</Text>
            )}

            {activeBooking.status === 'DRIVER_ASSIGNED' && (
              <TouchableOpacity style={styles.primaryBtn} onPress={markArrived}>
                <Text style={styles.primaryBtnText}>I Have Arrived</Text>
              </TouchableOpacity>
            )}

            {activeBooking.status === 'DRIVER_ARRIVED' && (
              <View style={{ marginTop: 12 }}>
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
                  <Text style={styles.primaryBtnText}>Verify OTP & Start</Text>
                </TouchableOpacity>
              </View>
            )}

            {(activeBooking.status === 'IN_PROGRESS' || activeBooking.status === 'PAUSED') && (
              <View style={{ marginTop: 12, gap: 10 }}>
                {activeBooking.bookingMode === 'HOURLY_SITE' && (
                  <TouchableOpacity
                    style={styles.secondaryBtn}
                    onPress={() =>
                      pauseOrResume(activeBooking.status === 'PAUSED' ? 'resume' : 'pause')
                    }
                  >
                    <Text style={styles.secondaryBtnText}>
                      {activeBooking.status === 'PAUSED' ? 'Resume JCB Work' : 'Pause JCB Work'}
                    </Text>
                  </TouchableOpacity>
                )}
                <TouchableOpacity style={styles.primaryBtn} onPress={completeBooking}>
                  <Text style={styles.primaryBtnText}>
                    {activeBooking.bookingMode === 'HOURLY_SITE' ? 'End Work & Bill' : 'Complete Ride'}
                  </Text>
                </TouchableOpacity>
              </View>
            )}

            {activeBooking.status === 'COMPLETED' && (
              <View style={{ marginTop: 12 }}>
                <Text style={styles.fareText}>Collect Final Fare: ₹{activeBooking.finalFare}</Text>
                <TouchableOpacity style={styles.primaryBtn} onPress={confirmPayment}>
                  <Text style={styles.primaryBtnText}>Confirm Cash / UPI Received</Text>
                </TouchableOpacity>
              </View>
            )}
          </View>
        )}

        {/* Driver Ride / Job History */}
        <View style={styles.card}>
          <Text style={styles.sectionTitle}>Ride History ({history.length})</Text>
          {history.length === 0 ? (
            <Text style={styles.meta}>No completed rides or jobs yet.</Text>
          ) : (
            history.map((b) => (
              <View
                key={b.id}
                style={{
                  borderTopWidth: 1,
                  borderTopColor: '#1e293b',
                  paddingTop: 10,
                  marginTop: 10,
                }}
              >
                <Text style={{ color: '#f8fafc', fontWeight: '700', fontSize: 13 }}>
                  {b.categoryName} • {b.status}
                </Text>
                <Text style={styles.meta}>Customer: {b.customerName}</Text>
                <Text style={styles.meta}>From: {b.pickupAddress}</Text>
                {b.dropAddress && <Text style={styles.meta}>To: {b.dropAddress}</Text>}
                <Text style={{ color: '#10b981', fontWeight: '700', fontSize: 13 }}>
                  Earned: ₹{b.driverEarning ?? b.finalFare ?? b.estimatedFare}
                </Text>
              </View>
            ))
          )}
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#020617', padding: 16 },
  scroll: { gap: 14, paddingBottom: 40 },
  headerRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  onlineBox: { alignItems: 'center', gap: 4 },
  brand: { color: '#f8fafc', fontSize: 22, fontWeight: '800' },
  sub: { color: '#94a3b8', fontSize: 12, marginTop: 2 },
  card: {
    backgroundColor: '#0f172a',
    borderRadius: 16,
    padding: 16,
    borderWidth: 1,
    borderColor: '#1e293b',
  },
  sectionTitle: { color: '#f8fafc', fontSize: 15, fontWeight: '700', marginBottom: 6 },
  alertTitle: { color: '#f59e0b', fontSize: 14, fontWeight: '800', marginBottom: 6 },
  meta: { color: '#cbd5e1', fontSize: 13, marginBottom: 4 },
  fareText: { color: '#10b981', fontSize: 18, fontWeight: '800', marginVertical: 8 },
  statsRow: { flexDirection: 'row', gap: 10 },
  statCard: {
    flex: 1,
    backgroundColor: '#0f172a',
    borderRadius: 12,
    padding: 12,
    borderWidth: 1,
    borderColor: '#1e293b',
  },
  statLabel: { color: '#94a3b8', fontSize: 11 },
  statVal: { color: '#f8fafc', fontSize: 18, fontWeight: '800', marginTop: 4 },
  input: {
    backgroundColor: '#1e293b',
    color: '#fff',
    borderRadius: 10,
    padding: 12,
    marginTop: 10,
    fontSize: 14,
  },
  rowBtns: { flexDirection: 'row', gap: 10, marginTop: 10 },
  primaryBtn: {
    backgroundColor: '#f59e0b',
    borderRadius: 10,
    paddingVertical: 13,
    alignItems: 'center',
    marginTop: 10,
  },
  primaryBtnText: { color: '#020617', fontWeight: '800', fontSize: 14 },
  secondaryBtn: {
    backgroundColor: '#1e293b',
    borderRadius: 10,
    paddingVertical: 13,
    alignItems: 'center',
    marginTop: 10,
  },
  secondaryBtnText: { color: '#e2e8f0', fontWeight: '700', fontSize: 14 },
});
