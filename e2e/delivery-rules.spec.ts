import { test, expect } from "@playwright/test";
import type { DeliverySettings } from "../src/features/orders/delivery";

test("staff update a delivery fee on the tablet and the next guest checkout uses it", async ({
  page,
  context,
  browser,
  request,
  baseURL,
}) => {
  const endpoint = "/api/gestion/reparto";
  expect((await request.get(endpoint)).status()).toBe(401);
  expect((await request.put(endpoint, { data: {} })).status()).toBe(401);
  await page.goto("/gestion/reparto");
  await expect(page).toHaveURL(/\/gestion\/acceso$/);
  expect(
    (
      await context.request.post("/api/gestion/sesion", {
        data: { username: "tablet", password: process.env.DEJAVU_E2E_TOKEN },
      })
    ).ok(),
  ).toBe(true);
  const original: DeliverySettings = await (await context.request.get(endpoint)).json();
  const guest = await browser.newPage({ baseURL });
  try {
    await page.goto("/gestion/reparto");
    await expect(page.getByRole("heading", { name: "Reglas de reparto" })).toBeVisible();
    await page.getByLabel("Portes (€)").first().fill("3,18");
    await page.getByRole("button", { name: "Guardar reglas provisionales" }).click();
    await expect(page.getByRole("status")).toContainText("Reglas guardadas");
    await page.reload();
    await expect(page.getByLabel("Portes (€)").first()).toHaveValue("3.18");
    await guest.goto("/pedido-online");
    await expect(guest.getByText(/condiciones de reparto son provisionales/)).toBeVisible();
    await expect(guest.getByRole("heading", { name: "Tu carrito" }).locator("..")).toContainText("3,18");
  } finally {
    await guest.close();
    const { version } = await (await context.request.get(endpoint)).json();
    const restored = await context.request.put(endpoint, {
      data: { version, zones: original.zones, days: original.days, confirm: false },
    });
    expect(restored.ok()).toBe(true);
  }
});
