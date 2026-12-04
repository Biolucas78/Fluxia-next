import type { Metadata } from 'next';
import { Inter } from 'next/font/google';
import './globals.css';
import ToasterProvider from '@/components/ToasterProvider';
import ErrorBoundary from '@/components/ErrorBoundary';
import { UserProvider } from '@/components/UserProvider';
import ShelfDecisionHost from '@/components/ShelfDecisionHost';

const inter = Inter({ subsets: ['latin'] });

export const metadata: Metadata = {
  title: 'Café Itaoca CRM - Produção',
  description: 'Sistema de gestão de produção de café',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="pt-BR" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: `
          (function() {
            try {
              var theme = localStorage.getItem('fluxia-theme');
              if (theme === 'dark') {
                document.documentElement.classList.add('dark');
              }
            } catch(e) {}
          })();
        `}} />
      </head>
      <body className={inter.className} suppressHydrationWarning>
        <ErrorBoundary>
          <UserProvider>
            <ToasterProvider />
            <ShelfDecisionHost />
            {children}
          </UserProvider>
        </ErrorBoundary>
      </body>
    </html>
  );
}
