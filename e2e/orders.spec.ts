import { test, expect } from "@playwright/test";
const fixture = "http://127.0.0.1:4186";
const secret = process.env.DEJAVU_E2E_TOKEN!;
test("a guest orders, returns early and a signed test payment reaches the tablet exactly once", async ({
  page,
  browser,
  request,
}) => {
  const auth = { "x-fixture-token": secret };
  const anonymousMailbox = await request.get("/gestion/correos", { maxRedirects: 0 });
  expect(anonymousMailbox.status()).toBe(307);
  expect(anonymousMailbox.headers().location).toMatch(/\/gestion\/acceso$/);
  expect((await request.get("/api/gestion")).status()).toBe(401);
  expect((await request.get("/api/gestion/incidencias")).status()).toBe(401);
  expect((await request.get("/gestion/incidencias", { maxRedirects: 0 })).status()).toBe(307);
  expect((await request.post("/api/gestion", { data: { type: "pause", paused: true } })).status()).toBe(
    401,
  );
  await page.goto("/gestion");
  await expect(page).toHaveURL(/\/gestion\/acceso$/);
  await page.goto("/pedido-online?producto=turkish-specialties-kebab");
  await expect(page.getByText(/El pago se simula en este equipo/)).toBeVisible();
  await page.getByLabel("Extra de pan", { exact: false }).check();
  await page.getByLabel("Unidades").fill("2");
  await page.getByRole("button", { name: /^Añadir/ }).click();
  await expect(page.getByText("17,90", { exact: false }).first()).toBeVisible();
  await page.reload();
  await expect(page.getByLabel("Cantidad de Kebab")).toHaveValue("2");
  await page.getByLabel("Nombre", { exact: true }).fill("Cliente Navegador");
  await page.getByLabel("Correo electrónico", { exact: true }).fill("cliente@example.com");
  await page.getByLabel("Teléfono", { exact: true }).fill("600222333");
  await page.getByLabel("Calle", { exact: true }).fill("Calle exterior");
  await page.getByLabel("Número", { exact: true }).fill("7");
  await page.getByLabel("Código postal").fill("28523");
  const payButton = page.getByRole("button", { name: /^Pagar 17,90.*en el simulador local$/ });
  await payButton.click();
  await expect(page.locator("main").getByRole("alert")).toContainText("fuera de la zona");
  await page.getByLabel("Calle", { exact: true }).fill("Calle de Prueba Rivas Centro");
  await page.route("https://checkout.stripe.com/**", (r) =>
    r.fulfill({ contentType: "text/html", body: "<main>Proveedor de ensayo</main>" }),
  );
  await payButton.click();
  await expect(page).toHaveURL(/^https:\/\/checkout.stripe.com\/c\/pay\/cs_test_/);
  const sessionId = page.url().split("/").pop()!;
  const session = await (await request.get(fixture + "/session/" + sessionId, { headers: auth })).json();
  expect(session.amount_total).toBe(1790);
  expect(session.customer_email).toBe("cliente@example.com");
  await page.goto(session.cancel_url);
  await expect(page.getByRole("heading", { name: "Has vuelto del simulador" })).toBeVisible();
  await page.goto(session.success_url);
  await expect(page.getByRole("heading", { name: "Confirmando pago" })).toBeVisible();
  await expect(page.getByText("Esperamos la confirmación del simulador local.")).toBeVisible();
  const tablet = await browser.newContext({
    viewport: { width: 1024, height: 768 },
    baseURL: "http://127.0.0.1:4175",
  });
  try {
    await tablet.addInitScript(() => {
      const create = AudioContext.prototype.createOscillator;
      AudioContext.prototype.createOscillator = function () {
        sessionStorage.setItem("soundCount", String(Number(sessionStorage.getItem("soundCount")) + 1));
        return create.call(this);
      };
    });
    const staff = await tablet.newPage();
    await staff.goto("/gestion");
    await staff.getByLabel("Usuario").fill("tablet");
    await staff.getByLabel("Contraseña").fill(secret);
    await staff.getByRole("button", { name: "Entrar", exact: true }).click();
    await expect(staff.getByRole("heading", { name: "Comandas" })).toBeVisible();
    await staff.getByRole("button", { name: "Pausar pedidos" }).click();
    await expect(staff.getByText("Pedidos a domicilio en pausa")).toBeVisible();
    await staff.getByRole("button", { name: "Reanudar pedidos" }).click();
    await staff.getByRole("button", { name: "Disponibilidad", exact: true }).click();
    await staff.getByLabel("Buscar plato").fill("Ensalada Cesar");
    await staff.getByRole("button", { name: "Marcar agotado" }).click();
    await expect(staff.getByRole("button", { name: "Volver a ofrecer" })).toBeVisible();
    const unavailable = await request.post("/api/checkout", {
      data: {
        attempt: crypto.randomUUID(),
        expectedTotalCents: 1540,
        items: [{ productId: "salads-ensalada-cesar", quantity: 1, selections: {} }],
        customer: {
          name: "Prueba",
          phone: "600000001",
          postcode: "28523",
          zoneId: "zona-1",
          street: "Calle de Prueba Rivas Centro",
          house: "1",
          unit: "",
        },
      },
    });
    expect(unavailable.status()).toBe(409);
    await staff.getByRole("button", { name: "Volver a ofrecer" }).click();
    await staff.getByRole("button", { name: /^En curso/ }).click();
    await staff.getByRole("button", { name: "Activar avisos sonoros" }).click();
    await expect(staff.getByText("No hay comandas en curso.")).toBeVisible();
    const emptyMailbox = await tablet.request.get("/gestion/correos");
    expect(await emptyMailbox.text()).not.toContain("cliente@example.com");
    for (let i = 0; i < 2; i++)
      expect((await request.post(fixture + "/confirm/" + sessionId, { headers: auth })).status()).toBe(200);
    await expect(page.getByText("Pago de ensayo local confirmado.", { exact: true })).toBeVisible();
    await expect(page.locator('main [aria-current="step"]')).toContainText("Pendiente de aceptación");
    const customerBrowser = page.context();
    await page.close();
    const tracking = await customerBrowser.newPage();
    await tracking.goto("/");
    await tracking.getByRole("link", { name: "Mis pedidos", exact: true }).click();
    await expect(tracking.getByRole("heading", { name: "Mis pedidos", exact: true })).toBeVisible();
    const trackingPath = new URL(session.success_url).pathname;
    await tracking.locator(`main a[href="${trackingPath}"]`).click();
    await expect(tracking).toHaveURL(session.success_url);
    const currentStep = tracking.locator('main [aria-current="step"]');
    await expect(currentStep).toContainText("Pendiente de aceptación");
    const ticket = staff.locator(".ticket");
    await expect(ticket).toHaveCount(1);
    await expect(ticket).toContainText("Cliente Navegador");
    await expect(ticket).toContainText("Extra de pan");
    await expect(ticket).toContainText("17,90");
    await expect(ticket).toContainText("600222333");
    const receipt = ticket.locator("details").filter({ hasText: "Ver pago de ensayo local" });
    await expect(ticket.locator('a[href^="https://dashboard.stripe.com/"]')).toHaveCount(0);
    await receipt.locator("summary").click();
    await expect(receipt).toHaveJSProperty("open", true);
    await expect(receipt).toContainText("17,90");
    await expect(receipt).toContainText(/Pedido #\d+/);
    const soundReceipts = () => staff.evaluate(() => localStorage.getItem("dejavu.kitchen.notified.v1"));
    await expect.poll(soundReceipts).toMatch(/^\[\d+\]$/);
    const receipts = await soundReceipts();
    await staff.reload();
    await staff.getByRole("button", { name: "Activar avisos sonoros" }).click();
    expect(await soundReceipts()).toBe(receipts);
    expect(await staff.evaluate(() => sessionStorage.getItem("soundCount"))).toBe("1");
    await expect(ticket).toHaveClass(/waiting/);
    for (const [action, stage] of [
      ["Aceptar", "Aceptado"],
      ["En preparación", "En preparación"],
      ["En reparto", "En reparto"],
      ["Entregado", "Entregado"],
    ]) {
      await ticket.getByRole("button", { name: action, exact: true }).click();
      await expect(currentStep).toContainText(stage);
      await expect(tracking.getByRole("heading", { name: stage, level: 1, exact: true })).toBeVisible();
      if (stage !== "Entregado") await expect(tracking.getByText(/Entrega estimada/)).toBeVisible();
    }
    await expect(ticket).toHaveCount(0);
    await staff.reload();
    await staff.getByRole("button", { name: "Historial" }).click();
    await expect(ticket).toContainText("Entregado");
    const publicResponse = await (await request.get("/api/pedidos/" + session.client_reference_id)).json();
    expect(Object.keys(publicResponse).sort()).toEqual(["number", "payment", "stage"]);
    await staff.getByRole("link", { name: "Correos de seguimiento" }).click();
    const email = staff.locator("details").filter({ hasText: "cliente@example.com" });
    await expect(email).toHaveCount(1);
    await email.locator("summary").click();
    const trackingLink = email.getByRole("link", { name: "Seguir mi pedido" });
    await expect(trackingLink).toHaveAttribute("href", session.success_url);
    const fromEmail = await browser.newPage();
    try {
      await fromEmail.goto((await trackingLink.getAttribute("href"))!);
      await expect(fromEmail.getByRole("heading", { name: "Entregado", exact: true })).toBeVisible();
      await expect(fromEmail.getByText("cliente@example.com")).toHaveCount(0);
    } finally {
      await fromEmail.close();
    }
    await staff.getByRole("link", { name: "Volver a comandas" }).click();
    await staff.getByRole("button", { name: "Cerrar sesión" }).click();
    await expect(staff).toHaveURL(/gestion\/acceso/);
    expect((await tablet.request.get("/api/gestion")).status()).toBe(401);
  } finally {
    await tablet.close();
  }
});
