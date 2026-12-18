export type UserRole = 'CUSTOMER' | 'DRIVER' | 'ADMIN';

export type KycStatus = 'PENDING' | 'APPROVED' | 'REJECTED';

export type BookingMode = 'POINT_TO_POINT' | 'PACKAGE' | 'HOURLY_SITE';
export type VehicleGroup = 'PASSENGER' | 'NON_PASSENGER';

export type BookingStatus =
  | 'SCHEDULED'
  | 'SEARCHING'
  | 'DRIVER_ASSIGNED'
  | 'DRIVER_ARRIVED'
  | 'IN_PROGRESS'
  | 'PAUSED'
  | 'COMPLETED'
  | 'PAID'
  | 'CANCELLED_BY_CUSTOMER'
  | 'CANCELLED_BY_DRIVER'
  | 'EXPIRED';

export type PaymentMethod = 'CASH' | 'UPI' | 'ONLINE';
export type PaymentStatus = 'PENDING' | 'PAID';
export type WorkLogEvent = 'STARTED' | 'PAUSED' | 'RESUMED' | 'ENDED';

export interface LatLng {
  lat: number;
  lng: number;
}

export interface VehicleCategoryDTO {
  id: string;
  slug: string;
  name: string;
  vehicleGroup: VehicleGroup;
  capacityLabel: string;
  sortOrder: number;
  bookingMode: BookingMode;
  baseFare: number;
  perKmRate: number;
  perMinRate: number;
  perHourRate: number;
  minHours: number;
  mobilizationFee: number;
  commissionPct: number;
  searchRadiusKm: number;
  icon: string;
  description: string;
  isActive: boolean;
}

export interface DriverLocationPayload {
  driverId: string;
  categoryId?: string;
  bookingId?: string;
  lat: number;
  lng: number;
  heading: number;
  speed: number;
  timestamp: number;
}

export interface BookingDTO {
  id: string;
  customerId: string;
  driverId: string | null;
  vehicleId: string | null;
  categoryId: string;
  categoryName?: string;
  bookingMode: BookingMode;
  status: BookingStatus;
  isScheduled?: boolean;
  scheduledAt?: string | null;
  pickupLat: number;
  pickupLng: number;
  pickupAddress: string;
  dropLat: number | null;
  dropLng: number | null;
  dropAddress: string | null;
  estimatedHours: number | null;
  workNotes: string | null;
  startOtp?: string; // ONLY populated for Customer, NEVER for Driver
  estimatedFare: number;
  finalFare: number | null;
  commissionAmount: number | null;
  driverEarning: number | null;
  distanceKm: number | null;
  workMinutes: number | null;
  paymentMethod: PaymentMethod;
  paymentStatus: PaymentStatus;
  startedAt: string | null;
  completedAt: string | null;
  createdAt: string;
  customerName?: string;
  customerPhone?: string;
  driverName?: string;
  driverPhone?: string;
  vehicleRegNumber?: string;
  vehicleModel?: string;
}

export const SOCKET_EVENTS = {
  // Driver -> Server
  DRIVER_GO_ONLINE: 'driver:go_online',
  DRIVER_GO_OFFLINE: 'driver:go_offline',
  DRIVER_LOCATION_UPDATE: 'driver:location_update',

  // Client -> Server
  BOOKING_JOIN: 'booking:join',
  BOOKING_LEAVE: 'booking:leave',
  ADMIN_JOIN_FLEET: 'admin:join_fleet',

  // Server -> Client
  BOOKING_NEW_REQUEST: 'booking:new_request',
  BOOKING_UPDATED: 'booking:updated',
  BOOKING_DRIVER_LOCATION: 'booking:driver_location',
  ADMIN_FLEET_LOCATION: 'admin:fleet_location',
} as const;

export const ALLOWED_BOOKING_TRANSITIONS: Record<BookingStatus, BookingStatus[]> = {
  SCHEDULED: ['DRIVER_ASSIGNED', 'CANCELLED_BY_CUSTOMER', 'EXPIRED'],
  SEARCHING: ['DRIVER_ASSIGNED', 'CANCELLED_BY_CUSTOMER', 'EXPIRED'],
  DRIVER_ASSIGNED: ['DRIVER_ARRIVED', 'CANCELLED_BY_CUSTOMER', 'CANCELLED_BY_DRIVER'],
  DRIVER_ARRIVED: ['IN_PROGRESS', 'CANCELLED_BY_CUSTOMER', 'CANCELLED_BY_DRIVER'],
  IN_PROGRESS: ['PAUSED', 'COMPLETED'],
  PAUSED: ['IN_PROGRESS', 'COMPLETED'],
  COMPLETED: ['PAID'],
  PAID: [],
  CANCELLED_BY_CUSTOMER: [],
  CANCELLED_BY_DRIVER: [],
  EXPIRED: [],
};
