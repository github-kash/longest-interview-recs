// localStorage-backed "save for later" store.
// Each visitor's saved set lives in their own browser — no backend, no auth.
// Hooks use useSyncExternalStore so per-id subscribers bail out when their
// snapshot is unchanged, keeping toggles cheap with hundreds of cards.

import { useSyncExternalStore, useCallback } from "react";

const STORAGE_KEY = "recs:saved:v1";

let cache: Set<string> | null = null;

function read(): Set<string> {
  if (cache) return cache;
  try {
    const raw = typeof localStorage !== "undefined" ? localStorage.getItem(STORAGE_KEY) : null;
    cache = raw ? new Set(JSON.parse(raw)) : new Set();
  } catch {
    cache = new Set();
  }
  return cache;
}

function write(next: Set<string>) {
  cache = next;
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify([...next]));
  } catch {
    // quota / privacy mode — silently no-op
  }
}

const subscribers = new Set<() => void>();

function emit() {
  for (const fn of subscribers) fn();
}

if (typeof window !== "undefined") {
  window.addEventListener("storage", (e) => {
    if (e.key === STORAGE_KEY) {
      cache = null;
      emit();
    }
  });
}

function subscribe(cb: () => void) {
  subscribers.add(cb);
  return () => { subscribers.delete(cb); };
}

export function useIsSaved(id: string): boolean {
  return useSyncExternalStore(
    subscribe,
    () => read().has(id),
    () => false
  );
}

export function useSavedCount(): number {
  return useSyncExternalStore(
    subscribe,
    () => read().size,
    () => 0
  );
}

export function useSavedIds(): Set<string> {
  return useSyncExternalStore(
    subscribe,
    () => read(),
    () => new Set<string>()
  );
}

export function useToggleSaved() {
  return useCallback((id: string) => {
    const next = new Set(read());
    if (next.has(id)) next.delete(id);
    else next.add(id);
    write(next);
    emit();
  }, []);
}
