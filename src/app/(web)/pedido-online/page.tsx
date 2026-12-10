import OrderForm from "@/features/orders/OrderForm";
export default async function Page({ searchParams }: { searchParams: Promise<{ producto?: string }> }) {
  return <OrderForm requested={(await searchParams).producto || ""} />;
}
