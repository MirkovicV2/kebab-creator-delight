import type { Metadata } from "next";
import Navbar from "@/features/layout/components/Navbar";
import Footer from "@/features/layout/components/Footer";
import SavedOrders from "@/features/orders/SavedOrders";

export const metadata: Metadata = {
  title: "Mis pedidos | DejaVu Kebab",
  robots: { index: false, follow: false },
  referrer: "no-referrer",
};

export default function Page() {
  return (
    <>
      <Navbar />
      <SavedOrders />
      <Footer />
    </>
  );
}
