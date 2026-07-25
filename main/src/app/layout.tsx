import type { Metadata } from "next";
import { Geist, Geist_Mono, Unbounded } from "next/font/google";
import { headers } from "next/headers";
import "./globals.css";
import CustomCursor from "@/components/CustomCursor";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

const unbounded = Unbounded({
  variable: "--font-unbounded",
  subsets: ["latin"],
});

export async function generateMetadata(): Promise<Metadata> {
  const requestHeaders = await headers();
  const host = requestHeaders.get("host") ?? "localhost:3000";
  const forwardedProtocol = requestHeaders.get("x-forwarded-proto");
  const protocol =
    forwardedProtocol ??
    (host.startsWith("localhost") || host.startsWith("127.0.0.1")
      ? "http"
      : "https");
  const metadataBase = new URL(`${protocol}://${host}`);

  return {
    metadataBase,
    title: "Seacure | AI-Powered 3D Defense Intelligence",
    description:
      "AI-powered 3D equipment intelligence and Canadian Arctic maritime domain awareness.",
    openGraph: {
      title: "Seacure",
      description:
        "AI-powered 3D equipment intelligence and Canadian Arctic maritime domain awareness.",
      type: "website",
      images: [
        {
          url: "/og.png",
          width: 1731,
          height: 909,
          alt: "Seacure AI-powered 3D defense intelligence",
        },
      ],
    },
    twitter: {
      card: "summary_large_image",
      title: "Seacure",
      description:
        "AI-powered 3D equipment intelligence and Canadian Arctic maritime domain awareness.",
      images: ["/og.png"],
    },
  };
}

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" suppressHydrationWarning style={{ backgroundColor: '#0a0a0a' }}>
      <body
        className={`${geistSans.variable} ${geistMono.variable} ${unbounded.variable} antialiased cursor-none`}
        style={{ backgroundColor: '#0a0a0a' }}
        suppressHydrationWarning
      >
        <CustomCursor />
        {children}
      </body>
    </html>
  );
}
