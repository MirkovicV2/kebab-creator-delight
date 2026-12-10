"use client";
import { createContext, useContext } from "react";
import type { Catalog } from "./data/catalog-types";
export const CatalogContext = createContext<Catalog | null>(null);
export function useCatalog() {
  const catalog = useContext(CatalogContext);
  if (!catalog) throw new Error("Falta la carta");
  return catalog;
}
export function useContact() {
  const { info } = useCatalog();
  const phone = { label: "Fijo", href: "tel:+34" + info.phone, display: info.phone };
  return { restaurantInfo: info, primaryRestaurantPhone: phone, restaurantPhones: [phone] };
}

export function CatalogProvider({ value, children }: { value: Catalog; children: React.ReactNode }) {
  return <CatalogContext.Provider value={value}>{children}</CatalogContext.Provider>;
}
