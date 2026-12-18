import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { CheckCircle2, Download } from 'lucide-react';
import { JsonLd } from '@/components/JsonLd';
import { SERVICES, SITE } from '@/lib/seo-data';

export function generateStaticParams() {
  return SERVICES.map((s) => ({ slug: s.slug }));
}

export async function generateMetadata({
  params,
}: {
  params: Promise<{ slug: string }>;
}): Promise<Metadata> {
  const { slug } = await params;
  const service = SERVICES.find((s) => s.slug === slug);
  if (!service) return {};
  const canonical = `${SITE.url}/services/${service.slug}/`;
  return {
    title: service.title,
    description: service.metaDescription,
    keywords: service.keywords,
    alternates: { canonical },
    openGraph: {
      title: service.title,
      description: service.metaDescription,
      url: canonical,
      type: 'website',
    },
  };
}

export default async function ServicePage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const service = SERVICES.find((s) => s.slug === slug);
  if (!service) notFound();

  const schemas = [
    {
      '@context': 'https://schema.org',
      '@type': 'Service',
      name: service.name,
      description: service.metaDescription,
      provider: {
        '@type': 'LocalBusiness',
        name: SITE.legalName,
        url: SITE.url,
        telephone: SITE.phone,
      },
      areaServed: ['Tirunelveli', 'Eruvadi', 'Vallioor', 'Nanguneri', 'Tamil Nadu'],
      offers: {
        '@type': 'AggregateOffer',
        priceCurrency: 'INR',
        lowPrice: service.minPrice,
        highPrice: service.maxPrice,
      },
    },
    {
      '@context': 'https://schema.org',
      '@type': 'BreadcrumbList',
      itemListElement: [
        { '@type': 'ListItem', position: 1, name: 'Home', item: `${SITE.url}/` },
        {
          '@type': 'ListItem',
          position: 2,
          name: service.name,
          item: `${SITE.url}/services/${service.slug}/`,
        },
      ],
    },
    {
      '@context': 'https://schema.org',
      '@type': 'FAQPage',
      mainEntity: service.faqs.map((f) => ({
        '@type': 'Question',
        name: f.q,
        acceptedAnswer: { '@type': 'Answer', text: f.a },
      })),
    },
  ];

  return (
    <article className="mx-auto max-w-5xl px-4 py-12 sm:px-6">
      <JsonLd data={schemas} />

      <nav aria-label="Breadcrumb" className="text-xs text-slate-400">
        <Link href="/" className="hover:text-amber-400">
          Home
        </Link>{' '}
        / <span className="text-slate-200">{service.name}</span>
      </nav>

      <div className="mt-6 rounded-3xl border border-slate-800 bg-slate-900/70 p-6 sm:p-10">
        <div className="inline-flex items-center gap-2 rounded-full bg-amber-500/15 px-3 py-1 text-xs font-bold text-amber-300">
          <span>{service.emoji}</span>
          <span>{service.modeLabel}</span>
          <span>•</span>
          <span>{service.priceHeadline}</span>
        </div>

        <h1 className="mt-4 text-3xl font-black tracking-tight text-slate-50 sm:text-4xl">
          {service.heroHeadline}
        </h1>
        <p className="mt-4 max-w-3xl text-base leading-relaxed text-slate-300">{service.heroSub}</p>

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
            Book Now in Web App →
          </a>
        </div>
      </div>

      <div className="mt-8 grid gap-6 md:grid-cols-2">
        <section className="rounded-2xl border border-slate-800 bg-slate-900/60 p-6">
          <h2 className="text-xl font-bold text-slate-50">Transparent Fare Breakdown</h2>
          <dl className="mt-4 divide-y divide-slate-800 text-sm">
            {service.pricingBreakdown.map((row) => (
              <div key={row.label} className="flex items-center justify-between py-3">
                <dt className="text-slate-400">{row.label}</dt>
                <dd className="font-bold text-amber-400">{row.value}</dd>
              </div>
            ))}
          </dl>
        </section>

        <section className="rounded-2xl border border-slate-800 bg-slate-900/60 p-6">
          <h2 className="text-xl font-bold text-slate-50">Popular Uses in Tirunelveli &amp; Tamil Nadu</h2>
          <ul className="mt-4 space-y-3 text-sm text-slate-300">
            {service.useCases.map((u) => (
              <li key={u} className="flex items-start gap-2.5">
                <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-400" />
                <span>{u}</span>
              </li>
            ))}
          </ul>
        </section>
      </div>

      <section className="mt-10">
        <h2 className="text-xl font-bold text-slate-50">{service.shortName} FAQs</h2>
        <div className="mt-4 space-y-3">
          {service.faqs.map((f) => (
            <div key={f.q} className="rounded-2xl border border-slate-800 bg-slate-900/60 p-5">
              <h3 className="font-bold text-slate-100">{f.q}</h3>
              <p className="mt-2 text-sm text-slate-300">{f.a}</p>
            </div>
          ))}
        </div>
      </section>

      <section className="mt-10 border-t border-slate-800 pt-8">
        <h2 className="text-sm font-bold uppercase tracking-wider text-slate-400">
          Other BookAWheel Rental Categories
        </h2>
        <div className="mt-4 flex flex-wrap gap-2.5">
          {SERVICES.filter((s) => s.slug !== service.slug).map((other) => (
            <Link
              key={other.slug}
              href={`/services/${other.slug}/`}
              className="rounded-xl border border-slate-800 bg-slate-900 px-4 py-2 text-xs font-bold text-slate-200 transition hover:border-amber-500/50 hover:text-amber-300"
            >
              {other.emoji} {other.name}
            </Link>
          ))}
        </div>
      </section>
    </article>
  );
}
