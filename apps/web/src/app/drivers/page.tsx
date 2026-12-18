import type { Metadata } from 'next';
import { CheckCircle2, Download } from 'lucide-react';
import { SITE } from '@/lib/seo-data';

export const metadata: Metadata = {
  title: 'Attach Auto, Cab, Van, JCB or Tractor — 0% Commission Pass | BookAWheel',
  description:
    'Join BookAWheel as a Driver or JCB/Tractor Operator in Tirunelveli & Tamil Nadu. Choose flexible commission or a 0%-Commission Weekly/Monthly Pass and keep 100% of fares.',
  alternates: { canonical: `${SITE.url}/drivers/` },
};

export default function DriversPage() {
  return (
    <article className="mx-auto max-w-5xl px-4 py-12 sm:px-6">
      <div className="rounded-3xl border border-slate-800 bg-slate-900/70 p-6 sm:p-10">
        <span className="rounded-full bg-emerald-500/15 px-3 py-1 text-xs font-bold uppercase tracking-wider text-emerald-300">
          Driver &amp; Operator Partners
        </span>
        <h1 className="mt-4 text-3xl font-black text-slate-50 sm:text-4xl">
          Attach Your Auto, Car, Van, JCB or Tractor &amp; Keep 100% of Fares
        </h1>
        <p className="mt-4 max-w-3xl text-base text-slate-300">
          BookAWheel gives local drivers and heavy-equipment owners fair, transparent earnings with
          instant KYC onboarding and zero hidden deductions.
        </p>

        <div className="mt-6 flex flex-wrap gap-3">
          <a
            href={SITE.driverApkUrl}
            className="inline-flex items-center gap-2 rounded-xl bg-amber-500 px-5 py-3 text-sm font-bold text-slate-950 transition hover:bg-amber-400"
          >
            <Download className="h-4 w-4" />
            Download Driver APK
          </a>
          <a
            href={SITE.webDriverUrl}
            className="inline-flex items-center gap-2 rounded-xl border border-slate-700 bg-slate-950 px-5 py-3 text-sm font-bold text-slate-100 transition hover:border-amber-500/60"
          >
            Open Driver Web App →
          </a>
        </div>
      </div>

      <div className="mt-8 grid gap-6 md:grid-cols-2">
        <div className="rounded-2xl border border-amber-500/40 bg-amber-500/10 p-6">
          <h2 className="text-xl font-bold text-amber-300">0% Commission Subscription Pass</h2>
          <p className="mt-2 text-sm text-slate-200">
            Pay a flat pass fee and keep <strong>100% of every customer fare</strong> — ideal for
            active full-time Auto, Cab, JCB, and Tractor owners.
          </p>
          <ul className="mt-4 space-y-2 text-sm text-slate-200">
            <li className="flex items-center gap-2">
              <CheckCircle2 className="h-4 w-4 text-amber-400" /> 7-Day Pass: ₹149 (0% commission)
            </li>
            <li className="flex items-center gap-2">
              <CheckCircle2 className="h-4 w-4 text-amber-400" /> 30-Day Pass: ₹499 (0% commission)
            </li>
            <li className="flex items-center gap-2">
              <CheckCircle2 className="h-4 w-4 text-amber-400" /> Direct Cash &amp; UPI collection
              from customers
            </li>
          </ul>
        </div>

        <div className="rounded-2xl border border-slate-800 bg-slate-900/60 p-6">
          <h2 className="text-xl font-bold text-slate-50">Flexible Per-Ride Commission</h2>
          <p className="mt-2 text-sm text-slate-300">
            Great for part-time drivers — pay nothing upfront and settle small commission dues via
            UPI/Cash only when you complete bookings.
          </p>
          <ul className="mt-4 space-y-2 text-sm text-slate-300">
            <li className="flex items-center gap-2">
              <CheckCircle2 className="h-4 w-4 text-emerald-400" /> ₹0 joining fee
            </li>
            <li className="flex items-center gap-2">
              <CheckCircle2 className="h-4 w-4 text-emerald-400" /> Free Google Maps turn-by-turn
              navigation
            </li>
            <li className="flex items-center gap-2">
              <CheckCircle2 className="h-4 w-4 text-emerald-400" /> Automatic 30-min reminders for
              pre-bookings
            </li>
          </ul>
        </div>
      </div>
    </article>
  );
}
