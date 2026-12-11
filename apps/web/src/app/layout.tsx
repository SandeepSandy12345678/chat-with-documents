import type { Metadata } from 'next';
import './globals.css';

export const metadata: Metadata = {
  title: 'TraceDocs — Private Grounded Document Chat',
  description: 'Upload private documents, extract tables accurately, and get strictly cited answers.',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body className="min-h-screen antialiased">{children}</body>
    </html>
  );
}
