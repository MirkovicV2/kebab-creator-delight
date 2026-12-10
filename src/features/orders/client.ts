export async function api<T>(url: string, method = "GET", data?: unknown, signal?: AbortSignal): Promise<T> {
  const response = await fetch(url, {
    method,
    signal,
    cache: "no-store",
    ...(data === undefined
      ? {}
      : { headers: { "Content-Type": "application/json" }, body: JSON.stringify(data) }),
  });
  if (response.status === 401 && url === "/api/gestion") window.location.assign("/gestion/acceso");
  const result = await response.json();
  if (!response.ok)
    throw Object.assign(new Error(result.error || "No se pudo completar la operación."), {
      status: response.status,
    });
  return result as T;
}
export function message(e: unknown) {
  return e instanceof Error ? e.message : "Error de conexión.";
}
