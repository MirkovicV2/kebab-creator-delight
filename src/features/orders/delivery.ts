import type { Hours, Zone } from "@/features/menu/data/catalog-types";

/** Minute offsets in Europe/Madrid. Both closing times are exclusive. */
export interface DeliveryWindow {
  start: number;
  cutoff: number;
  end: number;
}
export interface DeliveryDay {
  weekday: number;
  windows: DeliveryWindow[];
}
export interface DeliveryRules {
  zones: Zone[];
  days: DeliveryDay[];
}
export interface DeliverySettings extends DeliveryRules {
  version: number;
  confirmedAt: number | null;
}
export const dayNames = ["Lunes", "Martes", "Miércoles", "Jueves", "Viernes", "Sábado", "Domingo"];
export function timeLabel(minutes: number) {
  return String(Math.floor(minutes / 60)).padStart(2, "0") + ":" + String(minutes % 60).padStart(2, "0");
}
export function deliveryHours(day: DeliveryDay): Hours {
  const windows = day.windows.map(
    ({ start, cutoff, end }) =>
      timeLabel(start) +
      "–" +
      timeLabel(end) +
      (cutoff < end ? " (admisión hasta " + timeLabel(cutoff) + ")" : ""),
  );
  return {
    weekday: day.weekday,
    day: dayNames[day.weekday - 1],
    time: windows.join(" / ") || "Cerrado",
    windows: day.windows.map(({ start, cutoff }) => [start, cutoff]),
  };
}
const madrid = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Europe/Madrid",
  weekday: "short",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});
export function isOpen(catalog: { hours: Hours[]; paused: boolean }, now: Date) {
  if (catalog.paused) return false;
  const time = Object.fromEntries(madrid.formatToParts(now).map((part) => [part.type, part.value]));
  const day = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].indexOf(time.weekday) + 1;
  const minute = Number(time.hour) * 60 + Number(time.minute);
  return !!catalog.hours
    .find((h) => h.weekday === day)
    ?.windows.some(([start, end]) => minute >= start && minute < end);
}
export const normalizeStreet = (s: string) =>
  s.normalize("NFC").toLocaleLowerCase("es").replace(/\s+/g, " ").trim();
