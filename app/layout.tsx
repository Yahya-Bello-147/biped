import "./globals.css";
import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Agent de fidélisation Biped",
  description: "Repère chaque semaine les clients Biped à relancer et prépare la relance.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="fr">
      <head>
        <link rel="preconnect" href="https://api.fontshare.com" />
        <link rel="stylesheet" href="https://api.fontshare.com/v2/css?f[]=clash-display@500,600,700&display=swap" />
        <link rel="icon" href="/logo-biped.svg" />
      </head>
      <body>{children}</body>
    </html>
  );
}
