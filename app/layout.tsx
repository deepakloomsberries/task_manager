import type { Metadata, Viewport } from "next";
import "./globals.css";
import ChunkErrorRecovery from "@/components/ChunkErrorRecovery";

export const metadata: Metadata = {
  metadataBase: new URL("https://task.donetella.com"),
  title: "Donetella Tasks",
  description: "Donetella Tasks — internal task management. Feel the luxury.",
  manifest: "/manifest.webmanifest",
  icons: {
    icon: [
      { url: "/favicon.svg", type: "image/svg+xml" },
      { url: "/icon-192.png", type: "image/png", sizes: "192x192" },
    ],
    apple: "/apple-touch-icon.png",
  },
  appleWebApp: {
    capable: true,
    statusBarStyle: "default",
    title: "Donetella",
  },
};

export const viewport: Viewport = {
  themeColor: "#373435",
  width: "device-width",
  initialScale: 1,
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" suppressHydrationWarning className="scroll-smooth">
      <head>
        <script
          dangerouslySetInnerHTML={{
            __html: `(function(){try{var t=localStorage.getItem("theme");if(t==="dark"||(!t&&window.matchMedia("(prefers-color-scheme: dark)").matches)){document.documentElement.classList.add("dark");}}catch(e){}})();`,
          }}
        />
      </head>
      <body className="font-sans">
        <ChunkErrorRecovery />
        {children}
        <script
          dangerouslySetInnerHTML={{
            __html: `if ("serviceWorker" in navigator) { window.addEventListener("load", () => navigator.serviceWorker.register("/sw.js")); }`,
          }}
        />
      </body>
    </html>
  );
}
