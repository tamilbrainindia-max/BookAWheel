import type { Metadata } from 'next';
import { SITE } from '@/lib/seo-data';

export const metadata: Metadata = {
  title: 'Contact BookAWheel — Official Business & Support (Tirunelveli)',
  description:
    'Contact BOOKAWHEEL (MSME UDYAM-TN-18-0116620) in Eruvadi, Tirunelveli, Tamil Nadu. Call +91 96293 49566 for bookings, driver KYC onboarding, or fleet support.',
  alternates: { canonical: `${SITE.url}/contact/` },
};

export default function ContactPage() {
  return (
    <article className="mx-auto max-w-3xl px-4 py-12 sm:px-6">
      <h1 className="text-3xl font-black text-slate-50">Official Business &amp; Contact</h1>
      <p className="mt-3 text-sm text-slate-300">
        Reach our local Tirunelveli dispatch and onboarding team for ride support, JCB/Tractor
        bookings, or driver KYC verification.
      </p>

      <div className="mt-8 rounded-2xl border border-slate-800 bg-slate-900/70 p-6 sm:p-8">
        <dl className="divide-y divide-slate-800 text-sm">
          <div className="py-3.5 sm:grid sm:grid-cols-3">
            <dt className="font-semibold text-slate-400">Legal Enterprise Name</dt>
            <dd className="mt-1 font-bold text-slate-100 sm:col-span-2 sm:mt-0">
              {SITE.legalName} (Proprietary — Micro Enterprise)
            </dd>
          </div>
          <div className="py-3.5 sm:grid sm:grid-cols-3">
            <dt className="font-semibold text-slate-400">MSME Udyam Reg. No.</dt>
            <dd className="mt-1 font-bold text-amber-400 sm:col-span-2 sm:mt-0">{SITE.msme}</dd>
          </div>
          <div className="py-3.5 sm:grid sm:grid-cols-3">
            <dt className="font-semibold text-slate-400">Registered Address</dt>
            <dd className="mt-1 text-slate-200 sm:col-span-2 sm:mt-0">
              {SITE.address.street}, {SITE.address.city}, {SITE.address.state} –{' '}
              {SITE.address.postalCode}, India
            </dd>
          </div>
          <div className="py-3.5 sm:grid sm:grid-cols-3">
            <dt className="font-semibold text-slate-400">Phone / WhatsApp</dt>
            <dd className="mt-1 sm:col-span-2 sm:mt-0">
              <a href={SITE.phoneHref} className="font-bold text-amber-400 hover:underline">
                {SITE.phone}
              </a>
            </dd>
          </div>
          <div className="py-3.5 sm:grid sm:grid-cols-3">
            <dt className="font-semibold text-slate-400">Email</dt>
            <dd className="mt-1 sm:col-span-2 sm:mt-0">
              <a href={`mailto:${SITE.email}`} className="font-bold text-amber-400 hover:underline">
                {SITE.email}
              </a>
            </dd>
          </div>
        </dl>
      </div>
    </article>
  );
}
