import type { Metadata, Viewport } from "next";
import "./globals.css";

// Mobile: fill the notch (safe-area handled in CSS), and let the on-screen
// keyboard shrink the layout viewport so the letter card stays reachable.
export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  interactiveWidget: "resizes-content",
};

// Absolute base for OG/Twitter image URLs. Auto-detects the Vercel deployment
// URL; override with NEXT_PUBLIC_SITE_URL to pin a custom domain.
const siteUrl =
  process.env.NEXT_PUBLIC_SITE_URL ??
  (process.env.VERCEL_URL ? `https://${process.env.VERCEL_URL}` : "http://localhost:3000");

export const metadata: Metadata = {
  metadataBase: new URL(siteUrl),
  title: "Soundscribe — Your words become soundwaves",
  description:
    "A browser-native tool for turning photographs and text into visual soundwave art. No backend, no tracking.",
  icons: {
    icon: "/favicon.png",
    apple: "/favicon.png",
  },
  openGraph: {
    title: "Soundscribe",
    description:
      "Turn images and text into visual soundwaves. Runs entirely in your browser.",
    images: [{ url: "/preview.png", width: 2034, height: 1250, alt: "Soundscribe" }],
  },
  twitter: {
    card: "summary_large_image",
    title: "Soundscribe",
    description:
      "Turn images and text into visual soundwaves. Runs entirely in your browser.",
    images: ["/preview.png"],
  },
};

export default function RootLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en">
      <head>
        <link rel="preconnect" href="https://api.fontshare.com" crossOrigin="anonymous" />
        <link
          rel="stylesheet"
          href="https://api.fontshare.com/v2/css?f[]=switzer@200,300,400,500,600,700,800,400i,500i,600i&display=swap"
        />
      </head>
      <body>{children}</body>
    </html>
  );
}
