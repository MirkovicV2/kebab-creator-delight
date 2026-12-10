import { CatalogProvider } from "@/features/menu/CatalogContext";
import { readCatalog } from "@/server/catalog";
import { bindings } from "@/server/env";
export const dynamic = "force-dynamic";
export default async function PublicLayout({ children }: { children: React.ReactNode }) {
  const data = await readCatalog((await bindings()).DB);
  return <CatalogProvider value={data}>{children}</CatalogProvider>;
}
