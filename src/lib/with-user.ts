// Ties a request to its user before any other code runs. Every route and page goes through one of these.
import { NextResponse } from "next/server";
import { SESSION_COOKIE, verifySession } from "./auth";
import { ownerTenant, tenantForSession, tenantForToken } from "./platform";
import { checkExtensionToken } from "./settings";
import { runAs, type Tenant } from "./tenant";

function cookieOf(req: Request): string | undefined {
  const raw = req.headers.get("cookie")?.split(/;\s*/).find((c) => c.startsWith(SESSION_COOKIE + "="))?.slice(SESSION_COOKIE.length + 1);
  try { return raw && decodeURIComponent(raw); } catch { return undefined; } // the browser sends it encoded
}
export const sessionTenant = async (cookie: string | undefined): Promise<Tenant | null> => tenantForSession(await verifySession(cookie));

type Handler<A extends unknown[]> = (req: Request, ...rest: A) => Promise<Response> | Response;
export function withUser<A extends unknown[]>(handler: Handler<A>) {
  return async (req: Request, ...rest: A): Promise<Response> => {
    const t = await sessionTenant(cookieOf(req));
    return t ? runAs(t, () => handler(req, ...rest)) : NextResponse.json({ error: "Not signed in" }, { status: 401 });
  };
}
/** Chrome extension calls: a Bearer token from Settings, or the dashboard's own session. */
export function withExtension<A extends unknown[]>(handler: Handler<A>) {
  return async (req: Request, ...rest: A): Promise<Response> => {
    const header = req.headers.get("authorization");
    let t = await tenantForToken("extension", header);
    if (!t && header && (await runAs(ownerTenant(), () => checkExtensionToken(header)))) t = ownerTenant(); // the owner's tokens live in their own settings
    t ??= await sessionTenant(cookieOf(req));
    return t ? runAs(t, () => handler(req, ...rest)) : NextResponse.json({ error: "Not authorized. Paste a fresh extension token from Settings." }, { status: 401 });
  };
}
/** Plugin calls (MCP): only a plugin token, never a browser session. */
export function withPlugin(handler: Handler<[]>) {
  return async (req: Request): Promise<Response> => {
    const t = await tenantForToken("plugin", req.headers.get("authorization"));
    return t ? runAs(t, () => handler(req)) : NextResponse.json({ error: "Plugin token missing or no longer valid. Create one in Settings → Connect your AI." }, { status: 401 });
  };
}
