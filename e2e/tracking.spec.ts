import { expect, test } from "@playwright/test";

test("a new browser can recover earlier orders using their private links", async ({ page }) => {
  const firstRef = "a475abe2-aa15-41c0-9fbe-b22c060ddfb1";
  const secondRef = "f0700a58-9657-4e31-9d51-0701dc65964d";
  const requests: string[] = [];
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "clipboard", { value: undefined });
  });
  await page.route("**/api/pedidos/**", async (route) => {
    const ref = new URL(route.request().url()).pathname.split("/").pop()!;
    requests.push(ref);
    if (ref === firstRef || ref === secondRef) {
      return route.fulfill({
        json: { payment: "paid", number: ref === firstRef ? 33 : 34, stage: "delivered" },
      });
    }
    return route.fulfill({ status: 404, json: { error: "Pedido no encontrado" } });
  });

  await page.goto("/mis-pedidos");
  await expect(page.getByText("Todavía no hay pedidos guardados en este navegador.")).toBeVisible();
  await expect(page.locator('main a[href^="/pedido/resultado/"]')).toHaveCount(0);
  expect(requests).toEqual([]);
  for (const ref of [firstRef, secondRef]) {
    await page.goto("/pedido/resultado/" + ref);
    await expect(page.getByRole("heading", { name: "Entregado", level: 1 })).toBeVisible();
  }
  await page.getByRole("button", { name: "Copiar enlace de seguimiento" }).click();
  await expect(page.getByLabel("Enlace de seguimiento para copiar")).toHaveValue(page.url());
  await page.goto("/pedido/resultado/6789db5f-b163-4ac7-a2d9-980ddbb3df56");
  await expect(page.getByRole("heading", { name: "Pedido no encontrado" })).toBeVisible();
  await page.goto("/mis-pedidos");
  const saved = page.locator('main a[href^="/pedido/resultado/"]');
  await expect(saved).toHaveCount(2);
  await expect(page.locator(`main a[href="/pedido/resultado/${firstRef}"]`)).toBeVisible();
  await expect(page.locator(`main a[href="/pedido/resultado/${secondRef}"]`)).toBeVisible();
});

test("keeps the last known stage offline and distinguishes cancellation from a confirmed refund", async ({ page }) => {
  const ref = "01f7f1cf-50cc-432a-adf0-e9cbb48e1b4a";
  let state: "accepted" | "offline" | "cancelled" | "refunded" = "accepted";
  await page.route("**/api/pedidos/" + ref, (route) => {
    if (state === "offline") return route.abort("internetdisconnected");
    return route.fulfill({
      json: {
        number: 35,
        payment: state === "refunded" ? "refunded" : "paid",
        stage: state === "accepted" ? "accepted" : "cancelled",
      },
    });
  });
  await page.goto("/pedido/resultado/" + ref);
  const stage = page.getByRole("heading", { level: 1 });
  await expect(stage).toHaveText("Aceptado");
  state = "offline";
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await expect(page.getByText(/No se ha podido actualizar el pedido/)).toBeVisible();
  await expect(stage).toHaveText("Aceptado");

  state = "cancelled";
  await page.evaluate(() => window.dispatchEvent(new Event("online")));
  await expect(stage).toHaveText("Cancelado");
  await expect(page.getByText("Pago de ensayo local confirmado.", { exact: true })).toBeVisible();
  await expect(page.getByText("Reembolso de ensayo local confirmado.", { exact: true })).toHaveCount(0);
  await expect(page.locator('main [aria-current="step"]')).toHaveCount(0);
  state = "refunded";
  await expect(page.getByText("Reembolso de ensayo local confirmado.", { exact: true })).toBeVisible();
  await expect(stage).toHaveText("Cancelado");
});
