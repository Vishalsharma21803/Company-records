/**
 * Fetch wrapper for idempotent reads that automatically retries transient browser/network drops
 * (such as ERR_NETWORK_CHANGED) and 502/503/504 responses before failing.
 */
export async function fetchWithRetry(
  input: RequestInfo | URL,
  init?: RequestInit,
  opts: { attempts?: number; delaysMs?: number[] } = {},
): Promise<Response> {
  const attempts = Math.max(1, opts.attempts ?? 3);
  const delays = opts.delaysMs ?? [350, 900];
  let lastErr: unknown;
  for (let i = 0; i < attempts; i++) {
    try {
      const res = await fetch(input, init);
      if (res.ok || (res.status < 502 && res.status !== 408)) return res;
      if (i + 1 >= attempts) return res;
    } catch (err) {
      if (init?.signal?.aborted || (err instanceof DOMException && err.name === "AbortError")) throw err;
      lastErr = err;
      if (i + 1 >= attempts) throw err;
    }
    const wait = delays[Math.min(i, delays.length - 1)] ?? 500;
    await new Promise<void>((resolve, reject) => {
      const sig = init?.signal;
      if (sig?.aborted) { reject(sig.reason ?? new DOMException("Aborted", "AbortError")); return; }
      const onAbort = () => { clearTimeout(t); reject(sig?.reason ?? new DOMException("Aborted", "AbortError")); };
      const t = setTimeout(() => { sig?.removeEventListener("abort", onAbort); resolve(); }, wait);
      sig?.addEventListener("abort", onAbort, { once: true });
    });
  }
  throw lastErr instanceof Error ? lastErr : new Error("Network error");
}
