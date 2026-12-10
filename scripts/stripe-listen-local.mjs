import { spawn, spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { readFile, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { createInterface } from "node:readline";
import { parseEnv } from "node:util";

const varsFile = path.resolve(".dev.vars");
const forwardTo = "http://localhost:3000/api/stripe/webhook";
const events = [
  "checkout.session.completed",
  "checkout.session.async_payment_succeeded",
  "checkout.session.expired",
  "charge.refunded",
  "refund.created",
  "refund.updated",
].join(",");
const signingToken = /\bwhsec_[A-Za-z0-9_+/=-]+/;
class ListenerError extends Error {}

async function updateSigningSecret(apiKey, signingSecret) {
  const contents = await readFile(varsFile, "utf8");
  const vars = parseEnv(contents);
  if (vars.STRIPE_SECRET_KEY !== apiKey)
    throw new ListenerError("La clave del sandbox ha cambiado. Reinicia el listener.");
  if (vars.STRIPE_WEBHOOK_SECRET === signingSecret) return;
  const line =
    /^([ \t]*(?:export[ \t]+)?STRIPE_WEBHOOK_SECRET[ \t]*=[ \t]*)(?:"[^"\r\n]*"|'[^'\r\n]*'|[^#'"\r\n]*?)([ \t]*(?:#[^\r\n]*)?)(?=\r?$)/gm;
  const newline = contents.includes("\r\n") ? "\r\n" : "\n";
  const updated = line.test(contents)
    ? contents.replace(line, (_, prefix, suffix) => prefix + signingSecret + suffix)
    : contents +
      (contents.endsWith("\n") ? "" : newline) +
      "STRIPE_WEBHOOK_SECRET=" +
      signingSecret +
      newline;
  if (parseEnv(updated).STRIPE_WEBHOOK_SECRET !== signingSecret)
    throw new ListenerError("Revisa el formato de STRIPE_WEBHOOK_SECRET en .dev.vars.");

  const temporary = varsFile + "." + randomUUID() + ".tmp";
  try {
    await writeFile(temporary, updated, { mode: 0o600, flag: "wx" });
    if ((await readFile(varsFile, "utf8")) !== contents)
      throw new ListenerError("Se editó .dev.vars durante la configuración. Reinicia el listener.");
    await rename(temporary, varsFile);
  } finally {
    await rm(temporary, { force: true });
  }
}

async function main() {
  if (process.argv.length !== 2) throw new ListenerError("Usa npm run stripe:listen sin argumentos.");
  if (!existsSync(varsFile)) throw new ListenerError("Configura la clave de tu sandbox en .dev.vars.");
  const { STRIPE_SECRET_KEY: apiKey } = parseEnv(await readFile(varsFile, "utf8"));
  if (
    !/^sk_test_[A-Za-z0-9_-]+$/.test(apiKey ?? "") ||
    apiKey.includes("REEMPLAZAR") ||
    apiKey === "sk_test_localfixture"
  )
    throw new ListenerError("Introduce una clave sk_test_ de tu sandbox en .dev.vars.");

  const portable =
    process.platform === "win32" && process.env.LOCALAPPDATA
      ? path.join(process.env.LOCALAPPDATA, "deja-vu-stripe-cli", "v1.56.2", "stripe.exe")
      : undefined;
  const cli = portable && existsSync(portable) ? portable : "stripe";
  const env = Object.fromEntries(
    Object.entries(process.env).filter(([key]) => !key.toUpperCase().startsWith("STRIPE_")),
  );
  env.STRIPE_API_KEY = apiKey;
  const args = [
    "listen",
    "--skip-update",
    "--color",
    "off",
    "--events",
    events,
    "--events-from",
    "@self",
    "--forward-to",
    forwardTo,
  ];
  const options = { env, windowsHide: true, stdio: ["ignore", "pipe", "pipe"] };

  // The CLI's stdout and stderr may both contain credentials. Only pass known status messages to the terminal.
  const probe = spawnSync(cli, [...args, "--print-secret"], {
    ...options,
    encoding: "utf8",
    timeout: 30000,
  });
  if (probe.error?.code === "ENOENT")
    throw new ListenerError("Instala la CLI de Stripe o añádela al PATH.");
  if (probe.status !== 0)
    throw new ListenerError(
      "Stripe no pudo preparar el webhook. Comprueba la clave, los permisos del sandbox y la conexión.",
    );
  const signingSecret = (probe.stdout + "\n" + probe.stderr).match(signingToken)?.[0];
  if (!signingSecret) throw new ListenerError("La CLI no devolvió un secreto de firma válido.");
  await updateSigningSecret(apiKey, signingSecret);

  const child = spawn(cli, args, options);
  let stopping = false;
  let secretMismatch = false;
  function stop() {
    stopping = true;
    child.kill();
  }
  process.once("SIGINT", stop);
  process.once("SIGTERM", stop);
  try {
    const closed = new Promise((resolve, reject) => {
      child.once("close", resolve);
      child.once("error", () => reject(new ListenerError("No se pudo iniciar Stripe CLI.")));
    });
    for (const stream of [child.stdout, child.stderr]) {
      const reader = createInterface({ input: stream });
      reader.on("line", (line) => {
        const advertised = line.match(signingToken)?.[0];
        if (advertised && advertised !== signingSecret) {
          secretMismatch = true;
          child.kill();
          return;
        }
        if (!secretMismatch && /\bReady!/i.test(line))
          console.log("Stripe Sandbox conectado. Webhooks activos en " + forwardTo);
        const status = line.match(/<--\s+\[(\d{3})\]/)?.[1];
        if (status) console.log("Respuesta del webhook local: HTTP " + status);
      });
    }
    const exitCode = await closed;
    if (secretMismatch)
      throw new ListenerError(
        "La firma anunciada por Stripe cambió. Reinicia el listener para sincronizarla.",
      );
    if (exitCode !== 0 && !stopping)
      throw new ListenerError("Se interrumpió el listener del sandbox. Vuelve a iniciarlo.");
  } finally {
    process.off("SIGINT", stop);
    process.off("SIGTERM", stop);
  }
}
main().catch((error) => {
  console.error(
    error instanceof ListenerError
      ? error.message
      : "No se pudo leer o actualizar la configuración local del listener.",
  );
  process.exitCode = 1;
});
