"use client";
import { useState } from "react";
import { AlertTriangle, Radar } from "lucide-react";
import { PLUGIN_SOURCES, BOARDS, BOARD_LABEL, EXTRA_LABEL, EXTRA_SOURCES, PROVIDER_NAME, boardProvider, type Board, type ScraperHealth, type ScraperSettings } from "@/lib/scraper-settings";
import { Button, cx, inputCls } from "./ui";

const fmtTime = (iso?: string) => (iso ? new Date(iso).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "Asia/Kolkata" }) : "");
const bdLabel = (st?: string) => (!st ? "Not checked yet" : st === "active" ? "Active" : st === "suspended" ? "Suspended (credit used up)" : st === "no key" ? "No key on the dot computer" : st);
const money = (v?: number) => (v == null ? "Not checked yet" : `$${v.toFixed(2)} left`);

export function ScraperSettingsSection({ owner, saved, health, busy, onSave }: { owner: boolean; saved: ScraperSettings; health: ScraperHealth | null; busy: boolean; onSave: (s: ScraperSettings) => void }) {
  const [s, setS] = useState<ScraperSettings>(saved);
  const dirty = JSON.stringify(s) !== JSON.stringify(saved);
  const bdStatus = health?.brightdata?.status;
  const bdDown = !!bdStatus && bdStatus !== "active" && bdStatus !== "unknown";
  const usesBD = BOARDS.some((b) => s.boards[b].enabled && boardProvider(s, b) === "brightdata");
  const tregBal = health?.treg?.[s.treg_account]?.balance_usd;
  const setBoard = (b: Board, patch: Partial<ScraperSettings["boards"][Board]>) => setS({ ...s, boards: { ...s.boards, [b]: { ...s.boards[b], ...patch } } });

  return <section className="rounded-2xl border border-slate-200 bg-white p-5" data-testid="scraper-settings">
    <h2 className="flex items-center gap-2 font-semibold"><Radar className="size-4 text-indigo-600" />Job scraping</h2>
    <p className="mt-1 text-sm text-slate-600">Which service scrapes each job board on {owner ? "dot’s" : "the"} next run. Treg is the default. A board set to Bright Data never switches to Treg by itself: if Bright Data is down, that board is skipped and the run report says so.</p>

    {owner && <div className="mt-3 grid gap-2 sm:grid-cols-3" data-testid="scraper-health">
      <div className="rounded-lg bg-slate-50 p-3 text-sm"><span className="block text-xs text-slate-500">Bright Data</span>
        <span className={cx("font-medium", bdDown ? "text-rose-700" : bdStatus === "active" ? "text-emerald-700" : "text-slate-700")}>{bdLabel(bdStatus)}</span></div>
      <div className="rounded-lg bg-slate-50 p-3 text-sm"><span className="block text-xs text-slate-500">Treg · Company key</span>
        <span className="font-medium">{money(health?.treg?.company?.balance_usd)}</span></div>
      <div className="rounded-lg bg-slate-50 p-3 text-sm"><span className="block text-xs text-slate-500">Treg · Personal key</span>
        <span className="font-medium">{money(health?.treg?.personal?.balance_usd)}</span></div>
    </div>}
    {health?.checked_at && <p className="mt-1 text-xs text-slate-500">Checked by dot at the start of the last run · {fmtTime(health.checked_at)}</p>}
    {usesBD && bdDown && <p data-testid="bd-warning" className="mt-2 flex items-start gap-2 rounded-lg bg-amber-50 p-3 text-sm text-amber-900"><AlertTriangle className="mt-0.5 size-4 shrink-0" />Bright Data was {bdLabel(bdStatus).toLowerCase()} at the last check, so boards set to it will be skipped until it’s topped up or a new key is added.</p>}
    {tregBal != null && tregBal < 1 && <p data-testid="treg-warning" className="mt-2 flex items-start gap-2 rounded-lg bg-amber-50 p-3 text-sm text-amber-900"><AlertTriangle className="mt-0.5 size-4 shrink-0" />The {s.treg_account} Treg key has ${tregBal.toFixed(2)} left; a full run usually costs $0.60–1.20.</p>}

    <div className="mt-4 grid gap-3 sm:grid-cols-2">
      <label className="text-sm"><span className="mb-1 block text-slate-600">Default provider for job boards</span>
        <select data-testid="scraper-default" className={inputCls} value={s.default_provider} onChange={(e) => setS({ ...s, default_provider: e.target.value as ScraperSettings["default_provider"] })}>
          <option value="treg">Treg (recommended)</option><option value="brightdata">Bright Data</option></select></label>
      {owner && <label className="text-sm"><span className="mb-1 block text-slate-600">Treg key</span>
        <select data-testid="scraper-treg-account" className={inputCls} value={s.treg_account} onChange={(e) => setS({ ...s, treg_account: e.target.value as ScraperSettings["treg_account"] })}>
          <option value="company">Company key</option><option value="personal">Personal key</option></select></label>}
    </div>

    <h3 className="mt-5 mb-2 text-xs font-semibold uppercase tracking-wide text-slate-500">Job boards</h3>
    <div className="overflow-x-auto rounded-lg border border-slate-200">
      <table className="w-full text-sm" data-testid="scraper-boards">
        <thead className="bg-slate-50 text-left text-xs text-slate-500"><tr><th className="p-2 font-medium">Board</th><th className="p-2 font-medium">Scrape</th><th className="p-2 font-medium">Provider</th><th className="p-2 font-medium">Used on next run</th></tr></thead>
        <tbody className="divide-y divide-slate-100">
          {BOARDS.map((b) => {
            const eff = boardProvider(s, b);
            const skipped = s.boards[b].enabled && eff === "brightdata" && bdDown;
            return <tr key={b} data-testid={`board-row-${b}`}>
              <td className="p-2 font-medium">{BOARD_LABEL[b]}</td>
              <td className="p-2"><input type="checkbox" aria-label={`Scrape ${BOARD_LABEL[b]}`} data-testid={`board-on-${b}`} checked={s.boards[b].enabled} onChange={(e) => setBoard(b, { enabled: e.target.checked })} /></td>
              <td className="p-2"><select aria-label={`${BOARD_LABEL[b]} provider`} data-testid={`board-provider-${b}`} className={cx(inputCls, "py-1")} value={s.boards[b].provider} disabled={!s.boards[b].enabled}
                onChange={(e) => setBoard(b, { provider: e.target.value as ScraperSettings["boards"][Board]["provider"] })}>
                <option value="default">Default ({PROVIDER_NAME[s.default_provider]})</option><option value="treg">Treg</option><option value="brightdata">Bright Data</option></select></td>
              <td className={cx("p-2 text-xs", skipped ? "text-rose-700" : "text-slate-600")} data-testid={`board-effective-${b}`}>{!s.boards[b].enabled ? "Off" : skipped ? "Bright Data · will be skipped" : PROVIDER_NAME[eff]}</td>
            </tr>;
          })}
        </tbody>
      </table>
    </div>

    <h3 className="mt-5 mb-2 text-xs font-semibold uppercase tracking-wide text-slate-500">Other sources</h3>
    <div className="grid gap-2 sm:grid-cols-2">
      {EXTRA_SOURCES.filter((x) => owner || PLUGIN_SOURCES.includes(x)).map((x) => <label key={x} className="flex items-start gap-2 rounded-lg border border-slate-200 p-2 text-sm">
        <input type="checkbox" className="mt-1" data-testid={`source-on-${x}`} checked={s.sources[x]} onChange={(e) => setS({ ...s, sources: { ...s.sources, [x]: e.target.checked } })} />
        <span><span className="font-medium">{EXTRA_LABEL[x].name}</span><span className="block text-xs text-slate-500">{EXTRA_LABEL[x].via}</span></span></label>)}
    </div>

    <div className="mt-4 flex flex-wrap items-center gap-2">
      <Button variant="primary" data-testid="scraper-save" disabled={busy || !dirty} onClick={() => onSave(s)}>Save scraping choices</Button>
      {dirty && <Button variant="ghost" onClick={() => setS(saved)}>Discard</Button>}
      <span className="text-xs text-slate-500">{owner ? "Applies from dot’s next scrape. Keys stay on the dot computer; nothing here needs a key." : "Applies from your next search. Boards need a Treg or Bright Data key, kept on your computer."}</span>
    </div>
  </section>;
}
