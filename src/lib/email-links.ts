// Safe clickable Markdown link helpers for outreach emails (28 Dec 2026).
// Stored email drafts may use [Label](https://...) for clean clickable links (e.g. Portfolio | Resume | Job post).
// Emails send multipart text + HTML so Gmail shows clickable labels while plain-text clients get readable URLs.

export type EmailSegment =
  | { type: "text"; value: string }
  | { type: "link"; label: string; href: string };

const MD_LINK_RE = /\[([^\]\r\n]{1,120})\]\((https?:\/\/[^\s)<>"]+)\)/g;
const BARE_URL_RE = /\bhttps?:\/\/[^\s<>"']+/g;

function safeHttpUrl(raw: string): string | null {
  try {
    const parsed = new URL(raw);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;
    return parsed.toString();
  } catch {
    return null;
  }
}

/** Parse plain text containing optional Markdown [Label](https://...) links into safe segments. */
export function parseEmailSegments(text: string): EmailSegment[] {
  const src = typeof text === "string" ? text : "";
  const out: EmailSegment[] = [];
  let last = 0;
  for (const m of src.matchAll(MD_LINK_RE)) {
    const start = m.index ?? 0;
    const raw = m[0];
    const label = m[1].trim();
    const href = safeHttpUrl(m[2]);
    if (!label || !href) continue;
    if (start > last) out.push({ type: "text", value: src.slice(last, start) });
    out.push({ type: "link", label, href });
    last = start + raw.length;
  }
  if (last < src.length) out.push({ type: "text", value: src.slice(last) });
  return out;
}

export function hasMarkdownLinks(text: string): boolean {
  return parseEmailSegments(text).some((seg) => seg.type === "link");
}

/** Convert [Label](https://...) links to readable plain text for the text/plain MIME fallback. */
export function emailToPlainText(text: string): string {
  const segs = parseEmailSegments(text);
  return segs
    .map((seg) => {
      if (seg.type === "text") return seg.value;
      return seg.label.toLowerCase() === seg.href.toLowerCase()
        ? seg.href
        : `${seg.label} (${seg.href})`;
    })
    .join("");
}

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function linkifyPlainChunk(chunk: string): string {
  let out = "";
  let last = 0;
  for (const m of chunk.matchAll(BARE_URL_RE)) {
    const start = m.index ?? 0;
    let rawUrl = m[0];
    let trail = "";
    while (rawUrl.length > 0 && /[.,;:!?)]$/.test(rawUrl)) {
      if (rawUrl.endsWith(")") && (rawUrl.match(/\(/g)?.length ?? 0) >= (rawUrl.match(/\)/g)?.length ?? 0)) break;
      trail = rawUrl.slice(-1) + trail;
      rawUrl = rawUrl.slice(0, -1);
    }
    const href = safeHttpUrl(rawUrl);
    if (!href) continue;
    if (start > last) out += escapeHtml(chunk.slice(last, start));
    out += `<a href="${escapeHtml(href)}" style="color:#1a73e8;text-decoration:underline;">${escapeHtml(rawUrl)}</a>${escapeHtml(trail)}`;
    last = start + m[0].length;
  }
  if (last < chunk.length) out += escapeHtml(chunk.slice(last));
  return out;
}

function renderInlineHtml(line: string): string {
  return parseEmailSegments(line)
    .map((seg) =>
      seg.type === "link"
        ? `<a href="${escapeHtml(seg.href)}" style="color:#1a73e8;text-decoration:underline;">${escapeHtml(seg.label)}</a>`
        : linkifyPlainChunk(seg.value),
    )
    .join("");
}

/** Render an outreach email as clean, natural Gmail-style HTML with clickable links. */
export function emailToHtml(text: string): string {
  const normalized = text.replace(/\r\n/g, "\n").trim();
  if (!normalized) return "";
  const paragraphs = normalized.split(/\n{2,}/);
  const bodyHtml = paragraphs
    .map((para, idx) => {
      const margin = idx === paragraphs.length - 1 ? "0" : "0 0 12px 0";
      const lines = para.split("\n").map(renderInlineHtml).join("<br>");
      return `<p style="margin:${margin};">${lines}</p>`;
    })
    .join("");
  return `<div style="font-family:Arial,Helvetica,sans-serif;font-size:14px;line-height:1.5;color:#1f2937;">${bodyHtml}</div>`;
}
