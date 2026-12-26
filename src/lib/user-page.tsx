import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import type { ReactNode } from "react";
import { MeProvider } from "@/components/Me";
import { SESSION_COOKIE } from "./auth";
import { runAs, type Tenant } from "./tenant";
import { sessionTenant } from "./with-user";

/** The "Ask dot" Slack link belongs to the owner. */
export const slackLink = (t: Tenant) => (t.owner ? process.env.SLACK_THREAD_URL : undefined);

/** A page for the signed-in user. All data is read inside `render`, as that user. */
export function userPage(render: (t: Tenant) => Promise<ReactNode> | ReactNode) {
  return async function Page() {
    const t = await sessionTenant((await cookies()).get(SESSION_COOKIE)?.value);
    if (!t) redirect("/login");
    return <MeProvider me={{ owner: t.owner, username: t.username }}>{await runAs(t, () => render(t))}</MeProvider>;
  };
}
