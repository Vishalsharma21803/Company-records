import { Home } from "@/components/Home";
import { ToastProvider } from "@/components/ui";
import { sql } from "@/lib/db";
import { listJobs } from "@/lib/queries";
import { slackLink, userPage } from "@/lib/user-page";

export const dynamic = "force-dynamic";

export default userPage(async (me) => {
  const [jobs, [u]] = await Promise.all([listJobs(), sql`select count(*)::int as n from emails e where e.job_id is null and e.category = 'action' and e.done_at is null`]);
  return <ToastProvider><Home initial={jobs} unmatched={u.n} slackThread={slackLink(me)} /></ToastProvider>;
});
