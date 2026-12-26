// Who a request belongs to. Every database query, saved key and email account is looked up through this.
// There is no default: code that runs outside runAs() throws instead of reading somebody's data.
import { AsyncLocalStorage } from "node:async_hooks";

export type Tenant = { owner: boolean; userId: string | null; username: string; schema: string };
const g = globalThis as unknown as { __tenant?: AsyncLocalStorage<Tenant> };
const store = (g.__tenant ??= new AsyncLocalStorage<Tenant>());

export class NoTenantError extends Error { constructor() { super("No signed-in user for this request"); } }
export function runAs<T>(t: Tenant, fn: () => T): T { return store.run(t, fn); }
export function tenant(): Tenant {
  const t = store.getStore();
  if (!t) throw new NoTenantError();
  return t;
}
