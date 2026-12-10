import type { Bindings } from "./env";
import { runOpsMonitor } from "./ops-monitor";
import { notifyOpenIncidents } from "./ops-notifications";

export async function runRestaurantMonitor(env: Bindings) {
  try {
    await runOpsMonitor(env);
  } finally {
    await notifyOpenIncidents(env);
  }
}
