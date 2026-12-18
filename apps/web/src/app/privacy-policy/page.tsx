import type { Metadata } from 'next';
import { SITE } from '@/lib/seo-data';

export const metadata: Metadata = {
  title: 'Privacy Policy | BookAWheel',
  description:
    'Read the official BOOKAWHEEL Privacy Policy covering customer bookings, driver KYC documents, live GPS location usage, and data deletion requests.',
  alternates: { canonical: `${SITE.url}/privacy-policy/` },
};

export default function PrivacyPolicyPage() {
  return (
    <article className="mx-auto max-w-3xl px-4 py-12 sm:px-6">
      <h1 className="text-3xl font-black text-slate-50">Privacy Policy</h1>
      <p className="mt-2 text-xs text-slate-400">
        Effective Date: December 2026 • {SITE.legalName} ({SITE.msme})
      </p>

      <div className="mt-6 space-y-5 rounded-2xl border border-slate-800 bg-slate-900/70 p-6 text-sm leading-relaxed text-slate-300 sm:p-8">
        <p>
          <strong>BOOKAWHEEL</strong> collects only the information strictly required to fulfill
          vehicle and heavy-equipment rental bookings: customer and driver name, mobile number,
          pickup/drop or work-site GPS coordinates, and driver KYC documents (Driving License,
          Vehicle RC, and Insurance).
        </p>
        <p>
          <strong>Live GPS Location:</strong> Driver live GPS location is used exclusively to match
          nearby rental requests and display active trip tracking to the assigned customer. We never
          sell or rent personal data to third-party advertisers.
        </p>
        <p>
          <strong>Account &amp; Data Deletion:</strong> To request account deletion or export of
          your booking history, email{' '}
          <a href={`mailto:${SITE.email}`} className="font-bold text-amber-400 hover:underline">
            {SITE.email}
          </a>{' '}
          or call{' '}
          <a href={SITE.phoneHref} className="font-bold text-amber-400 hover:underline">
            {SITE.phone}
          </a>
          .
        </p>
      </div>
    </article>
  );
}
