import { expect, test } from "@playwright/test";
import type { Board, Ticket } from "../src/features/orders/types";

test("the tablet prioritises paid orders, reminds once, recovers its connection and accepts with an ETA", async ({
  page,
}) => {
  const signedIn = await page.context().request.post("/api/gestion/sesion", {
    data: { username: "tablet", password: process.env.DEJAVU_E2E_TOKEN },
  });
  expect(signedIn.ok()).toBe(true);
  const now = Date.now();
  const order = (number: number, paidAt: number | null): Ticket => ({
    number,
    paidAt,
    created: now - 100_000,
    etaAt: null,
    stage: "waiting",
    payment: "paid",
    name: "Prueba cocina",
    address: "Dirección de prueba",
    phone: "600000001",
    paymentIntent: null,
    total_cents: 1500,
    fee_cents: 250,
    lines: [
      {
        productId: "prueba",
        name: "Kebab",
        quantity: 1,
        baseCents: 1200,
        unitCents: 1250,
        extras: [{ group: "Salsas", name: "Salsa picante", cents: 50 }],
      },
    ],
  });
  const recent = order(101, now - 10_000);
  const older = order(102, null);
  const board: Board = { orders: [recent, older], products: [], paused: false };
  const commands: unknown[] = [];
  let reachable = true;
  await page.route("**/api/gestion", async (route) => {
    if (!reachable) return route.fulfill({ status: 503, json: { error: "No disponible" } });
    if (route.request().method() === "POST") {
      const command = route.request().postDataJSON();
      commands.push(command);
      if (command.type === "stage" && command.number === older.number) {
        older.stage = "accepted";
        older.etaAt = Date.now() + command.etaMinutes * 60_000;
        // The kitchen committed the acceptance but its reply never reached the tablet.
        reachable = false;
        return route.abort("connectionreset");
      }
      return route.fulfill({ json: { ok: true } });
    }
    return route.fulfill({ json: board });
  });
  await page.addInitScript(() => {
    const create = AudioContext.prototype.createOscillator;
    AudioContext.prototype.createOscillator = function () {
      sessionStorage.setItem("kitchenSounds", String(Number(sessionStorage.getItem("kitchenSounds")) + 1));
      return create.call(this);
    };
  });
  await page.goto("/gestion");
  await expect(page.getByText("Conectada", { exact: true })).toBeVisible();
  await expect(page.getByText(/Última sincronización/)).toContainText(/\d{1,2}:\d{2}:\d{2}/);
  const fresh = page.getByRole("region", { name: "Nuevos", exact: true });
  await expect(fresh.getByRole("article").first()).toHaveAccessibleName("Pedido #102");
  const first = fresh.getByRole("article", { name: "Pedido #102" });
  await expect(first.getByRole("list", { name: "Extras" })).toContainText("Salsa picante");
  await expect(first.getByRole("radio", { name: "45 min" })).toBeChecked();
  await page.getByRole("button", { name: "Activar avisos sonoros" }).click();
  const sounds = () => page.evaluate(() => Number(sessionStorage.getItem("kitchenSounds")));
  await expect.poll(sounds).toBe(1);
  older.paidAt = Date.now() - 185_000;
  await expect(first.getByText("Urge aceptar")).toBeVisible();
  await expect(page.getByText("Comanda sin aceptar", { exact: true })).toBeVisible();
  await expect.poll(sounds).toBe(2);
  await page.reload();
  await expect(page.getByText("Conectada", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Activar avisos sonoros" }).click();
  await expect(page.getByRole("button", { name: "Silenciar avisos" })).toBeVisible();
  expect(await sounds()).toBe(2);
  reachable = false;
  await page.evaluate(() => window.dispatchEvent(new Event("online")));
  await expect(page.getByText("Sin conexión", { exact: true })).toBeVisible();
  await expect(first.getByRole("button", { name: "Aceptar", exact: true })).toBeDisabled();
  await expect(page.getByRole("button", { name: "Pausar pedidos" })).toBeDisabled();
  await expect(first).toContainText("Dirección de prueba");
  reachable = true;
  await page.getByRole("button", { name: "Reintentar" }).click();
  await expect(page.getByText("Conectada", { exact: true })).toBeVisible();
  await first.locator("label").filter({ hasText: "60 min" }).click();
  await first.getByRole("button", { name: "Aceptar", exact: true }).click();
  await expect(page.getByText(/No se ha podido confirmar el cambio/)).toBeVisible();
  await expect(first.getByRole("button", { name: "Aceptar", exact: true })).toBeDisabled();
  await expect(page.getByText("Sin conexión", { exact: true })).toBeVisible();
  reachable = true;
  await page.getByRole("button", { name: "Reintentar" }).click();
  const accepted = page
    .getByRole("region", { name: "En cocina" })
    .getByRole("article", { name: "Pedido #102" });
  await expect(accepted.getByText(/Entrega estimada/)).toBeVisible();
  expect(commands).toEqual([{ type: "stage", number: 102, from: "waiting", to: "accepted", etaMinutes: 60 }]);
  await expect(page.getByText("Urge aceptar")).toHaveCount(0);
});
