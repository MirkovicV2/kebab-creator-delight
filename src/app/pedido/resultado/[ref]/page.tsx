import type { Metadata } from "next";
import Result from "@/features/orders/Result";
export const metadata: Metadata = {
  title: "Seguimiento de tu pedido | DejaVu Kebab",
  description: "Consulta cómo va tu pedido a domicilio.",
  robots: { index: false, follow: false },
  referrer: "no-referrer",
};
export default async function Page({
  params,
  searchParams,
}: {
  params: Promise<{ ref: string }>;
  searchParams: Promise<{ cancelado?: string }>;
}) {
  const localSimulation = process.env.NODE_ENV === "development" && !!process.env.DEJAVU_TEST_DB;
  const { ref } = await params;
  return (
    <Result
      key={ref}
      reference={ref}
      cancelled={(await searchParams).cancelado === "1"}
      localSimulation={localSimulation}
    />
  );
}
