import Link from 'next/link';
import { LOCATIONS, SERVICES, SITE } from '@/lib/seo-data';

export function Footer() {
  return (
    <footer className="mt-20 border-t border-slate-800/80 bg-slate-950/90 text-slate-400">
      <div className="mx-auto grid max-w-6xl gap-10 px-4 py-14 sm:px-6 md:grid-cols-4">
        <div>
          <div className="flex items-center gap-2.5 text-slate-50">
            <img
              src="/logo.png"
              alt="BookAWheel Logo"
              width={36}
              height={36}
              className="h-9 w-9 rounded-lg border border-amber-500/30 object-cover"
            />
            <span className="text-base font-extrabold">{SITE.legalName}</span>
          </div>
          <p className="mt-3 text-sm leading-relaxed">
            MSME-registered all-in-one rental &amp; booking platform for Auto, Car, Van, JCB, and
            Tractor with live mobile GPS tracking and 4-digit Start-Ride OTP.
          </p>
          <p className="mt-3 text-xs text-slate-500">MSME Udyam: {SITE.msme}</p>
        </div>

        <div>
          <h3 className="text-sm font-bold uppercase tracking-wider text-slate-200">
            Vehicle Rentals
          </h3>
          <ul className="mt-3 space-y-2 text-sm">
            {SERVICES.map((s) => (
              <li key={s.slug}>
                <Link href={`/services/${s.slug}/`} className="transition hover:text-amber-400">
                  {s.name}
                </Link>
              </li>
            ))}
          </ul>
        </div>

        <div>
          <h3 className="text-sm font-bold uppercase tracking-wider text-slate-200">
            Service Areas &amp; Apps
          </h3>
          <ul className="mt-3 space-y-2 text-sm">
            {LOCATIONS.map((loc) => (
              <li key={loc.slug}>
                <Link href={`/locations/${loc.slug}/`} className="transition hover:text-amber-400">
                  BookAWheel {loc.name}
                </Link>
              </li>
            ))}
            <li>
              <Link href="/drivers/" className="transition hover:text-amber-400">
                Driver &amp; JCB Partner Onboarding
              </Link>
            </li>
            <li>
              <a href={SITE.webCustomerUrl} className="transition hover:text-amber-400">
                Live Web Customer App
              </a>
            </li>
          </ul>
        </div>

        <div>
          <h3 className="text-sm font-bold uppercase tracking-wider text-slate-200">
            Head Office (NAP)
          </h3>
          <address className="mt-3 space-y-1.5 text-sm not-italic">
            <p className="text-slate-200">{SITE.legalName} (Proprietary — Micro Enterprise)</p>
            <p>
              {SITE.address.street}, {SITE.address.city}, {SITE.address.state} –{' '}
              {SITE.address.postalCode}, India
            </p>
            <p>
              Phone:{' '}
              <a href={SITE.phoneHref} className="text-amber-400 hover:underline">
                {SITE.phone}
              </a>
            </p>
            <p>
              Email:{' '}
              <a href={`mailto:${SITE.email}`} className="text-amber-400 hover:underline">
                {SITE.email}
              </a>
            </p>
          </address>
          <div className="mt-4 flex gap-4 text-xs">
            <Link href="/contact/" className="hover:text-amber-400">
              Contact
            </Link>
            <Link href="/privacy-policy/" className="hover:text-amber-400">
              Privacy Policy
            </Link>
            <Link href="/delete-account/" className="hover:text-amber-400">
              Delete Account
            </Link>
            <a href="/sitemap.xml" className="hover:text-amber-400">
              Sitemap
            </a>
          </div>
        </div>
      </div>

      <div className="border-t border-slate-800/80 py-5 text-center text-xs text-slate-500">
        &copy; {new Date().getFullYear()} {SITE.legalName} ({SITE.msme}) • Eruvadi, Tirunelveli,
        Tamil Nadu, India.
      </div>
    </footer>
  );
}
