import "./globals.css";
import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Agent de fidélisation Biped",
  description: "Repère chaque semaine les clients Biped à relancer et prépare la relance.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="fr">
      <body>{children}</body>
    </html>
  );
}
