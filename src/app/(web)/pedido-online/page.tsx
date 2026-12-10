import OrderForm from "@/features/orders/OrderForm";
export default async function Page({ searchParams }: { searchParams: Promise<{ producto?: string }> }) {
  const localSimulation = process.env.NODE_ENV === "development" && !!process.env.DEJAVU_TEST_DB;
  return <OrderForm requested={(await searchParams).producto || ""} localSimulation={localSimulation} />;
}
