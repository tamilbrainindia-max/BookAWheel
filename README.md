# BookAWheel — Zero-Cost Multi-Vehicle Rental Platform

All-in-one booking & live GPS tracking platform for **Auto, Car, Van, JCB, and Tractor** built with a **100% free open-source stack**.

## Monorepo Structure
- `packages/shared` — Shared TypeScript types, booking state machine & Socket.IO contracts
- `apps/api` — Node.js + Express + PostgreSQL (PostGIS) + Redis (GEO) + Socket.IO + Free OSRM Routing
- `apps/admin-web` — React + Vite + Tailwind + Free OpenStreetMap/Leaflet Live Fleet Map
- `apps/driver-app` — React Native (Expo) Driver App with Foreground/Background GPS Tracking & JCB Work Timer
- `apps/customer-app` — React Native (Expo) Customer App with Adaptive Booking & Free 4-Digit Start-Ride OTP

## Quick Start

```powershell
# 1. Start PostgreSQL (PostGIS) + Redis via Docker
docker compose up -d

# 2. Install all workspace dependencies
npm install

# 3. Build shared types, run DB migrations & seed demo data
npm run build:shared
npm run db:migrate
npm run db:seed

# 4. Run Backend API (http://localhost:4000)
npm run dev:api

# 5. Run Admin Panel (http://localhost:5173)
npm run dev:admin

# 6. Run Mobile Apps (Expo)
npm run dev:driver
npm run dev:customer
```

## Hybrid Maps Setup (Zero Cost Now, 1-Line Google Upgrade Later)
- **Default (₹0):** OpenStreetMap (Nominatim) search + OSRM routing + Leaflet live fleet/tracking maps + free Google Maps turn-by-turn navigation deep link for drivers.
- **Upgrade to Google Places Search:** Paste your key into `apps/api/.env`:
  ```env
  GOOGLE_MAPS_API_KEY=your_google_maps_api_key_here
  ```
  Restart the API — `/api/v1/maps/search` and `/api/v1/maps/reverse` will automatically switch to Google Places/Geocoding while keeping your Admin Fleet Map, OSRM routing, and Driver Google Maps Navigation 100% free.

## Demo Credentials (PIN: `1234`)
- **Admin:** `9999999999` / `1234`
- **Customer:** `9000000001` / `1234`
- **Auto Driver:** `9000000002` / `1234`
- **JCB Operator:** `9000000003` / `1234`
