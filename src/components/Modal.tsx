"use client";
import { useEffect, useRef, type ReactNode } from "react";
import { X } from "lucide-react";

export function Modal({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current;
    if (dialog && !dialog.open) dialog.showModal();
    return () => { if (dialog?.open) dialog.close(); };
  }, []);
  return <dialog ref={ref} aria-label={title} onCancel={(e) => { e.preventDefault(); onClose(); }}
    className="m-auto max-h-[85vh] w-[calc(100%-1.5rem)] max-w-2xl overflow-auto rounded-2xl p-0 shadow-2xl backdrop:bg-slate-950/40">
    <div className="sticky top-0 z-10 flex items-center justify-between border-b border-slate-200 bg-white px-5 py-3">
      <h2 className="font-semibold text-lg">{title}</h2>
      <button type="button" aria-label="Close" onClick={onClose} className="rounded-lg p-2 hover:bg-slate-100"><X className="size-5" /></button>
    </div>
    <div className="p-5">{children}</div>
  </dialog>;
}
