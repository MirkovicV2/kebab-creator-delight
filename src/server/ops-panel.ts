import type { Bindings } from "./env";
import { readOpsStatus } from "./ops-monitor";
import { staffAlertChannel } from "./ops-notifications";

export async function readOpsPanel(env: Bindings) {
  const channel = staffAlertChannel(env);
  const [monitor, notifications] = await Promise.all([
    readOpsStatus(env.DB),
    env.DB.prepare(`SELECT n.incident_id AS id, n.status FROM ops_notifications n
      JOIN ops_incidents i ON i.id=n.incident_id WHERE i.resolved_at IS NULL AND n.mode=?
      ORDER BY i.opened_at,i.id LIMIT 100`).bind(channel).all<{ id: number; status: string }>(),
  ]);
  return { ...monitor, channel, notifications: Object.fromEntries(notifications.results.map(n => [n.id, n.status])) };
}
export type OpsPanel = Awaited<ReturnType<typeof readOpsPanel>>;
