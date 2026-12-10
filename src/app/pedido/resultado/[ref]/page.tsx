import type { Metadata } from "next";
import Result from "@/features/orders/Result";
export const metadata: Metadata = { robots: { index: false, follow: false }, referrer: "no-referrer" };
export default async function Page({
  params,
  searchParams,
}: {
  params: Promise<{ ref: string }>;
  searchParams: Promise<{ cancelado?: string }>;
}) {
  return <Result reference={(await params).ref} cancelled={(await searchParams).cancelado === "1"} />;
}
