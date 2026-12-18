import React, { useEffect, useRef, useState } from 'react';
import {
  Alert,
  SafeAreaView,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { StatusBar } from 'expo-status-bar';
import * as Location from 'expo-location';
import { io, Socket } from 'socket.io-client';
import { API_BASE, apiRequest } from './src/lib/api';

export default function App() {
  const [token, setToken] = useState<string | null>(null);
  const [authMode, setAuthMode] = useState<'login' | 'register'>('login');
  const [nameInput, setNameInput] = useState('');
  const [phone, setPhone] = useState('9000000001');
  const [pin, setPin] = useState('1234');
  const [customerName, setCustomerName] = useState('');

  const [categories, setCategories] = useState<any[]>([]);
  const [selectedCat, setSelectedCat] = useState<any>(null);

  const [pickupAddress, setPickupAddress] = useState('');
  const [pickupCoords, setPickupCoords] = useState<{ lat: number; lng: number } | null>(null);
  const [dropAddress, setDropAddress] = useState('');
  const [dropCoords, setDropCoords] = useState<{ lat: number; lng: number } | null>(null);
  const [locLoading, setLocLoading] = useState(false);
  const [locStatus, setLocStatus] = useState('');
  const [pickupSuggestions, setPickupSuggestions] = useState<Array<{ displayName: string; lat: number; lng: number }>>([]);
  const [dropSuggestions, setDropSuggestions] = useState<Array<{ displayName: string; lat: number; lng: number }>>([]);
  const [estimatedHours, setEstimatedHours] = useState('2');
  const [workNotes, setWorkNotes] = useState('');

  const [estimate, setEstimate] = useState<any>(null);
  const [activeBooking, setActiveBooking] = useState<any>(null);
  const [history, setHistory] = useState<any[]>([]);
  const [driverLiveLoc, setDriverLiveLoc] = useState<{
    lat: number;
    lng: number;
    speed: number;
    heading: number;
  } | null>(null);

  const socketRef = useRef<Socket | null>(null);

  async function detectCurrentLocation(authToken: string | null) {
    setLocLoading(true);
    setLocStatus('Detecting your live GPS location...');
    try {
      const enabled = await Location.hasServicesEnabledAsync();
      if (!enabled) {
        setLocStatus('Location (GPS) is turned off on your phone.');
        Alert.alert('Enable GPS', 'Please turn on Location / GPS on your phone and tap "Use My Current Location".');
        return;
      }

      const perm = await Location.requestForegroundPermissionsAsync();
      if (perm.status !== 'granted') {
        setLocStatus('Location permission denied.');
        Alert.alert('Permission Needed', 'Allow location permission so BookAWheel can detect your pickup address.');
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
        setLocStatus('Could not get GPS lock. Try outdoors or type your address.');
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
      setLocStatus('Live GPS detected');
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
      const res = await apiRequest<{ results: Array<{ displayName: string; lat: number; lng: number }> }>(
        `/api/v1/maps/search?q=${encodeURIComponent(query.trim())}${bias}`,
        token
      );
      if (target === 'pickup') setPickupSuggestions(res.results || []);
      else setDropSuggestions(res.results || []);
    } catch {
      // Ignore transient search errors while typing
    }
  }

  async function initAfterAuth(authToken: string, userName: string) {
    setToken(authToken);
    setCustomerName(userName);

    const catRes = await apiRequest<{ categories: any[] }>('/api/v1/categories', authToken);
    setCategories(catRes.categories);
    if (catRes.categories.length > 0) setSelectedCat(catRes.categories[0]);

    const histRes = await apiRequest<{ bookings: any[] }>('/api/v1/bookings', authToken);
    setHistory(histRes.bookings);

    await detectCurrentLocation(authToken);
  }

  async function handleLogin() {
    try {
      const res = await apiRequest<{ token: string; user: any }>('/api/v1/auth/login', null, {
        method: 'POST',
        body: JSON.stringify({ phone, pin }),
      });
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
        body: JSON.stringify({ name: nameInput.trim(), phone: phone.trim(), pin, role: 'CUSTOMER' }),
      });
      await initAfterAuth(res.token, res.user.name);
    } catch (err) {
      Alert.alert('Registration Failed', (err as Error).message);
    }
  }

  useEffect(() => {
    if (!token) return;
    const socket = io(API_BASE, { auth: { token } });
    socketRef.current = socket;

    socket.on('booking:updated', (updated: any) => {
      setActiveBooking((prev: any) => (prev && prev.id === updated.id ? { ...prev, ...updated } : updated));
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

  async function fetchEstimate() {
    if (!selectedCat || !token) return;
    if (!pickupCoords) {
      Alert.alert('Pickup Needed', 'Tap "Use My Current Location" or select a pickup place from suggestions.');
      return;
    }
    const isHourly = selectedCat.bookingMode === 'HOURLY_SITE';
    if (!isHourly && !dropCoords) {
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
          ...(isHourly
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
    if (!selectedCat || !token) return;
    if (!pickupCoords || !pickupAddress.trim()) {
      Alert.alert('Pickup Needed', 'Tap "Use My Current Location" or select a pickup place from suggestions.');
      return;
    }
    const isHourly = selectedCat.bookingMode === 'HOURLY_SITE';
    if (!isHourly && (!dropCoords || !dropAddress.trim())) {
      Alert.alert('Drop Location Needed', 'Type your drop location and tap a suggested place.');
      return;
    }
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
            pickupAddress,
            ...(isHourly
              ? { estimatedHours: Number(estimatedHours) || 1, workNotes }
              : { dropLat: dropCoords!.lat, dropLng: dropCoords!.lng, dropAddress }),
            paymentMethod: 'CASH',
          }),
        }
      );
      setActiveBooking(res.booking);
      socketRef.current?.emit('booking:join', res.booking.id);
    } catch (err) {
      Alert.alert('Booking Failed', (err as Error).message);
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

  if (!token) {
    return (
      <SafeAreaView style={styles.container}>
        <StatusBar style="light" />
        <View style={styles.card}>
          <Text style={styles.brand}>BookAWheel</Text>
          <Text style={styles.sub}>Book Auto, Car, Van, JCB & Tractor in 1 App</Text>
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
              {authMode === 'login' ? 'Sign In' : 'Create Account'}
            </Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={styles.secondaryBtn}
            onPress={() => setAuthMode(authMode === 'login' ? 'register' : 'login')}
          >
            <Text style={styles.secondaryBtnText}>
              {authMode === 'login' ? 'New User? Register Here' : 'Already Registered? Sign In'}
            </Text>
          </TouchableOpacity>
        </View>
      </SafeAreaView>
    );
  }

  const isHourlyMode = selectedCat?.bookingMode === 'HOURLY_SITE';

  return (
    <SafeAreaView style={styles.container}>
      <StatusBar style="light" />
      <ScrollView contentContainerStyle={styles.scroll}>
        <Text style={styles.brand}>Hi, {customerName}</Text>
        <Text style={styles.sub}>Choose a vehicle to book instantly</Text>

        {/* Active Booking & Live Tracking */}
        {activeBooking ? (
          <View style={[styles.card, { borderColor: '#f59e0b', borderWidth: 1.5 }]}>
            <Text style={styles.sectionTitle}>
              {activeBooking.categoryName} • {activeBooking.status}
            </Text>

            {/* FREE 4-Digit Start-Ride OTP (Customer shares verbally with driver) */}
            {activeBooking.startOtp &&
              ['SEARCHING', 'DRIVER_ASSIGNED', 'DRIVER_ARRIVED'].includes(activeBooking.status) && (
                <View style={styles.otpBanner}>
                  <Text style={styles.otpLabel}>START-RIDE OTP (Share with driver at pickup)</Text>
                  <Text style={styles.otpCode}>{activeBooking.startOtp}</Text>
                </View>
              )}

            <Text style={styles.meta}>Pickup / Site: {activeBooking.pickupAddress}</Text>
            {activeBooking.dropAddress && (
              <Text style={styles.meta}>Drop: {activeBooking.dropAddress}</Text>
            )}
            {activeBooking.driverName && (
              <Text style={styles.meta}>
                Driver: {activeBooking.driverName} ({activeBooking.driverPhone}) •{' '}
                {activeBooking.vehicleRegNumber}
              </Text>
            )}

            {/* Live Driver GPS Feed */}
            <View style={styles.liveBox}>
              <Text style={styles.liveTitle}>Live Vehicle GPS Tracking</Text>
              <Text style={styles.meta}>
                {driverLiveLoc
                  ? `Driver Live Position: ${driverLiveLoc.lat.toFixed(5)}, ${driverLiveLoc.lng.toFixed(5)} (${driverLiveLoc.speed.toFixed(1)} m/s)`
                  : activeBooking.status === 'SEARCHING'
                    ? 'Searching nearby verified drivers...'
                    : 'Waiting for driver GPS update...'}
              </Text>
            </View>

            <Text style={styles.fareText}>
              {activeBooking.finalFare
                ? `Final Fare: ₹${activeBooking.finalFare}`
                : `Estimated Fare: ₹${activeBooking.estimatedFare}`}
            </Text>

            {['SEARCHING', 'DRIVER_ASSIGNED', 'DRIVER_ARRIVED'].includes(activeBooking.status) && (
              <TouchableOpacity style={styles.secondaryBtn} onPress={cancelBooking}>
                <Text style={styles.secondaryBtnText}>Cancel Booking</Text>
              </TouchableOpacity>
            )}

            {['COMPLETED', 'PAID'].includes(activeBooking.status) && (
              <TouchableOpacity
                style={styles.primaryBtn}
                onPress={() => {
                  setActiveBooking(null);
                  setDriverLiveLoc(null);
                }}
              >
                <Text style={styles.primaryBtnText}>Book Another Vehicle</Text>
              </TouchableOpacity>
            )}
          </View>
        ) : (
          <>
            {/* Vehicle Category Picker */}
            <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginVertical: 4 }}>
              {categories.map((cat) => {
                const active = selectedCat?.id === cat.id;
                return (
                  <TouchableOpacity
                    key={cat.id}
                    onPress={() => {
                      setSelectedCat(cat);
                      setEstimate(null);
                    }}
                    style={[styles.catChip, active && styles.catChipActive]}
                  >
                    <Text style={[styles.catTitle, active && { color: '#020617' }]}>{cat.name}</Text>
                    <Text style={[styles.catSub, active && { color: '#1e293b' }]}>
                      {cat.bookingMode === 'HOURLY_SITE'
                        ? `₹${cat.perHourRate}/hr`
                        : `From ₹${cat.baseFare}`}
                    </Text>
                  </TouchableOpacity>
                );
              })}
            </ScrollView>

            {/* Adaptive Booking Form */}
            <View style={styles.card}>
              <Text style={styles.sectionTitle}>
                {isHourlyMode ? 'Work-Site Details (Hourly Billing)' : 'Trip Details'}
              </Text>

              <TouchableOpacity
                style={[styles.secondaryBtn, { marginBottom: 10, borderColor: '#f59e0b', borderWidth: 1 }]}
                onPress={() => detectCurrentLocation(token)}
                disabled={locLoading}
              >
                <Text style={[styles.secondaryBtnText, { color: '#fbbf24' }]}>
                  {locLoading ? 'Detecting GPS Location...' : '📍 Use My Current Location'}
                </Text>
              </TouchableOpacity>
              {!!locStatus && <Text style={[styles.meta, { marginBottom: 8 }]}>{locStatus}</Text>}

              <TextInput
                style={styles.input}
                placeholder={isHourlyMode ? 'Search Work-Site Address' : 'Search Pickup Address'}
                placeholderTextColor="#64748b"
                value={pickupAddress}
                onChangeText={(txt) => searchPlaces(txt, 'pickup')}
              />
              {pickupSuggestions.map((s, idx) => (
                <TouchableOpacity
                  key={`p-${idx}`}
                  style={{
                    backgroundColor: '#020617',
                    borderColor: '#334155',
                    borderWidth: 1,
                    borderRadius: 8,
                    padding: 10,
                    marginBottom: 6,
                  }}
                  onPress={() => {
                    setPickupAddress(s.displayName);
                    setPickupCoords({ lat: s.lat, lng: s.lng });
                    setPickupSuggestions([]);
                    setEstimate(null);
                  }}
                >
                  <Text style={{ color: '#e2e8f0', fontSize: 12 }}>📍 {s.displayName}</Text>
                </TouchableOpacity>
              ))}

              {isHourlyMode ? (
                <>
                  <TextInput
                    style={styles.input}
                    placeholder="Estimated Hours (e.g. 2)"
                    placeholderTextColor="#64748b"
                    keyboardType="numeric"
                    value={estimatedHours}
                    onChangeText={setEstimatedHours}
                  />
                  <TextInput
                    style={styles.input}
                    placeholder="Work Notes (e.g. Foundation digging)"
                    placeholderTextColor="#64748b"
                    value={workNotes}
                    onChangeText={setWorkNotes}
                  />
                </>
              ) : (
                <>
                  <TextInput
                    style={styles.input}
                    placeholder="Search Drop Address (e.g. Vallioor Bus Stand)"
                    placeholderTextColor="#64748b"
                    value={dropAddress}
                    onChangeText={(txt) => searchPlaces(txt, 'drop')}
                  />
                  {dropSuggestions.map((s, idx) => (
                    <TouchableOpacity
                      key={`d-${idx}`}
                      style={{
                        backgroundColor: '#020617',
                        borderColor: '#334155',
                        borderWidth: 1,
                        borderRadius: 8,
                        padding: 10,
                        marginBottom: 6,
                      }}
                      onPress={() => {
                        setDropAddress(s.displayName);
                        setDropCoords({ lat: s.lat, lng: s.lng });
                        setDropSuggestions([]);
                        setEstimate(null);
                      }}
                    >
                      <Text style={{ color: '#e2e8f0', fontSize: 12 }}>🏁 {s.displayName}</Text>
                    </TouchableOpacity>
                  ))}
                </>
              )}

              {estimate && (
                <View style={styles.estimateBox}>
                  <Text style={styles.fareText}>Est. Fare: ₹{estimate.estimatedFare}</Text>
                  <Text style={styles.meta}>
                    {estimate.bookingMode === 'HOURLY_SITE'
                      ? `Hourly site rate • ${estimate.nearbyDriversCount} nearby operators`
                      : `${estimate.distanceKm} km (~${estimate.durationMin} min) • ${estimate.nearbyDriversCount} nearby drivers`}
                  </Text>
                </View>
              )}

              <View style={{ flexDirection: 'row', gap: 10 }}>
                <TouchableOpacity style={[styles.secondaryBtn, { flex: 1 }]} onPress={fetchEstimate}>
                  <Text style={styles.secondaryBtnText}>Check Fare</Text>
                </TouchableOpacity>
                <TouchableOpacity style={[styles.primaryBtn, { flex: 1 }]} onPress={createBooking}>
                  <Text style={styles.primaryBtnText}>Book Now</Text>
                </TouchableOpacity>
              </View>
            </View>

            {/* Ride History */}
            <View style={styles.card}>
              <Text style={styles.sectionTitle}>Ride History ({history.length})</Text>
              {history.length === 0 ? (
                <Text style={styles.meta}>No past bookings yet.</Text>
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
                    <Text style={styles.meta}>From: {b.pickupAddress}</Text>
                    {b.dropAddress && <Text style={styles.meta}>To: {b.dropAddress}</Text>}
                    <Text style={{ color: '#10b981', fontWeight: '700', fontSize: 13 }}>
                      ₹{b.finalFare ?? b.estimatedFare}
                    </Text>
                  </View>
                ))
              )}
            </View>
          </>
        )}
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#020617', padding: 16 },
  scroll: { gap: 14, paddingBottom: 40 },
  brand: { color: '#f8fafc', fontSize: 22, fontWeight: '800' },
  sub: { color: '#94a3b8', fontSize: 12 },
  card: {
    backgroundColor: '#0f172a',
    borderRadius: 16,
    padding: 16,
    borderWidth: 1,
    borderColor: '#1e293b',
  },
  sectionTitle: { color: '#f8fafc', fontSize: 15, fontWeight: '700', marginBottom: 8 },
  meta: { color: '#cbd5e1', fontSize: 13, marginBottom: 4 },
  fareText: { color: '#10b981', fontSize: 18, fontWeight: '800', marginVertical: 6 },
  catChip: {
    backgroundColor: '#0f172a',
    borderWidth: 1,
    borderColor: '#334155',
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 10,
    marginRight: 10,
  },
  catChipActive: { backgroundColor: '#f59e0b', borderColor: '#f59e0b' },
  catTitle: { color: '#f8fafc', fontWeight: '700', fontSize: 13 },
  catSub: { color: '#94a3b8', fontSize: 11, marginTop: 2 },
  otpBanner: {
    backgroundColor: '#1e293b',
    borderRadius: 12,
    padding: 12,
    alignItems: 'center',
    marginBottom: 10,
    borderWidth: 1,
    borderColor: '#f59e0b',
  },
  otpLabel: { color: '#f59e0b', fontSize: 11, fontWeight: '700' },
  otpCode: { color: '#fff', fontSize: 28, fontWeight: '900', letterSpacing: 6, marginTop: 4 },
  liveBox: {
    backgroundColor: '#1e293b',
    borderRadius: 10,
    padding: 10,
    marginVertical: 8,
  },
  liveTitle: { color: '#38bdf8', fontSize: 12, fontWeight: '700', marginBottom: 4 },
  estimateBox: {
    backgroundColor: '#022c22',
    borderRadius: 10,
    padding: 10,
    marginTop: 10,
  },
  input: {
    backgroundColor: '#1e293b',
    color: '#fff',
    borderRadius: 10,
    padding: 12,
    marginTop: 10,
    fontSize: 14,
  },
  primaryBtn: {
    backgroundColor: '#f59e0b',
    borderRadius: 10,
    paddingVertical: 13,
    alignItems: 'center',
    marginTop: 12,
  },
  primaryBtnText: { color: '#020617', fontWeight: '800', fontSize: 14 },
  secondaryBtn: {
    backgroundColor: '#1e293b',
    borderRadius: 10,
    paddingVertical: 13,
    alignItems: 'center',
    marginTop: 12,
  },
  secondaryBtnText: { color: '#e2e8f0', fontWeight: '700', fontSize: 14 },
});
