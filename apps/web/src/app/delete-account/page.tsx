import type { Metadata } from 'next';
import Link from 'next/link';
import { SITE } from '@/lib/seo-data';

export const metadata: Metadata = {
  title: 'Delete Account & Data | BookAWheel',
  description:
    'Request permanent deletion of your BookAWheel Customer or Driver account and personal data in-app or online.',
  alternates: { canonical: `${SITE.url}/delete-account/` },
};

export default function DeleteAccountPage() {
  return (
    <article className="mx-auto max-w-3xl px-4 py-12 sm:px-6">
      <h1 className="text-3xl font-black text-slate-50">Delete Your BookAWheel Account &amp; Data</h1>
      <p className="mt-2 text-sm text-slate-400">
        {SITE.legalName} ({SITE.msme}) • Applies to <strong>BookAWheel</strong> (
        <code>com.bookawheel.customer</code>) and <strong>BookAWheel Driver</strong> (
        <code>com.bookawheel.driver</code>).
      </p>

      <div className="mt-6 space-y-6 rounded-2xl border border-slate-800 bg-slate-900/70 p-6 text-sm leading-relaxed text-slate-300 sm:p-8">
        <section>
          <h2 className="text-lg font-bold text-amber-400">Option 1: Delete Instantly Inside the App</h2>
          <ol className="mt-2 list-decimal space-y-1.5 pl-5">
            <li>Open the <strong>BookAWheel</strong> or <strong>BookAWheel Driver</strong> app and sign in.</li>
            <li>
              In the Customer app, tap the <strong>History / Account</strong> icon in the top-right header; in the Driver app, open the <strong>Earnings</strong> tab.
            </li>
            <li>
              Tap <strong>Delete My Account</strong> and confirm. Your account is deactivated and personal data is removed immediately (provided no active ride is in progress).
            </li>
          </ol>
        </section>

        <section>
          <h2 className="text-lg font-bold text-amber-400">Option 2: Request Deletion Online</h2>
          <p className="mt-2">
            If you no longer have the app installed, email{' '}
            <a href={`mailto:${SITE.email}?subject=Delete%20My%20BookAWheel%20Account`} className="font-bold text-amber-400 underline">
              {SITE.email}
            </a>{' '}
            or call{' '}
            <a href={SITE.phoneHref} className="font-bold text-amber-400 underline">
              {SITE.phone}
            </a>{' '}
            with your registered 10-digit mobile number. We process all deletion requests within{' '}
            <strong>7 business days</strong>.
          </p>
        </section>

        <section>
          <h2 className="text-lg font-bold text-slate-100">What Data Is Deleted vs. Retained</h2>
          <ul className="mt-2 list-disc space-y-1.5 pl-5">
            <li>
              <strong>Deleted / Anonymized Immediately:</strong> Your name, mobile number, email address, saved FCM push token, live GPS coordinates, and driver KYC documents (Driving License, RC, Insurance).
            </li>
            <li>
              <strong>Retained (Anonymized):</strong> Minimal non-personal trip fare and settlement totals may be retained for up to 3 years solely for Indian tax/MSME accounting compliance.
            </li>
          </ul>
        </section>

        <p className="border-t border-slate-800 pt-4 text-xs text-slate-400">
          See our full{' '}
          <Link href="/privacy-policy/" className="text-amber-400 underline">
            Privacy Policy
          </Link>{' '}
          or{' '}
          <Link href="/contact/" className="text-amber-400 underline">
            Contact Us
          </Link>
          .
        </p>
      </div>
    </article>
  );
}
