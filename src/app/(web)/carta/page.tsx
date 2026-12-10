import MenuPage from "@/screens/MenuPage";
export default async function Page({ searchParams }: { searchParams: Promise<{ producto?: string }> }) {
  const { producto } = await searchParams;
  return <MenuPage requestedProductId={producto ?? ""} />;
}
