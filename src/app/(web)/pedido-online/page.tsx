import OrderForm from "@/features/orders/OrderForm";
import { bindings } from "@/server/env";
export default async function Page({ searchParams }: { searchParams: Promise<{ producto?: string }> }) {
  const localSimulation = process.env.NODE_ENV === "development" && !!process.env.DEJAVU_TEST_DB;
  const env = await bindings();
  return <OrderForm requested={(await searchParams).producto || ""} localSimulation={localSimulation}
    emailPreview={env.ORDER_EMAIL_MODE !== "resend"} />;
}
