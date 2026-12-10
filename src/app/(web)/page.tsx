import { redirect } from "next/navigation";
import Home from "@/screens/Index";

const previousRoutes = new Set(["/carta", "/carta.pdf", "/contacto", "/nosotros", "/pedido-online"]);
type Query = Record<string, string | string[] | undefined>;

export default async function Page({ searchParams }: { searchParams: Promise<Query> }) {
  // GitHub Pages previously encoded a deep link as /?/carta&producto=... in its 404 fallback.
  const [route, ...parameters] = Object.entries(await searchParams);
  if (route && previousRoutes.has(route[0])) {
    const query = new URLSearchParams();
    for (const [key, values] of parameters) {
      for (const value of [values ?? ""].flat()) {
        const [first, ...remaining] = value.split("~and~");
        query.append(key, first);
        for (const [name, part] of new URLSearchParams(remaining.join("&"))) query.append(name, part);
      }
    }
    redirect(route[0] + (query.size ? "?" + query.toString() : ""));
  }
  return <Home />;
}
