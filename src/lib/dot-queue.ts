import { randomUUID } from "node:crypto";
import { setTimeout as sleep } from "node:timers/promises";
import { sql } from "./db";
import { encrypt, decrypt } from "./crypto-box";
import { tenant } from "./tenant";
import type { DotProvider, Reasoning } from "./settings";

const ENGINE: Record<DotProvider, string> = { "dot-claude": "claude", "dot-codex": "codex", "dot-antigravity": "antigravity" };

/**
 * Leaves one encrypted batch for the worker on the dot computer and waits for its answer.
 * Gives up after 4 s if no worker picks it up, so the caller can fall back quickly.
 * Returns the text and the dot provider that actually answered (the worker may switch engines).
 */
export async function completeOnDot(provider: DotProvider, model: string, system: string, task: string, reasoning: Reasoning, waitMs = 36_000): Promise<{ text: string; provider: DotProvider }> {
  if (!tenant().owner) throw new Error("this choice is only for the dashboard owner. Add your own key in Settings");
  if (!process.env.DOT_QUEUE_SECRET) throw new Error("dot computer isn’t configured");
  const id = randomUUID();
  const waitFor = Math.max(8_000, Math.min(36_000, waitMs));
  const deadline = Date.now() + waitFor;
  const payload = encrypt(JSON.stringify({ id, system, task, reasoning, engine: ENGINE[provider], model }), "dot-queue");
  try {
    await sql`insert into dot_answer_queue(id, payload, expires_at) values (${id}, ${payload}, now() + make_interval(secs => ${Math.ceil(waitFor / 1000) + 2}))`;
    const pickupDeadline = Date.now() + 4_000;
    while (Date.now() < deadline) {
      const [row] = await sql`select state, result from dot_answer_queue where id=${id}`;
      if (row?.state === "done") {
        const result = JSON.parse(decrypt(row.result, "dot-queue"));
        if (result.id !== id || typeof result.text !== "string") throw new Error("Invalid worker response");
        const used = (Object.keys(ENGINE) as DotProvider[]).find((p) => ENGINE[p] === result.engine) ?? provider;
        return { text: result.text, provider: used };
      }
      if (!row) throw new Error("dot computer request expired");
      if (row.state === "failed") throw new Error("dot computer couldn’t answer");
      if (row.state === "pending" && Date.now() >= pickupDeadline) throw new Error("dot computer is offline");
      await sleep(400);
    }
    throw new Error("dot computer did not answer in time");
  } finally {
    await sql`delete from dot_answer_queue where id=${id}`.catch(() => undefined);
  }
}
