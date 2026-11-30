import type { Metadata } from 'next';
import './globals.css';
import { AuthProvider } from '@/lib/auth-context';
import { AppProviders } from '@/components/providers';

export const metadata: Metadata = {
  title: 'MedCore HMS — Hospital Management System',
  description: 'Smart. Connected. Healthcare. Multi-tenant Hospital Management Platform.',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <head>
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="anonymous" />
        <link href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700&display=swap" rel="stylesheet" />
      </head>
      <body>
        <AppProviders><AuthProvider>{children}</AuthProvider></AppProviders>
      </body>
    </html>
  );
}
