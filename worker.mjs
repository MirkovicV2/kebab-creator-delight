import nextWorker from "./.open-next/worker.js";
import { runRestaurantMonitor } from "./src/server/restaurant-monitor.ts";

export * from "./.open-next/worker.js";
export default {
  fetch: nextWorker.fetch,
  async scheduled(_event, env) {
    await runRestaurantMonitor(env);
  },
};
