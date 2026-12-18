"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import type { ActionResult } from "@/lib/errors";

/**
 * Debounced autosave with an optimistic-concurrency token. `save(lock, value)` must return the new lock version.
 * One save runs at a time; edits made during a save keep the form dirty and are saved by the next debounce.
 */
export function useAutosave<T>(value: T, initialLock: number, save: (lock: number, v: T) => Promise<ActionResult<number>>, enabled: boolean, delay = 1500,
  shared?: { withLock: (fn: (lock: number) => Promise<ActionResult<number>>) => Promise<ActionResult<number>> }) {
  const json = JSON.stringify(value);
  const [savedJson, setSavedJson] = useState(json);
  const [saving, setSaving] = useState(false);
  const [savedAt, setSavedAt] = useState<Date | null>(null);
  const [error, setError] = useState<ActionResult<number> | null>(null);
  const [lock, setLock] = useState(initialLock);
  const [seenInitialLock, setSeenInitialLock] = useState(initialLock);
  // Server-side changes (e.g. quotation edits) bump the lock version: adopt the newer one.
  if (initialLock !== seenInitialLock) {
    setSeenInitialLock(initialLock);
    if (initialLock > lock) setLock(initialLock);
  }
  const lockRef = useRef(lock);
  const latest = useRef(value);
  const inFlight = useRef<Promise<boolean> | null>(null);
  useEffect(() => { lockRef.current = lock; latest.current = value; });

  const dirty = enabled && json !== savedJson;

  const run = useCallback((): Promise<boolean> => {
    if (inFlight.current) return inFlight.current;
    const snapshot = latest.current;
    setSaving(true);
    const call = shared ? shared.withLock((l) => save(Math.max(l, lockRef.current), snapshot)) : save(lockRef.current, snapshot);
    const p = call.then((r) => {
      inFlight.current = null;
      setSaving(false);
      if (r.ok) { lockRef.current = r.data; setLock(r.data); setSavedJson(JSON.stringify(snapshot)); setSavedAt(new Date()); setError(null); return true; }
      setError(r);
      return false;
    }, (err: unknown) => {
      // A thrown server action usually means the page is from an older deployment ("Failed to find Server Action"):
      // stop spinning and ask the user to reload instead of silently losing edits.
      inFlight.current = null;
      setSaving(false);
      const stale = /server action|deployment|fetch/i.test(err instanceof Error ? err.message : String(err));
      setError({ ok: false, error: { code: stale ? "STALE_PAGE" : "UNEXPECTED", detail: "network" } });
      return false;
    });
    inFlight.current = p;
    return p;
  }, [save, shared]);

  useEffect(() => {
    if (!dirty || error) return;
    const timer = setTimeout(() => { void run(); }, delay);
    return () => clearTimeout(timer);
  }, [dirty, json, error, delay, run]);

  useEffect(() => {
    const onUnload = (e: BeforeUnloadEvent) => { if (dirty || saving) e.preventDefault(); };
    window.addEventListener("beforeunload", onUnload);
    return () => window.removeEventListener("beforeunload", onUnload);
  }, [dirty, saving]);

  /** Save immediately (e.g. before submit or a quotation change). Resolves to false when saving failed. */
  const flush = useCallback(async () => {
    if (inFlight.current) await inFlight.current;
    if (JSON.stringify(latest.current) !== savedJson || error) return run();
    return true;
  }, [run, savedJson, error]);

  const getLock = useCallback(() => lockRef.current, []);
  const state: "idle" | "dirty" | "saving" | "saved" | "error" = saving ? "saving" : error ? "error" : dirty ? "dirty" : savedAt ? "saved" : "idle";
  return { lock, getLock, state, savedAt, error, flush };
}
