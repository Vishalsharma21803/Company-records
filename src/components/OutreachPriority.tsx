"use client";
import { cx, inputCls } from "./ui-extra";

export const PRIORITY_LABEL = { all: "All priorities", high: "High priority", normal: "Normal priority" } as const;
export type PriorityFilter = keyof typeof PRIORITY_LABEL;
export function PriorityBadge({ priority }: { priority: "high" | "normal" }) {
  return priority === "high"
    ? <span data-testid="priority-badge" data-priority="high" title="From your college, a company you've applied to, or your stack" className="rounded-full bg-rose-50 px-1.5 py-0.5 text-[10.5px] font-semibold text-rose-700 ring-1 ring-rose-200">High</span>
    : <span data-testid="priority-badge" data-priority="normal" className="rounded-full bg-slate-50 px-1.5 py-0.5 text-[10.5px] font-medium text-slate-500 ring-1 ring-slate-200">Normal</span>;
}
export function PrioritySelect({ value, onChange }: { value: PriorityFilter; onChange: (v: PriorityFilter) => void }) {
  return <select aria-label="Priority" data-testid="priority-filter" className={cx(inputCls, "w-auto!")} value={value} onChange={(e) => onChange(e.target.value as PriorityFilter)}>
    {(Object.keys(PRIORITY_LABEL) as PriorityFilter[]).map((k) => <option key={k} value={k}>{PRIORITY_LABEL[k]}</option>)}
  </select>;
}
