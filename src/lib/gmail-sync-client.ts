"use client";

export type SyncResult = {
  scanned: number;
  inserted: number;
  matched: number;
  changed: number;
  filled: number;
  pending: number;
  hasMore?: boolean;
  remaining?: number;
  cloudTriaged?: number;
  lastSync: string;
};

export type SyncOutcome =
  | { ok: true; manual: boolean; result: SyncResult }
  | { ok: false; manual: boolean; status: number; error: string };

type Listener = (state: { syncing: boolean; lastOutcome: SyncOutcome | null }) => void;

const AUTO_COOLDOWN_MS = 15_000;
const MAX_BATCHES = 6;

let inFlight: Promise<SyncOutcome> | null = null;
let didInitialSync = false;
let lastStartedAt = 0;
let lastOutcome: SyncOutcome | null = null;
const listeners = new Set<Listener>();

function emit() {
  const snap = { syncing: inFlight !== null, lastOutcome };
  listeners.forEach((fn) => fn(snap));
}

export function subscribeGmailSync(fn: Listener): () => void {
  listeners.add(fn);
  fn({ syncing: inFlight !== null, lastOutcome });
  return () => { listeners.delete(fn); };
}

export function isGmailSyncing(): boolean {
  return inFlight !== null;
}

/**
 * Starts POST /api/emails/sync and keeps the promise alive across Next.js client-side
 * navigations (and uses keepalive: true so even a hard navigation won't cancel it).
 * Automatically continues batched syncs while result.hasMore is true (up to MAX_BATCHES).
 */
export function triggerGmailSync(opts: { manual?: boolean; force?: boolean; reason?: "reload" | "inbox" | "manual" } = {}): Promise<SyncOutcome> | null {
  const manual = Boolean(opts.manual);
  const force = Boolean(opts.force || manual);
  if (inFlight) return inFlight;
  const now = Date.now();
  if (!force && lastStartedAt && now - lastStartedAt < AUTO_COOLDOWN_MS) return null;
  lastStartedAt = now;
  const p = (async (): Promise<SyncOutcome> => {
    try {
      let total: SyncResult | null = null;
      for (let batch = 0; batch < MAX_BATCHES; batch++) {
        const r = await fetch("/api/emails/sync", { method: "POST", keepalive: true });
        const body = await r.json().catch(() => ({}));
        if (!r.ok) {
          if (total) return { ok: true, manual, result: total };
          return { ok: false, manual, status: r.status, error: body.error || "Gmail did not respond." };
        }
        const cur = body as SyncResult;
        total = total
          ? {
              ...cur,
              scanned: Math.max(total.scanned, cur.scanned),
              inserted: total.inserted + cur.inserted,
              matched: total.matched + cur.matched,
              changed: total.changed + cur.changed,
              filled: total.filled + cur.filled,
              cloudTriaged: (total.cloudTriaged ?? 0) + (cur.cloudTriaged ?? 0),
            }
          : cur;
        if (!cur.hasMore) break;
      }
      return { ok: true, manual, result: total! };
    } catch {
      return { ok: false, manual, status: 0, error: "Gmail did not respond." };
    }
  })().then((outcome) => {
    inFlight = null;
    lastOutcome = outcome;
    emit();
    return outcome;
  });
  inFlight = p;
  emit();
  return p;
}

/** Fires once per full browser page load/reload (not on SPA route changes). */
export function triggerInitialReloadSync(): void {
  if (didInitialSync) return;
  didInitialSync = true;
  triggerGmailSync({ reason: "reload" });
}
