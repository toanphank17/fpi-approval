"use client";
import { createContext, useContext, useEffect, useMemo, useRef, useState } from "react";

type Saver = { flush: () => Promise<boolean>; getLock: () => number };
type Bus = {
  register: (s: Saver) => () => void;
  /** Save pending form changes; resolves to the current lock version, or null if saving failed. */
  flushAll: () => Promise<number | null>;
  emit: (patch: { classification?: string }) => void;
  /** Run one save at a time with the newest lock version, and remember the lock it returns (form + quotation autosaves share it). */
  withLock: <T extends { ok: boolean; data?: unknown }>(fn: (lock: number) => Promise<T>) => Promise<T>;
  classification: string;
};

const Ctx = createContext<Bus | null>(null);

/** Lets sibling editors (form, quotations, submit) share autosave flushing and the latest lock version. */
export function EditorBusProvider({ children, initialClassification, initialLock }: { children: React.ReactNode; initialClassification: string; initialLock: number }) {
  const savers = useRef(new Set<Saver>());
  const [classification, setClassification] = useState(initialClassification);
  const serverLock = useRef(initialLock);
  const queue = useRef<Promise<unknown>>(Promise.resolve());
  useEffect(() => { serverLock.current = Math.max(serverLock.current, initialLock); }, [initialLock]);
  const bus = useMemo<Bus>(() => ({
    register: (s) => { savers.current.add(s); return () => { savers.current.delete(s); }; },
    flushAll: async () => {
      for (const s of savers.current) if (!(await s.flush())) return null;
      let lock = serverLock.current;
      for (const s of savers.current) lock = Math.max(lock, s.getLock());
      return lock;
    },
    emit: (p) => { if (p.classification) setClassification(p.classification); },
    withLock: (fn) => {
      const run = queue.current.catch(() => undefined).then(async () => {
        let lock = serverLock.current;
        for (const s of savers.current) lock = Math.max(lock, s.getLock());
        const r = await fn(lock);
        if (r.ok && typeof r.data === "number") serverLock.current = Math.max(serverLock.current, r.data);
        return r;
      });
      queue.current = run;
      return run;
    },
    classification,
  }), [classification]);
  return <Ctx.Provider value={bus}>{children}</Ctx.Provider>;
}

export function useEditorBus(): Bus {
  const b = useContext(Ctx);
  if (!b) throw new Error("EditorBusProvider missing");
  return b;
}
