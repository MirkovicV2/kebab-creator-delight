"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "./client";
import type { PublicStatus } from "./types";

function stopsPolling(status: PublicStatus) {
  return (
    status.payment === "expired" ||
    status.stage === "delivered" ||
    (status.stage === "cancelled" && status.payment === "refunded")
  );
}

type Snapshot = { reference: string; data: PublicStatus | null; error: string; missing: boolean };

export function useOrderStatus(reference: string) {
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);
  const refresh = useRef<() => void>(() => {});
  const retry = useCallback(() => refresh.current(), []);

  useEffect(() => {
    let active = true;
    let request: AbortController | null = null;
    let timer: ReturnType<typeof setTimeout>;
    let lastStatus: PublicStatus | null = null;
    const isVisible = () => document.visibilityState !== "hidden";

    async function read() {
      if (!active || request || !isVisible()) return;
      clearTimeout(timer);
      const controller = new AbortController();
      request = controller;
      const timeout = setTimeout(() => controller.abort(), 12000);
      let delay = 3000;
      try {
        const status = await api<PublicStatus>("/api/pedidos/" + encodeURIComponent(reference), "GET", undefined, controller.signal);
        if (!active) return;
        lastStatus = status;
        setSnapshot({ reference, data: status, error: "", missing: false });
        if (stopsPolling(status)) delay = 0;
      } catch (error) {
        if (!active) return;
        const missing = (error as { status?: number }).status === 404;
        setSnapshot({
          reference,
          data: missing ? null : lastStatus,
          error: missing ? "" : "No se ha podido actualizar el pedido. Volveremos a intentarlo.",
          missing,
        });
        delay = missing ? 0 : 5000;
      } finally {
        clearTimeout(timeout);
        request = null;
        if (active && delay && isVisible()) timer = setTimeout(read, delay);
      }
    }

    function onVisibilityChange() {
      if (isVisible()) void read();
      else clearTimeout(timer);
    }

    refresh.current = read;
    void read();
    document.addEventListener("visibilitychange", onVisibilityChange);
    window.addEventListener("focus", read);
    window.addEventListener("online", read);
    window.addEventListener("pageshow", read);
    return () => {
      active = false;
      request?.abort();
      clearTimeout(timer);
      refresh.current = () => {};
      document.removeEventListener("visibilitychange", onVisibilityChange);
      window.removeEventListener("focus", read);
      window.removeEventListener("online", read);
      window.removeEventListener("pageshow", read);
    };
  }, [reference]);

  const current = snapshot?.reference === reference ? snapshot : null;
  return { data: current?.data ?? null, error: current?.error ?? "", missing: current?.missing ?? false, retry };
}
