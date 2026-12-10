"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { api, message } from "./client";
import { type Board, type Ticket } from "./types";

const initialNoticeKey = "dejavu.kitchen.notified.v1";
const reminderKey = "dejavu.kitchen.reminded.v1";
export const reminderDelay = 3 * 60_000;
export const arrival = (order: Ticket) => order.paidAt ?? order.created;
export const needsReminder = (order: Ticket, now: number) =>
  order.stage === "waiting" && order.payment === "paid" && now - arrival(order) >= reminderDelay;

function storedReceipts(key: string) {
  try {
    const values: unknown = JSON.parse(localStorage.getItem(key) || "[]");
    if (Array.isArray(values)) return new Set<number>(values.filter(Number.isSafeInteger));
  } catch {
    /* Storage can be unavailable in private browsing. */
  }
  return new Set<number>();
}

function saveReceipts(key: string, values: Set<number>) {
  try {
    localStorage.setItem(key, JSON.stringify([...values]));
  } catch {
    /* The in-memory receipts still suppress repeats until this tab closes. */
  }
}

function playTone(audio: AudioContext, reminder: boolean) {
  const at = audio.currentTime;
  const tone = audio.createOscillator();
  const gain = audio.createGain();
  const duration = reminder ? 0.66 : 0.38;
  tone.frequency.setValueAtTime(740, at);
  tone.frequency.setValueAtTime(988, at + 0.12);
  if (reminder) tone.frequency.setValueAtTime(740, at + 0.34);
  gain.gain.setValueAtTime(0.08, at);
  gain.gain.exponentialRampToValueAtTime(0.001, at + duration);
  tone.connect(gain);
  gain.connect(audio.destination);
  tone.onended = () => {
    tone.disconnect();
    gain.disconnect();
  };
  tone.start(at);
  tone.stop(at + duration);
}

type Receipts = { arrival: Set<number>; reminder: Set<number> };
function notify(orders: Ticket[], audio: AudioContext | null, receipts: Receipts, now: number) {
  if (audio?.state !== "running") return;
  const waiting = orders.filter((o) => o.stage === "waiting" && o.payment === "paid");
  const fresh = waiting.filter((o) => !receipts.arrival.has(o.number));
  const late = waiting.filter((o) => needsReminder(o, now) && !receipts.reminder.has(o.number));
  if (!fresh.length && !late.length) return;
  playTone(audio, late.length > 0);
  for (const o of fresh) receipts.arrival.add(o.number);
  for (const o of late) receipts.reminder.add(o.number);
  if (fresh.length) saveReceipts(initialNoticeKey, receipts.arrival);
  if (late.length) saveReceipts(reminderKey, receipts.reminder);
}

type Connection = "checking" | "connected" | "offline";
export function useKitchenBoard(initial: Board) {
  const [board, setBoard] = useState(initial);
  const [connection, setConnection] = useState<Connection>("checking");
  const [lastSync, setLastSync] = useState<number | null>(null);
  const [now, setNow] = useState<number | null>(null);
  const [ready, setReady] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [sound, setSound] = useState(false);
  const editing = useRef(false);
  const active = useRef<AbortController | null>(null);
  const audio = useRef<AudioContext | null>(null);
  const receipts = useRef<Receipts>({ arrival: new Set(), reminder: new Set() });
  const mounted = useRef(false);

  const invalidate = useCallback(() => {
    active.current?.abort();
    active.current = null;
  }, []);
  const refresh = useCallback(async () => {
    if (!mounted.current || active.current) return;
    if (!navigator.onLine) {
      setConnection("offline");
      return;
    }
    const request = new AbortController();
    active.current = request;
    const timeout = setTimeout(() => request.abort(), 8000);
    try {
      const current = await api<Board>("/api/gestion", "GET", undefined, request.signal);
      if (active.current !== request) return;
      const now = Date.now();
      setBoard(current);
      setLastSync(now);
      setNow(now);
      setConnection("connected");
      try {
        notify(current.orders, audio.current, receipts.current, now);
      } catch {
        setSound(false);
        setError("No se ha podido reproducir el aviso. Puedes volver a activar el sonido.");
        void audio.current?.suspend().catch(() => undefined);
      }
    } catch {
      if (active.current === request) setConnection("offline");
    } finally {
      clearTimeout(timeout);
      if (active.current === request) active.current = null;
    }
  }, []);
  useEffect(() => {
    mounted.current = true;
    setReady(true);
    receipts.current = { arrival: storedReceipts(initialNoticeKey), reminder: storedReceipts(reminderKey) };
    const poll = () => {
      setNow(Date.now());
      if (!editing.current) void refresh();
    };
    const offline = () => {
      invalidate();
      setConnection("offline");
    };
    const visible = () => {
      if (document.visibilityState === "visible") poll();
    };
    poll();
    const timer = setInterval(poll, 3000);
    window.addEventListener("offline", offline);
    window.addEventListener("online", poll);
    window.addEventListener("focus", poll);
    document.addEventListener("visibilitychange", visible);
    return () => {
      mounted.current = false;
      clearInterval(timer);
      window.removeEventListener("offline", offline);
      window.removeEventListener("online", poll);
      window.removeEventListener("focus", poll);
      document.removeEventListener("visibilitychange", visible);
      invalidate();
      if (audio.current) {
        audio.current.onstatechange = null;
        void audio.current.close().catch(() => undefined);
      }
      audio.current = null;
    };
  }, [invalidate, refresh]);

  async function update(cmd: unknown) {
    if (editing.current || connection !== "connected" || !navigator.onLine) return false;
    editing.current = true;
    invalidate();
    setBusy(true);
    setError("");
    try {
      await api("/api/gestion", "POST", cmd, AbortSignal.timeout(12000));
      return true;
    } catch (e) {
      if (mounted.current)
        setError(
          e instanceof Error && "status" in e
            ? message(e)
            : "No se ha podido confirmar el cambio. Comprueba el estado de la comanda al reconectar.",
        );
      return false;
    } finally {
      await refresh();
      editing.current = false;
      if (mounted.current) setBusy(false);
    }
  }
  async function toggleSound() {
    try {
      if (sound && audio.current) {
        await audio.current.suspend();
        setSound(false);
        return;
      }
      audio.current ??= new AudioContext();
      audio.current.onstatechange = () => setSound(audio.current?.state === "running");
      await audio.current.resume();
      setSound(true);
      if (connection === "connected") notify(board.orders, audio.current, receipts.current, Date.now());
    } catch {
      setError("Esta tablet no ha podido activar el sonido. Los avisos visuales siguen disponibles.");
    }
  }
  return {
    board,
    connection,
    lastSync,
    now,
    ready,
    error,
    setError,
    busy,
    sound,
    update,
    refresh,
    toggleSound,
  };
}
