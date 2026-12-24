import type { Metadata } from "next";
import { Inter } from "next/font/google";
import "./globals.css";

/* The interface face, self-hosted by Next at build time. */
const sans = Inter({ subsets: ["latin"], variable: "--font-sans", display: "swap" });

export const metadata: Metadata = { title: "Hestia PMS", description: "The property management system that keeps the room plan, rates and channels in step, with housekeeping in Hestia." };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={sans.variable}>
      <body>{children}</body>
    </html>
  );
}
