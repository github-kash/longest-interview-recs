// Persistent "thumbnails on/off" view preference shared across pages.
// Same useSyncExternalStore pattern as savedStore so all subscribers update
// when the user toggles, including across browser tabs.

import { useSyncExternalStore, useCallback } from "react";

export type ViewMode = "cards" | "list";

const KEY = "recs:view:v1";

function read(): ViewMode {
  try {
    return typeof localStorage !== "undefined" && localStorage.getItem(KEY) === "list"
      ? "list"
      : "cards";
  } catch {
    return "cards";
  }
}

const subscribers = new Set<() => void>();

function emit() {
  for (const fn of subscribers) fn();
}

if (typeof window !== "undefined") {
  window.addEventListener("storage", (e) => {
    if (e.key === KEY) emit();
  });
}

function subscribe(cb: () => void) {
  subscribers.add(cb);
  return () => { subscribers.delete(cb); };
}

export function useViewMode(): [ViewMode, (v: ViewMode) => void] {
  const view = useSyncExternalStore(subscribe, read, () => "cards" as ViewMode);
  const setView = useCallback((v: ViewMode) => {
    try { localStorage.setItem(KEY, v); } catch {}
    emit();
  }, []);
  return [view, setView];
}
