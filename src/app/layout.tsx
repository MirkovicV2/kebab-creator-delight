import type { Metadata } from "next";
import "../index.css";
import "@/features/orders/orders.css";
export const metadata: Metadata = {
  title: "Bar DejaVu Kebab Rivas | Especialidades Turcas",
  authors: [{ name: "Bar DejaVu Kebab Rivas" }],
  icons: { icon: "/favicon.ico" },
  openGraph: {
    title: "Bar DejaVu Kebab Rivas | Especialidades Turcas",
    description:
      "Auténticas especialidades turcas en Rivas-Vaciamadrid. Döner, Lahmacun, Adana Kebab y más.",
    type: "website",
  },
  twitter: { card: "summary_large_image" },
  description:
    "Auténticas especialidades turcas en Rivas-Vaciamadrid. Döner, Lahmacun, Adana Kebab y más. Terraza, Wi-Fi, menú infantil. Teléfono: 917139980.",
};
export default function Layout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="es" data-scroll-behavior="smooth">
      <body>{children}</body>
    </html>
  );
}
