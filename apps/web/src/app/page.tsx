import Link from 'next/link';
import { ArrowRight, CheckCircle2, Download, MapPin, ShieldCheck, Smartphone } from 'lucide-react';
import { FareEstimator } from '@/components/FareEstimator';
import { JsonLd } from '@/components/JsonLd';
import { HOME_FAQS, LOCATIONS, SERVICES, SITE } from '@/lib/seo-data';

const FAQ_SCHEMA = {
  '@context': 'https://schema.org',
  '@type': 'FAQPage',
  mainEntity: HOME_FAQS.map((item) => ({
    '@type': 'Question',
    name: item.q,
    acceptedAnswer: {
      '@type': 'Answer',
      text: item.a,
    },
  })),
};

export default function HomePage() {
  return (
    <>
      <JsonLd data={FAQ_SCHEMA} />

      {/* HERO */}
      <section className="mx-auto max-w-6xl px-4 pb-14 pt-12 sm:px-6 lg:pt-16">
        <div className="grid items-center gap-10 lg:grid-cols-12">
          <div className="lg:col-span-7">
            <div className="inline-flex items-center gap-2 rounded-full border border-amber-500/30 bg-amber-500/10 px-3.5 py-1 text-xs font-bold text-amber-300">
              <span className="h-2 w-2 rounded-full bg-amber-400" />
              MSME Registered ({SITE.msme}) • Tirunelveli &amp; Tamil Nadu
            </div>

            <h1 className="mt-5 text-4xl font-black leading-[1.1] tracking-tight text-slate-50 sm:text-5xl">
              Book Auto, Car, Van, JCB &amp; Tractor in{' '}
              <span className="grad-text">One Instant App</span>
            </h1>

            <p className="mt-5 max-w-2xl text-base leading-relaxed text-slate-300 sm:text-lg">
              <strong>BookAWheel</strong> connects customers with verified local auto-rickshaws, AC
              cabs, family vans, tractors, and JCB backhoe loaders — featuring{' '}
              <strong>live mobile GPS tracking</strong>, transparent fares, hourly site-work timers,
              and <strong>4-digit Start-Ride OTP</strong> verification.
            </p>

            <div className="mt-7 flex flex-wrap gap-3">
              <a
                href="#download"
                className="inline-flex items-center gap-2 rounded-xl bg-amber-500 px-5 py-3 text-sm font-bold text-slate-950 shadow-lg shadow-amber-500/20 transition hover:bg-amber-400"
              >
                <Download className="h-4 w-4" />
                Download Android APK
              </a>
              <a
                href={SITE.webCustomerUrl}
                className="inline-flex items-center gap-2 rounded-xl border border-slate-700 bg-slate-900 px-5 py-3 text-sm font-bold text-slate-100 transition hover:border-amber-500/60"
              >
                Book in Browser <ArrowRight className="h-4 w-4" />
              </a>
              <Link
                href="/drivers/"
                className="inline-flex items-center gap-2 rounded-xl border border-slate-800 bg-slate-950 px-5 py-3 text-sm font-semibold text-amber-300 transition hover:border-amber-500/50"
              >
                Drive with 0% Commission Pass
              </Link>
            </div>

            <div className="mt-8 grid max-w-lg grid-cols-3 gap-4 border-t border-slate-800/80 pt-6">
              <div>
                <div className="text-xl font-black text-slate-50">5 Modes</div>
                <div className="text-xs text-slate-400">Auto to JCB 3DX</div>
              </div>
              <div>
                <div className="text-xl font-black text-slate-50">Live GPS</div>
                <div className="text-xs text-slate-400">Real-time tracking</div>
              </div>
              <div>
                <div className="text-xl font-black text-slate-50">4-Digit OTP</div>
                <div className="text-xs text-slate-400">Verified trip start</div>
              </div>
            </div>
          </div>

          <div className="lg:col-span-5">
            <FareEstimator />
          </div>
        </div>
      </section>

      {/* DOWNLOAD ANDROID APKS */}
      <section id="download" className="mx-auto max-w-6xl px-4 py-12 sm:px-6">
        <div className="rounded-3xl border border-slate-800 bg-slate-900/70 p-6 sm:p-10">
          <div className="max-w-2xl">
            <span className="text-xs font-bold uppercase tracking-wider text-amber-400">
              Live Connected to api.bookawheel.com
            </span>
            <h2 className="mt-2 text-2xl font-extrabold text-slate-50 sm:text-3xl">
              Download BookAWheel Android Apps (APK)
            </h2>
            <p className="mt-2 text-sm text-slate-300">
              Install our official Android apps directly or launch the instant web apps in any
              mobile browser with zero download.
            </p>
          </div>

          <div className="mt-7 grid gap-5 md:grid-cols-2">
            <div className="rounded-2xl border border-slate-800 bg-slate-950/80 p-6">
              <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-amber-400">
                <Smartphone className="h-4 w-4" />
                For Customers
              </div>
              <h3 className="mt-2 text-xl font-bold text-slate-50">BookAWheel Customer App</h3>
              <p className="mt-1.5 text-sm text-slate-400">
                Book Auto, Car, Van, JCB &amp; Tractor with upfront fare estimates, map pin picker,
                live driver GPS, and 4-digit Start-Ride OTP.
              </p>
              <div className="mt-5 flex flex-wrap gap-3">
                <a
                  href={SITE.customerApkUrl}
                  className="inline-flex items-center gap-2 rounded-xl bg-amber-500 px-4 py-2.5 text-sm font-bold text-slate-950 transition hover:bg-amber-400"
                >
                  <Download className="h-4 w-4" />
                  Download Customer APK
                </a>
                <a
                  href={SITE.webCustomerUrl}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-slate-700 px-4 py-2.5 text-sm font-semibold text-slate-200 transition hover:border-amber-500/60"
                >
                  Open Web App →
                </a>
              </div>
            </div>

            <div className="rounded-2xl border border-slate-800 bg-slate-950/80 p-6">
              <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-emerald-400">
                <ShieldCheck className="h-4 w-4" />
                For Drivers &amp; JCB Operators
              </div>
              <h3 className="mt-2 text-xl font-bold text-slate-50">BookAWheel Driver App</h3>
              <p className="mt-1.5 text-sm text-slate-400">
                Go online, accept nearby instant or scheduled bookings, stream live GPS, verify OTP,
                and keep up to 100% of fares with our 0% Commission Pass.
              </p>
              <div className="mt-5 flex flex-wrap gap-3">
                <a
                  href={SITE.driverApkUrl}
                  className="inline-flex items-center gap-2 rounded-xl bg-amber-500 px-4 py-2.5 text-sm font-bold text-slate-950 transition hover:bg-amber-400"
                >
                  <Download className="h-4 w-4" />
                  Download Driver APK
                </a>
                <a
                  href={SITE.webDriverUrl}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-slate-700 px-4 py-2.5 text-sm font-semibold text-slate-200 transition hover:border-amber-500/60"
                >
                  Open Web App →
                </a>
              </div>
            </div>
          </div>

          <p className="mt-5 text-xs text-slate-400">
            Android install tip: When prompted, tap <strong>Allow &ldquo;Install unknown apps&rdquo;</strong>{' '}
            for your browser. All release versions are hosted on{' '}
            <a href={SITE.releasesUrl} className="text-amber-400 underline" target="_blank" rel="noopener noreferrer">
              GitHub Releases
            </a>
            . Fleet administrators can open the{' '}
            <a href={SITE.adminUrl} className="text-amber-400 underline">
              Live Admin Panel
            </a>
            .
          </p>
        </div>
      </section>

      {/* FLEET / SERVICES */}
      <section id="fleet" className="mx-auto max-w-6xl px-4 py-12 sm:px-6">
        <div className="max-w-2xl">
          <h2 className="text-2xl font-extrabold text-slate-50 sm:text-3xl">
            Vehicle &amp; Heavy Equipment Rental Services
          </h2>
          <p className="mt-2 text-sm text-slate-400 sm:text-base">
            Built for both everyday town passenger rides and hourly earthmoving &amp; agricultural
            site work.
          </p>
        </div>

        <div className="mt-8 grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
          {SERVICES.map((service) => (
            <article
              key={service.slug}
              className="flex flex-col justify-between rounded-2xl border border-slate-800 bg-slate-900/70 p-6 transition hover:border-amber-500/50"
            >
              <div>
                <div className="flex items-center justify-between">
                  <span className="text-3xl" aria-hidden="true">
                    {service.emoji}
                  </span>
                  <span className="rounded-full bg-amber-500/15 px-2.5 py-0.5 text-[11px] font-bold uppercase tracking-wide text-amber-300">
                    {service.modeLabel}
                  </span>
                </div>
                <h3 className="mt-4 text-lg font-bold text-slate-50">{service.name}</h3>
                <p className="mt-2 text-sm leading-relaxed text-slate-400">
                  {service.metaDescription}
                </p>
              </div>
              <div className="mt-5 flex items-center justify-between border-t border-slate-800 pt-4">
                <span className="text-sm font-bold text-amber-400">{service.priceHeadline}</span>
                <Link
                  href={`/services/${service.slug}/`}
                  className="inline-flex items-center gap-1 text-xs font-bold text-slate-200 transition hover:text-amber-400"
                >
                  View Rates <ArrowRight className="h-3.5 w-3.5" />
                </Link>
              </div>
            </article>
          ))}
        </div>
      </section>

      {/* SERVICE AREAS (LOCAL SEO HUB) */}
      <section className="mx-auto max-w-6xl px-4 py-12 sm:px-6">
        <div className="grid gap-6 md:grid-cols-2">
          {LOCATIONS.map((loc) => (
            <div
              key={loc.slug}
              className="rounded-2xl border border-slate-800 bg-slate-900/60 p-6 sm:p-8"
            >
              <div className="inline-flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-amber-400">
                <MapPin className="h-4 w-4" />
                {loc.district}
              </div>
              <h2 className="mt-2 text-2xl font-extrabold text-slate-50">
                BookAWheel in {loc.name}
              </h2>
              <p className="mt-2 text-sm leading-relaxed text-slate-300">{loc.intro}</p>
              <ul className="mt-4 space-y-2 text-sm text-slate-300">
                {loc.highlights.slice(0, 3).map((item) => (
                  <li key={item} className="flex items-start gap-2">
                    <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-400" />
                    <span>{item}</span>
                  </li>
                ))}
              </ul>
              <Link
                href={`/locations/${loc.slug}/`}
                className="mt-5 inline-flex items-center gap-1.5 text-sm font-bold text-amber-400 hover:underline"
              >
                Explore {loc.name} Services <ArrowRight className="h-4 w-4" />
              </Link>
            </div>
          ))}
        </div>
      </section>

      {/* FAQ (RICH SNIPPET TARGET) */}
      <section id="faq" className="mx-auto max-w-4xl px-4 py-12 sm:px-6">
        <h2 className="text-center text-2xl font-extrabold text-slate-50 sm:text-3xl">
          Frequently Asked Questions
        </h2>
        <div className="mt-8 space-y-4">
          {HOME_FAQS.map((item) => (
            <details
              key={item.q}
              className="group rounded-2xl border border-slate-800 bg-slate-900/60 p-5 open:border-amber-500/40"
            >
              <summary className="cursor-pointer list-none font-bold text-slate-100">
                <div className="flex items-center justify-between gap-4">
                  <span>{item.q}</span>
                  <span className="text-amber-400 transition group-open:rotate-45">+</span>
                </div>
              </summary>
              <p className="mt-3 text-sm leading-relaxed text-slate-300">{item.a}</p>
            </details>
          ))}
        </div>
      </section>
    </>
  );
}
