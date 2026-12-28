import type { Metadata, Viewport } from "next";
import { Inter } from "next/font/google";
import { SIDEBAR_BOOT } from "@/lib/sidebar-state";
import "./globals.css";

const inter = Inter({ subsets: ["latin"], variable: "--font-inter" });

export const metadata: Metadata = {
  title: "Company Records · Job Tracker",
  description: "Private job application tracker",
  robots: { index: false, follow: false },
};
export const viewport: Viewport = { width: "device-width", initialScale: 1, themeColor: "#4f46e5" };

// Applies the saved theme & sidebar layout before first paint (no flash or layout shift).
const THEME_BOOT = `try{var m=localStorage.getItem("theme")||"system";if(m==="dark"||(m==="system"&&matchMedia("(prefers-color-scheme: dark)").matches))document.documentElement.classList.add("dark")}catch(e){}`;
const HEAD_BOOT = `${THEME_BOOT};${SIDEBAR_BOOT}`;

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={inter.variable} suppressHydrationWarning>
      <head><script dangerouslySetInnerHTML={{ __html: HEAD_BOOT }} /></head>
      <body className="font-sans min-h-screen">{children}</body>
    </html>
  );
}
