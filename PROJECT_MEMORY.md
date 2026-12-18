# BookAWheel — Project Memory & Architecture Decisions

## Project Overview
- **Brand Name:** BookAWheel (English, pan-India ready; `.com`, `.in`, `.app` available)
- **Location:** `D:\bookawheel` (npm workspaces monorepo; Expo mobile apps managed separately from root workspaces to prevent Metro hoisting conflicts)
- **Goal:** Zero-cost, all-in-one rental & booking platform for **Auto, Car, Van, JCB, and Tractor** with live mobile GPS tracking.

## Tech Stack (Zero-Cost Default)
- **Backend (`apps/api`):** Node.js + Express + TypeScript + PostgreSQL 16 (PostGIS) + Redis 7 (GEO) + Socket.IO + Zod + JWT
- **Admin Panel (`apps/admin-web`):** React + Vite + TypeScript + Tailwind CSS + Leaflet (OpenStreetMap)
  - Also includes live browser-testable views:
    - Admin Panel: `http://localhost:5173`
    - Driver Live GPS App: `http://localhost:5173/#driver`
    - Customer Booking App: `http://localhost:5173/#customer`
- **Mobile Apps:** React Native (Expo SDK 58 + TypeScript) in `apps/driver-app` and `apps/customer-app`
- **Shared Types (`packages/shared`):** Booking FSM, DTOs, Socket.IO event contracts

## Local Ports & Demo Credentials
- **PostgreSQL (PostGIS):** `localhost:5439` (Docker `bookawheel-postgres`, DB `bookawheel`, user `bookawheel`)
- **Redis:** `localhost:6379` (Docker `bookawheel-redis`)
- **Backend API + Socket.IO:** `http://localhost:4500`
- **Admin / Web Apps:** `http://localhost:5173`
- **Node SSL Note (Windows):** Use `$env:NODE_OPTIONS='--use-system-ca'` when running `npm install` on this machine.
- **Seeded Demo Accounts (PIN: `1234`):**
  - Admin: `9999999999`
  - Customer: `9000000001`
  - Auto Driver: `9000000002`
  - JCB Operator: `9000000003`

## Core Domain Rules Built
1. **Dual Booking Modes:**
   - `POINT_TO_POINT` / `PACKAGE` (Auto, Car, Van): Pickup + Drop, OSRM route distance/time fare.
   - `HOURLY_SITE` (JCB, Tractor): Single work-site pin, mobilization fee + hourly rate, live work timer (`booking_work_logs` with `STARTED`, `PAUSED`, `RESUMED`, `ENDED`).
2. **Free 4-Digit Start-Ride OTP (₹0):**
   - Generated server-side (`crypto.randomInt(1000, 9999)`), shown **only** to Customer, verified by Driver on `POST /api/v1/bookings/:id/start` (never sent via paid SMS).
3. **Dual Driver Billing Models (Selected by Admin on KYC Approval):**
   - **`COMMISSION`:** Tracks `commission_due` vs. `credit_limit` (e.g., ₹500). Auto-blocks going online / accepting bookings when `commission_due >= credit_limit`. Driver sees prominent **Payment Pending** banner. Admin settles via UPI/Cash in **Collections** tab.
   - **`SUBSCRIPTION`:** 0% commission per ride (driver keeps 100%). Admin activates 7-day (₹149) / 30-day (₹499) passes. Auto-blocks when `subscription_expires_at` passes.
4. **Pre-Booking (Scheduled) 5-Hour Admin-First Window + 30-Min Reminder:**
   - Pre-bookings use dedicated status `SCHEDULED` (`is_scheduled = TRUE`).
   - **> 5 hours before `scheduled_at`:** Visible and assignable **only to Admin** (`/api/v1/admin/prebookings`); hidden from drivers and blocked (`403`) on driver accept.
   - **≤ 5 hours before `scheduled_at` (if unassigned):** Automatically opens in `/api/v1/bookings/scheduled/open` for eligible drivers to claim.
   - **30 minutes before `scheduled_at`:** Background scheduler (`reminder.service.ts`) fires FCM Push + Socket.IO reminder once (`reminder_sent_at`).
5. **Hybrid Maps Setup (₹0 Now, 1-Line Google Upgrade Later):**
   - Today: Free OpenStreetMap (Nominatim) search/reverse-geocode + Free OSRM routing + Free Leaflet live maps + optional Customer "Pick Exact Location on Map" + Free Google Maps turn-by-turn deep link for drivers.
   - Later: Paste `GOOGLE_MAPS_API_KEY=...` in `apps/api/.env` and restart API — `/api/v1/maps/search` and `/api/v1/maps/reverse` auto-switch to Google Places/Geocoding while keeping Admin Fleet Map, OSRM routing, and Driver Navigation free.
6. **Meta WhatsApp Cloud API Login OTP (Pluggable, ₹0 Dev Mock Today):**
   - Endpoints: `POST /api/v1/auth/request-otp` & `POST /api/v1/auth/verify-otp` (Redis-backed 5-min TTL, 30s cooldown, max 5 attempts).
   - Udyam MSME Registration: `UDYAM-TN-18-0116620` (`BOOKAWHEEL`, Proprietary, Services, NIC `62099`).
   - Meta Business Portfolio: `Bookawheel` (Business ID: `957209574025843`, Business Verification submitted & **In review**).
   - Meta Developer App: `BAW Rentals` (App ID: `3118406735217794`, WhatsApp Cloud API).
   - Official Landing Page: `https://tamilbrainindia-max.github.io/BookAWheel/` (`docs/index.html`).
   - Once Meta approves, paste `WHATSAPP_PHONE_NUMBER_ID`, `WHATSAPP_ACCESS_TOKEN`, and `WHATSAPP_OTP_TEMPLATE_NAME` into `apps/api/.env`.
