import { getPlatformProxy } from "wrangler";
import { setTimeout as sleep } from "node:timers/promises";
import { runRestaurantMonitor } from "../src/server/restaurant-monitor.ts";

const proxy = await getPlatformProxy({
  configPath: process.env.DEJAVU_DEV_CONFIG || "wrangler.jsonc",
  remoteBindings: false,
  envFiles: [],
  ...(process.env.DEJAVU_TEST_DB ? { persist: { path: process.env.DEJAVU_TEST_DB } } : {}),
});
const controller = new AbortController();
for (const signal of ["SIGINT", "SIGTERM"]) process.once(signal, () => controller.abort());
try {
  do {
    const started = Date.now();
    try {
      await runRestaurantMonitor(proxy.env);
    } catch (error) {
      console.error("La supervisión de pedidos no ha terminado. Comprueba las migraciones locales.", error.name);
      if (process.argv.includes("--once")) process.exitCode = 1;
    }
    if (process.argv.includes("--once") || controller.signal.aborted) break;
    await sleep(Math.max(1000, 60000 - (Date.now() - started)), undefined, { signal: controller.signal })
      .catch(error => { if (error.name !== "AbortError") throw error; });
  } while (!controller.signal.aborted);
} finally {
  await proxy.dispose();
}
