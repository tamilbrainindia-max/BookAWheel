import type { Metadata } from 'next';
import './globals.css';
import { Navbar } from '@/components/Navbar';
import { Footer } from '@/components/Footer';
import { JsonLd } from '@/components/JsonLd';
import { SITE } from '@/lib/seo-data';

export const metadata: Metadata = {
  metadataBase: new URL(SITE.url),
  title: {
    default: 'BookAWheel — Auto, Car, Van, JCB & Tractor Booking App in Tirunelveli',
    template: '%s',
  },
  description:
    'Book verified local Auto Rickshaws, AC Cars, Vans, JCB Backhoe Loaders & Tractors in Tirunelveli, Eruvadi & Tamil Nadu. Live GPS tracking, upfront fares & 4-digit Start-Ride OTP.',
  keywords: [
    'BookAWheel',
    'auto booking Tirunelveli',
    'auto rickshaw booking Eruvadi',
    'cab rental Tirunelveli',
    'JCB rental Tirunelveli',
    'tractor rental Tamil Nadu',
    'van hire Vallioor',
    'vehicle booking app Tamil Nadu',
  ],
  authors: [{ name: SITE.legalName, url: SITE.url }],
  creator: SITE.legalName,
  publisher: SITE.legalName,
  alternates: {
    canonical: `${SITE.url}/`,
  },
  openGraph: {
    type: 'website',
    locale: 'en_IN',
    url: `${SITE.url}/`,
    siteName: SITE.name,
    title: 'BookAWheel — Auto, Car, Van, JCB & Tractor Booking App',
    description:
      'All-in-one local vehicle & heavy equipment rental platform in Tirunelveli & Tamil Nadu with live GPS tracking, upfront fares, and 4-digit Start-Ride OTP.',
  },
  twitter: {
    card: 'summary_large_image',
    title: 'BookAWheel — Auto, Car, Van, JCB & Tractor Booking App',
    description:
      'Instant local Auto, Cab, Van, JCB & Tractor rentals with live GPS tracking and 4-digit OTP.',
  },
  robots: {
    index: true,
    follow: true,
    googleBot: {
      index: true,
      follow: true,
      'max-image-preview': 'large',
      'max-snippet': -1,
      'max-video-preview': -1,
    },
  },
  icons: {
    icon: '/logo.png',
    apple: '/logo.png',
  },
};

const GLOBAL_SCHEMAS = [
  {
    '@context': 'https://schema.org',
    '@type': 'LocalBusiness',
    '@id': `${SITE.url}/#localbusiness`,
    name: SITE.legalName,
    url: SITE.url,
    telephone: SITE.phone,
    email: SITE.email,
    priceRange: '₹40 - ₹1100',
    description:
      'MSME-registered on-demand and scheduled rental platform for Auto Rickshaw, Car, Van, JCB, and Tractor in Tirunelveli District, Tamil Nadu.',
    address: {
      '@type': 'PostalAddress',
      streetAddress: SITE.address.street,
      addressLocality: SITE.address.city,
      addressRegion: SITE.address.state,
      postalCode: SITE.address.postalCode,
      addressCountry: SITE.address.country,
    },
    geo: {
      '@type': 'GeoCoordinates',
      latitude: SITE.geo.lat,
      longitude: SITE.geo.lng,
    },
    areaServed: ['Tirunelveli', 'Eruvadi', 'Vallioor', 'Nanguneri', 'Kalakad', 'Tamil Nadu'],
    openingHoursSpecification: {
      '@type': 'OpeningHoursSpecification',
      dayOfWeek: [
        'Monday',
        'Tuesday',
        'Wednesday',
        'Thursday',
        'Friday',
        'Saturday',
        'Sunday',
      ],
      opens: '00:00',
      closes: '23:59',
    },
  },
  {
    '@context': 'https://schema.org',
    '@type': 'SoftwareApplication',
    name: 'BookAWheel — Vehicle & JCB Booking App',
    operatingSystem: 'Android, Web',
    applicationCategory: 'TravelApplication',
    downloadUrl: SITE.customerApkUrl,
    url: SITE.url,
    offers: {
      '@type': 'Offer',
      price: '0',
      priceCurrency: 'INR',
    },
  },
];

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en-IN">
      <body className="antialiased">
        <JsonLd data={GLOBAL_SCHEMAS} />
        <Navbar />
        <main>{children}</main>
        <Footer />
      </body>
    </html>
  );
}
