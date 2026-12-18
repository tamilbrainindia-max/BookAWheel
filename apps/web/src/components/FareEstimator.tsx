'use client';

import { useState } from 'react';
import { SITE } from '@/lib/seo-data';

type VehicleKey = 'auto' | 'car' | 'van' | 'jcb' | 'tractor';

const RATES: Record<
  VehicleKey,
  { label: string; emoji: string; hourly: boolean; base: number; unitRate: number; minUnit: number }
> = {
  auto: { label: 'Auto', emoji: '🛺', hourly: false, base: 40, unitRate: 14, minUnit: 5 },
  car: { label: 'Car', emoji: '🚗', hourly: false, base: 80, unitRate: 18, minUnit: 10 },
  van: { label: 'Van', emoji: '🚐', hourly: false, base: 450, unitRate: 24, minUnit: 15 },
  jcb: { label: 'JCB', emoji: '🚜', hourly: true, base: 300, unitRate: 1100, minUnit: 2 },
  tractor: { label: 'Tractor', emoji: '🌾', hourly: true, base: 200, unitRate: 700, minUnit: 2 },
};

export function FareEstimator() {
  const [type, setType] = useState<VehicleKey>('auto');
  const [units, setUnits] = useState<number>(6);

  const cfg = RATES[type];
  const fare = Math.round(cfg.base + units * cfg.unitRate);

  function selectType(next: VehicleKey) {
    setType(next);
    setUnits(RATES[next].minUnit);
  }

  return (
    <div className="rounded-2xl border border-slate-800 bg-slate-900/90 p-6 shadow-2xl shadow-amber-500/5">
      <div className="flex items-center justify-between border-b border-slate-800 pb-3">
        <span className="text-sm font-bold text-slate-100">Instant Fare Estimator</span>
        <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-500/15 px-2.5 py-0.5 text-xs font-semibold text-emerald-400">
          <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
          Live Rates
        </span>
      </div>

      <div className="mt-4 grid grid-cols-5 gap-1.5">
        {(Object.keys(RATES) as VehicleKey[]).map((key) => (
          <button
            key={key}
            type="button"
            onClick={() => selectType(key)}
            className={`rounded-xl border px-2 py-2 text-center text-xs font-bold transition ${
              type === key
                ? 'border-amber-500 bg-amber-500/15 text-amber-300'
                : 'border-slate-800 bg-slate-950/60 text-slate-400 hover:border-slate-700 hover:text-slate-200'
            }`}
          >
            <div className="text-base">{RATES[key].emoji}</div>
            <div className="mt-0.5">{RATES[key].label}</div>
          </button>
        ))}
      </div>

      <div className="mt-5">
        <div className="flex items-center justify-between text-xs text-slate-400">
          <label htmlFor="fare-slider">
            {cfg.hourly ? 'Estimated Site Work Duration' : 'Estimated Trip Distance'}
          </label>
          <span className="font-bold text-slate-100">
            {units} {cfg.hourly ? (units === 1 ? 'hour' : 'hours') : 'km'}
          </span>
        </div>
        <input
          id="fare-slider"
          type="range"
          min={cfg.hourly ? 1 : 2}
          max={cfg.hourly ? 10 : 60}
          value={units}
          onChange={(e) => setUnits(Number(e.target.value))}
          className="mt-2 w-full accent-amber-500"
        />
      </div>

      <div className="mt-5 rounded-xl border border-amber-500/25 bg-amber-500/10 p-4">
        <div className="text-xs font-medium text-amber-200/80">Estimated Total Fare</div>
        <div className="mt-1 flex items-baseline justify-between">
          <span className="text-3xl font-black text-amber-400">₹{fare.toLocaleString('en-IN')}</span>
          <span className="text-xs text-slate-300">
            {cfg.hourly ? `₹${cfg.base} mob. + ₹${cfg.unitRate}/hr` : `₹${cfg.base} base + ₹${cfg.unitRate}/km`}
          </span>
        </div>
      </div>

      <div className="mt-4 flex flex-col gap-2 sm:flex-row">
        <a
          href={SITE.webCustomerUrl}
          className="flex-1 rounded-xl bg-amber-500 px-4 py-2.5 text-center text-sm font-bold text-slate-950 transition hover:bg-amber-400"
        >
          Book Now in Web App →
        </a>
        <a
          href={SITE.customerApkUrl}
          className="rounded-xl border border-slate-700 bg-slate-950 px-4 py-2.5 text-center text-sm font-semibold text-slate-200 transition hover:border-amber-500/60"
        >
          Download APK
        </a>
      </div>
    </div>
  );
}
