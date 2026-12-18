import type { MetadataRoute } from 'next';

export const dynamic = 'force-static';

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: 'BookAWheel — Auto, Car, Van, JCB & Tractor Booking',
    short_name: 'BookAWheel',
    description:
      'All-in-one local vehicle & heavy equipment rental platform with live GPS tracking and 4-digit Start-Ride OTP.',
    start_url: '/',
    display: 'standalone',
    background_color: '#020617',
    theme_color: '#f59e0b',
    icons: [
      {
        src: '/logo.png',
        sizes: '1024x1024',
        type: 'image/png',
      },
    ],
  };
}
