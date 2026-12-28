"use client";
import { parseEmailSegments } from "@/lib/email-links";

export function EmailBodyPreview({ text, className }: { text: string; className?: string }) {
  const segments = parseEmailSegments(text);
  return (
    <p className={className ? `whitespace-pre-wrap ${className}` : "whitespace-pre-wrap"}>
      {segments.map((seg, idx) =>
        seg.type === "link" ? (
          <a
            key={idx}
            href={seg.href}
            target="_blank"
            rel="noreferrer"
            className="font-medium text-indigo-700 underline hover:text-indigo-900"
          >
            {seg.label}
          </a>
        ) : (
          <span key={idx}>{seg.value}</span>
        ),
      )}
    </p>
  );
}
