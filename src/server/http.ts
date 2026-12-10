import { ZodError } from "zod";

export class Problem extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}
export function json(data: unknown, status = 200) {
  return Response.json(data, {
    status,
    headers: { "Cache-Control": "private, no-store", "Referrer-Policy": "no-referrer" },
  });
}
export async function endpoint(action: () => Promise<Response>) {
  try {
    return await action();
  } catch (error) {
    if (error instanceof Problem) return json({ error: error.message }, error.status);
    if (error instanceof ZodError || error instanceof SyntaxError)
      return json({ error: "Revisa los datos enviados." }, 400);
    // Keep bodies, addresses, Stripe payloads and secrets out of responses and logs.
    console.error(
      "Fallo interno al procesar la petición",
      error instanceof Error ? error.name : "desconocido",
    );
    return json({ error: "No se pudo completar la operación. Vuelve a intentarlo." }, 500);
  }
}
export async function input(request: Request, maxLength = 24000) {
  const origin = request.headers.get("origin");
  const target = new URL(request.url);
  const host = request.headers.get("host") || target.host;
  if (origin && origin !== target.protocol + "//" + host) throw new Problem(403, "Origen no permitido.");
  if (!request.headers.get("content-type")?.startsWith("application/json"))
    throw new Problem(415, "Envía datos JSON.");
  const text = await request.text();
  if (text.length > maxLength) throw new Problem(413, "Los datos enviados superan el tamaño permitido.");
  return JSON.parse(text) as unknown;
}
export async function digest(text: string) {
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return Array.from(new Uint8Array(bytes), (b) => b.toString(16).padStart(2, "0")).join("");
}
