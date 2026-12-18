import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { CheckCircle2, Download, MapPin } from 'lucide-react';
import { JsonLd } from '@/components/JsonLd';
import { LOCATIONS, SERVICES, SITE } from '@/lib/seo-data';

export function generateStaticParams() {
  return LOCATIONS.map((l) => ({ slug: l.slug }));
}

export async function generateMetadata({
  params,
}: {
  params: Promise<{ slug: string }>;
}): Promise<Metadata> {
  const { slug } = await params;
  const loc = LOCATIONS.find((l) => l.slug === slug);
  if (!loc) return {};
  const canonical = `${SITE.url}/locations/${loc.slug}/`;
  return {
    title: loc.title,
    description: loc.metaDescription,
    keywords: loc.keywords,
    alternates: { canonical },
    openGraph: {
      title: loc.title,
      description: loc.metaDescription,
      url: canonical,
    },
  };
}

export default async function LocationPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const loc = LOCATIONS.find((l) => l.slug === slug);
  if (!loc) notFound();

  const breadcrumb = {
    '@context': 'https://schema.org',
    '@type': 'BreadcrumbList',
    itemListElement: [
      { '@type': 'ListItem', position: 1, name: 'Home', item: `${SITE.url}/` },
      {
        '@type': 'ListItem',
        position: 2,
        name: `BookAWheel ${loc.name}`,
        item: `${SITE.url}/locations/${loc.slug}/`,
      },
    ],
  };

  return (
    <article className="mx-auto max-w-5xl px-4 py-12 sm:px-6">
      <JsonLd data={breadcrumb} />

      <nav aria-label="Breadcrumb" className="text-xs text-slate-400">
        <Link href="/" className="hover:text-amber-400">
          Home
        </Link>{' '}
        / <span className="text-slate-200">{loc.name}</span>
      </nav>

      <div className="mt-6 rounded-3xl border border-slate-800 bg-slate-900/70 p-6 sm:p-10">
        <div className="inline-flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-amber-400">
          <MapPin className="h-4 w-4" />
          {loc.district}
        </div>
        <h1 className="mt-3 text-3xl font-black text-slate-50 sm:text-4xl">
          Auto, Cab, Van, JCB &amp; Tractor Booking in {loc.name}
        </h1>
        <p className="mt-4 max-w-3xl text-base leading-relaxed text-slate-300">{loc.intro}</p>

        <div className="mt-6 flex flex-wrap gap-3">
          <a
            href={SITE.customerApkUrl}
            className="inline-flex items-center gap-2 rounded-xl bg-amber-500 px-5 py-3 text-sm font-bold text-slate-950 transition hover:bg-amber-400"
          >
            <Download className="h-4 w-4" />
            Download Customer APK
          </a>
          <a
            href={SITE.webCustomerUrl}
            className="inline-flex items-center gap-2 rounded-xl border border-slate-700 bg-slate-950 px-5 py-3 text-sm font-bold text-slate-100 transition hover:border-amber-500/60"
          >
            Book in {loc.name} Online →
          </a>
        </div>
      </div>

      <section className="mt-8 rounded-2xl border border-slate-800 bg-slate-900/60 p-6">
        <h2 className="text-xl font-bold text-slate-50">Why Choose BookAWheel in {loc.name}?</h2>
        <ul className="mt-4 grid gap-3 sm:grid-cols-2">
          {loc.highlights.map((h) => (
            <li key={h} className="flex items-start gap-2.5 text-sm text-slate-300">
              <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-400" />
              <span>{h}</span>
            </li>
          ))}
        </ul>
      </section>

      <section className="mt-8">
        <h2 className="text-xl font-bold text-slate-50">Available Vehicles in {loc.name}</h2>
        <div className="mt-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {SERVICES.map((s) => (
            <Link
              key={s.slug}
              href={`/services/${s.slug}/`}
              className="rounded-2xl border border-slate-800 bg-slate-900/60 p-5 transition hover:border-amber-500/50"
            >
              <div className="text-2xl">{s.emoji}</div>
              <h3 className="mt-2 font-bold text-slate-100">
                {s.shortName} in {loc.name}
              </h3>
              <div className="mt-1 text-xs font-bold text-amber-400">{s.priceHeadline}</div>
            </Link>
          ))}
        </div>
      </section>

      <section className="mt-8 rounded-2xl border border-slate-800 bg-slate-900/60 p-6">
        <h2 className="text-lg font-bold text-slate-50">Nearby Towns &amp; Service Coverage</h2>
        <div className="mt-3 flex flex-wrap gap-2">
          {loc.nearbyAreas.map((area) => (
            <span
              key={area}
              className="rounded-lg border border-slate-800 bg-slate-950 px-3 py-1 text-xs font-medium text-slate-300"
            >
              {area}
            </span>
          ))}
        </div>
      </section>
    </article>
  );
}
