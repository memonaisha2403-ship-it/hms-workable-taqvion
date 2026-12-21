import { useEffect, useState, useCallback } from "react";
import { api } from "./api";

// Only explicitly permitted, non-sensitive actions may be queued offline (staff attendance check-in/out).
const KEY = "tq-offline-queue";
const ALLOWED = ["/attendance/check"];

const read = () => JSON.parse(localStorage.getItem(KEY) || "[]");
const write = (q) => {
  localStorage.setItem(KEY, JSON.stringify(q));
  window.dispatchEvent(new Event("tq-queue"));
};

export async function postOrQueue(url, body) {
  if (navigator.onLine) return (await api.post(url, body)).data;
  if (!ALLOWED.includes(url)) throw new Error("You are offline. This action needs a connection.");
  write([...read(), { url, body, at: Date.now() }]);
  return { queued: true };
}

export async function flushQueue() {
  const q = read();
  const left = [];
  for (const item of q) {
    try {
      await api.post(item.url, item.body);
    } catch (e) {
      if (!e.response) left.push(item);
    }
  }
  write(left);
}

export function useNetStatus() {
  const [online, setOnline] = useState(navigator.onLine);
  const [pending, setPending] = useState(read().length);
  const [syncing, setSyncing] = useState(false);
  const sync = useCallback(async () => {
    if (!read().length) return;
    setSyncing(true);
    await flushQueue();
    setSyncing(false);
  }, []);
  useEffect(() => {
    const on = () => { setOnline(true); sync(); };
    const off = () => setOnline(false);
    const q = () => setPending(read().length);
    window.addEventListener("online", on);
    window.addEventListener("offline", off);
    window.addEventListener("tq-queue", q);
    if (navigator.onLine) sync();
    return () => {
      window.removeEventListener("online", on);
      window.removeEventListener("offline", off);
      window.removeEventListener("tq-queue", q);
    };
  }, [sync]);
  return { online, pending, syncing };
}
