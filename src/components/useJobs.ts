"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { fetchWithRetry } from "@/lib/fetch-retry";
import type { JobRow } from "@/lib/queries";
import { useToast } from "./ui";

export type { JobRow };

export function useJobs(initial: JobRow[]) {
  const [jobs, setJobs] = useState<JobRow[]>(initial);
  const toast = useToast();
  const pending = useRef(0);
  useEffect(() => {
    const warn = (e: BeforeUnloadEvent) => { if (pending.current > 0) { e.preventDefault(); e.returnValue = ""; } };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, []);

  const reload = useCallback(async () => {
    try {
      const r = await fetchWithRetry("/api/jobs", { cache: "no-store" });
      if (r.status === 401) { window.location.href = "/login"; return; }
      if (r.ok) setJobs(await r.json());
    } catch {
      /* keep current jobs on transient network drop */
    }
  }, []);

  const patchJob = useCallback(async (id: string, data: Partial<JobRow> & Record<string, unknown>, msg?: string) => {
    let prev: JobRow[] = [];
    setJobs((js) => { prev = js; return js.map((j) => (j.id === id ? { ...j, ...data } : j)); });
    pending.current++;
    let r: Response;
    try {
      r = await fetch(`/api/jobs/${id}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(data) });
    } catch {
      setJobs(prev);
      toast("Network error — couldn't save. Please try again.", false);
      return false;
    } finally {
      pending.current--;
    }
    if (!r.ok) {
      setJobs(prev);
      toast((await r.json().catch(() => ({}))).error || "Couldn't save", false);
      return false;
    }
    const res = await r.json();
    setJobs((js) => js.map((j) => (j.id === id ? { ...j, ...res, updated_at: new Date().toISOString() } : j)));
    if (msg) toast(msg);
    return true;
  }, [toast]);

  const patchReferral = useCallback(async (jobId: string, refId: string, data: { status?: string; message?: string; subject?: string; email?: string; linkedin_message?: string; connect_note?: string }, msg?: string) => {
    let r: Response;
    try {
      r = await fetch(`/api/referrals/${refId}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(data) });
    } catch {
      toast("Network error — couldn't update referral", false);
      return;
    }
    if (!r.ok) { toast("Couldn't update referral", false); return; }
    const res = await r.json();
    setJobs((js) => js.map((j) => j.id !== jobId ? j : { ...j, referrals: j.referrals.map((f) => (f.id === refId ? { ...f, ...data, sent_at: res.sent_at, followup_at: res.followup_at ?? f.followup_at } : f)) }));
    if (msg) toast(msg);
  }, [toast]);

  return { jobs, setJobs, reload, patchJob, patchReferral };
}
