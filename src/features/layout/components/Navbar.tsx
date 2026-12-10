"use client";
import { useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Instagram, Menu, Phone, X } from "lucide-react";

import BrandLogo from "@/features/layout/components/BrandLogo";
import CheckerDivider from "@/features/layout/components/CheckerDivider";
import { useContact } from "@/features/menu/CatalogContext";
import { cn } from "@/shared/lib/utils";

const navigationItems = [
  { to: { pathname: "/", hash: "#manifiesto" }, label: "Nosotros" },
  { to: "/carta", label: "Carta" },
  { to: "/pedido-online", label: "Pedir" },
  { to: "/mis-pedidos", label: "Mis pedidos" },
  { to: "/contacto", label: "Contacto" },
] as const;

const Navbar = () => {
  const [open, setOpen] = useState(false);
  const pathname = usePathname();
  const { primaryRestaurantPhone, restaurantInfo } = useContact();
  const instagramUrl = restaurantInfo.instagramProfileUrl;

  const isActive = (item: (typeof navigationItems)[number]) => {
    if (typeof item.to === "string") {
      return pathname === item.to;
    }

    return pathname === item.to.pathname && typeof window !== "undefined" && window.location.hash === item.to.hash;
  };

  return (
    <header className="border-b border-black/10 bg-background">
      <div className="mx-auto max-w-7xl px-5 pb-4 pt-5 sm:px-6 lg:px-8">
        <div className="grid grid-cols-[auto_1fr_auto] items-center gap-2 lg:items-start lg:gap-4">
          <Link href="/" onClick={() => setOpen(false)} className="w-fit">
            <BrandLogo size="sm" />
          </Link>

          <div className="hidden lg:block xl:px-6 xl:pt-3">
            <p className="mx-auto hidden max-w-md border-t border-black/12 pt-3 text-center text-[10px] font-semibold uppercase tracking-[0.26em] text-black/55 xl:block">
              Kebab turco, parrilla y platos al momento en una carta con caracter propio.
            </p>
          </div>

          <div className="hidden items-start justify-end gap-4 pt-3 lg:flex xl:gap-6">
            <nav className="flex items-center gap-4 xl:gap-6">
              {navigationItems.map((item) => (
                <Link
                  key={item.label}
                  href={item.to}
                  aria-current={isActive(item) ? "page" : undefined}
                  className={cn(
                    "whitespace-nowrap font-display text-[1.65rem] uppercase leading-none text-black/60 transition-colors hover:text-black",
                    isActive(item) ? "text-black" : "",
                  )}
                >
                  {item.label}
                </Link>
              ))}
            </nav>

            <div className="flex items-center gap-3">
              {instagramUrl ? (
                <a
                  href={instagramUrl}
                  target="_blank"
                  rel="noreferrer"
                  aria-label="Abrir Instagram de DejaVu Kebab"
                  title="Instagram"
                  className="inline-flex h-10 w-10 items-center justify-center border border-black text-black transition-colors hover:bg-black hover:text-white"
                >
                  <Instagram className="h-4 w-4" />
                </a>
              ) : null}

              <a
                href={primaryRestaurantPhone.href}
                className="inline-flex items-center gap-2 border border-black px-3 py-2 text-[11px] font-semibold uppercase tracking-[0.24em] text-black"
              >
                <Phone className="h-3.5 w-3.5" />
                {primaryRestaurantPhone.display}
              </a>
            </div>
          </div>

          {!open && (
            <Link
              href="/mis-pedidos"
              aria-current={pathname === "/mis-pedidos" ? "page" : undefined}
              className="inline-flex min-h-11 items-center justify-self-end whitespace-nowrap px-2 font-semibold underline underline-offset-4 lg:hidden"
            >
              Mis pedidos
            </Link>
          )}
          <button
            type="button"
            aria-expanded={open}
            aria-controls="mobile-navigation"
            aria-label={open ? "Cerrar navegacion" : "Abrir navegacion"}
            onClick={() => setOpen((current) => !current)}
            className="col-start-3 inline-flex h-12 w-12 items-center justify-center border border-black text-black lg:hidden"
          >
            {open ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
          </button>
        </div>

        {open ? (
          <div id="mobile-navigation" className="mt-5 border-t border-black/10 pt-5 lg:hidden">
            <nav className="grid gap-2">
              {navigationItems.map((item) => (
                <Link
                  key={item.label}
                  href={item.to}
                  onClick={() => setOpen(false)}
                  aria-current={isActive(item) ? "page" : undefined}
                  className={cn(
                    "border border-black/10 px-4 py-3 font-display text-[1.8rem] uppercase leading-none text-black/80",
                    isActive(item) ? "bg-primary text-primary-foreground" : "bg-white",
                  )}
                >
                  {item.label}
                </Link>
              ))}
            </nav>

            <div className="mt-4 flex flex-wrap gap-3">
              {instagramUrl ? (
                <a
                  href={instagramUrl}
                  target="_blank"
                  rel="noreferrer"
                  aria-label="Abrir Instagram de DejaVu Kebab"
                  className="inline-flex h-[50px] w-[50px] items-center justify-center border border-black bg-white text-black"
                >
                  <Instagram className="h-4 w-4" />
                </a>
              ) : null}

              <a
                href={primaryRestaurantPhone.href}
                className="inline-flex items-center gap-2 border border-gold bg-gold px-4 py-3 text-[11px] font-semibold uppercase tracking-[0.24em] text-gold-foreground"
              >
                <Phone className="h-3.5 w-3.5" />
                Llamar al local
              </a>
            </div>
          </div>
        ) : null}
      </div>

      <CheckerDivider />
    </header>
  );
};

export default Navbar;
