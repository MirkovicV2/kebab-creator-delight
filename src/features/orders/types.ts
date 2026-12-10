export type Selection = Record<string, string[]>;
export interface CartLine {
  productId: string;
  quantity: number;
  selections: Selection;
}
export interface Customer {
  name: string;
  phone: string;
  email: string;
  postcode: string;
  zoneId: string;
  street: string;
  house: string;
  unit: string;
}
export interface ExtraSnapshot {
  group: string;
  name: string;
  cents: number;
}
export interface LineSnapshot {
  productId: string;
  name: string;
  quantity: number;
  baseCents: number;
  extras: ExtraSnapshot[];
  unitCents: number;
}
export const nextStage = {
  waiting: "accepted",
  accepted: "preparing",
  preparing: "delivering",
  delivering: "delivered",
} as const;
export type Stage = keyof typeof nextStage | "delivered" | "cancelled";
export const stageLabels: Record<Stage, string> = {
  waiting: "Pendiente de aceptación",
  accepted: "Aceptado",
  preparing: "En preparación",
  delivering: "En reparto",
  delivered: "Entregado",
  cancelled: "Cancelado",
};
export type Payment = "pending" | "paid" | "expired" | "refunded";
export interface PublicStatus {
  etaAt?: number;
  payment: Payment;
  stage?: Stage;
  number?: number;
}
export interface Ticket {
  paidAt: number | null;
  etaAt: number | null;
  number: number;
  created: number;
  name: string;
  phone: string;
  address: string;
  total_cents: number;
  fee_cents: number;
  paymentIntent: string | null;
  stage: Stage;
  payment: Payment;
  lines: LineSnapshot[];
}
export interface Board {
  orders: Ticket[];
  paused: boolean;
  products: { id: string; name: string; available: boolean }[];
}
export function money(cents: number) {
  return new Intl.NumberFormat("es-ES", { style: "currency", currency: "EUR" }).format(cents / 100);
}
