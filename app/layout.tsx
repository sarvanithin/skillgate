import type { Metadata } from 'next';
import Link from 'next/link';
import './globals.css';

export const metadata: Metadata = {
  title: 'skillgate: an eval gate for team skill files',
  description: 'One gateway for versioned department skill files, with an eval gate that blocks skill changes that regress.',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>
        <header className="top">
          <div className="wrap">
            <Link className="brand" href="/">skillgate</Link>
            <nav>
              <Link className="hide-sm" href="/#results">Results</Link>
              <Link href="/#demo">Demo</Link>
              <Link href="/dashboard">Dashboard</Link>
              <a href="https://github.com/sarvanithin/skillgate">GitHub</a>
            </nav>
          </div>
        </header>
        <main className="wrap">{children}</main>
        <footer>
          <div className="wrap">
            skillgate is open source (MIT). Every number on this site is read from results files written by scripts in the{' '}
            <a href="https://github.com/sarvanithin/skillgate">repository</a>. The deployed demo uses a deterministic scripted model and needs no API keys.
          </div>
        </footer>
      </body>
    </html>
  );
}
