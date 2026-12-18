import Link from 'next/link';
import { Download } from 'lucide-react';
import { SITE } from '@/lib/seo-data';

export function Navbar() {
  return (
    <header className="sticky top-0 z-50 border-b border-slate-800/80 bg-slate-950/85 backdrop-blur-md">
      <nav
        aria-label="Primary Navigation"
        className="mx-auto flex max-w-6xl items-center justify-between gap-4 px-4 py-3.5 sm:px-6"
      >
        <Link href="/" className="flex items-center gap-2.5 text-slate-50 no-underline">
          <img
            src="/logo.png"
            alt="BookAWheel Logo"
            width={40}
            height={40}
            className="h-10 w-10 rounded-xl border border-amber-500/30 object-cover shadow-lg shadow-amber-500/15"
          />
          <span className="text-lg font-extrabold tracking-tight">{SITE.legalName}</span>
        </Link>

        <ul className="hidden items-center gap-6 text-sm font-medium text-slate-300 md:flex">
          <li>
            <Link href="/#download" className="transition hover:text-amber-400">
              Download APK
            </Link>
          </li>
          <li>
            <Link href="/#fleet" className="transition hover:text-amber-400">
              Services
            </Link>
          </li>
          <li>
            <Link href="/locations/tirunelveli/" className="transition hover:text-amber-400">
              Tirunelveli
            </Link>
          </li>
          <li>
            <Link href="/locations/eruvadi/" className="transition hover:text-amber-400">
              Eruvadi
            </Link>
          </li>
          <li>
            <Link href="/drivers/" className="transition hover:text-amber-400">
              For Drivers
            </Link>
          </li>
          <li>
            <Link href="/contact/" className="transition hover:text-amber-400">
              Contact
            </Link>
          </li>
        </ul>

        <Link
          href="/#download"
          className="inline-flex items-center gap-1.5 rounded-xl bg-amber-500 px-4 py-2 text-sm font-bold text-slate-950 shadow-md shadow-amber-500/20 transition hover:bg-amber-400"
        >
          <Download className="h-4 w-4" />
          <span>Get App</span>
        </Link>
      </nav>
    </header>
  );
}
