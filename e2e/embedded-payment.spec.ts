import { expect, test } from "@playwright/test";

test("mounts the card form in the order page and waits for the webhook after completion", async ({
  page,
  request,
}) => {
  // Compile the history route before mounting Stripe so dev Fast Refresh cannot interrupt Checkout.
  await expect(await request.get("/mis-pedidos")).toBeOK();
  const ref = "eed56069-5547-4e8d-a52e-959700e49411";
  const attempts: string[] = [];
  await page.route("**/api/checkout", (route) => {
    const body = route.request().postDataJSON();
    expect(body.expectedTotalCents).toBe(1790);
    expect(body.customer.email).toBe("cliente@example.com");
    attempts.push(body.attempt);
    return route.fulfill({
      json: { ref, clientSecret: "client_fixture", publishableKey: "pk_test_fixture" },
    });
  });
  await page.route("**/api/pedidos/" + ref, (route) => route.fulfill({ json: { payment: "pending" } }));
  // Exercise the SDK lifecycle without automating card fields or sending any request to Stripe.
  await page.addInitScript(() => {
    let firstMount = true;
    Object.assign(window, {
      Stripe: (key: string) => ({
        async createEmbeddedCheckoutPage(options: { clientSecret: string; onComplete: () => void }) {
          if (key !== "pk_test_fixture" || options.clientSecret !== "client_fixture") throw new Error();
          if (firstMount) {
            firstMount = false;
            throw new Error("Initial load failed");
          }
          const button = document.createElement("button");
          button.textContent = "Completar pago de ensayo";
          button.onclick = options.onComplete;
          return {
            mount: (element: HTMLElement) => element.append(button),
            destroy: () => {
              button.remove();
              sessionStorage.setItem("fixture_checkout_destroyed", "true");
            },
          };
        },
      }),
    });
  });

  await page.goto("/pedido-online?producto=turkish-specialties-kebab");
  await page.getByLabel("Extra de pan", { exact: false }).check();
  await page.getByLabel("Unidades").fill("2");
  await page.getByRole("button", { name: /^Añadir/ }).click();
  await page.getByLabel("Nombre", { exact: true }).fill("Cliente de ensayo");
  await page.getByLabel("Correo electrónico", { exact: true }).fill("cliente@example.com");
  await page.getByLabel("Teléfono", { exact: true }).fill("600222333");
  await page.getByLabel("Calle", { exact: true }).fill("Calle de Prueba Rivas Centro");
  await page.getByLabel("Número", { exact: true }).fill("1");
  await page.getByLabel("Código postal").fill("28523");
  const pay = page.getByRole("button", { name: /^Pagar 17,90/ });
  await pay.click();
  await expect(page.getByRole("heading", { name: "Pago del pedido" })).toBeVisible();
  await expect(page.locator("main").getByRole("alert")).toContainText("No se pudo cargar el formulario");
  await page.getByRole("button", { name: "Reintentar" }).click();
  const confirm = page.getByRole("button", { name: "Completar pago de ensayo" });
  await expect(confirm).toBeVisible();
  await expect(page).toHaveURL(/\/pedido-online\?/);
  const history = await page.context().newPage();
  await history.route("**/api/pedidos/" + ref, (route) => route.fulfill({ json: { payment: "pending" } }));
  await history.goto("/mis-pedidos");
  await expect(history.locator(`main a[href="/pedido/resultado/${ref}"]`)).toBeVisible();
  await history.close();
  const summary = page.getByRole("region", { name: "Resumen del pedido" });
  await summary.locator("summary").click();
  await expect(summary).toContainText("17,90");
  await expect(summary).toContainText("2 × Kebab");
  await expect(summary).toContainText("Extra de pan");
  await page.getByRole("button", { name: "Volver al carrito" }).click();
  expect(await page.evaluate(() => sessionStorage.getItem("fixture_checkout_destroyed"))).toBe("true");
  await expect(page.getByLabel("Nombre", { exact: true })).toHaveValue("Cliente de ensayo");
  await pay.click();
  await confirm.click();
  expect(attempts).toHaveLength(2);
  expect(attempts[1]).toBe(attempts[0]);
  await expect(page).toHaveURL(new RegExp("/pedido/resultado/" + ref + "$"));
  await expect(page.getByRole("heading", { name: "Confirmando pago" })).toBeVisible();
});
