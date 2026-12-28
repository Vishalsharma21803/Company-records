import { Board } from "@/components/Board";
import { ToastProvider } from "@/components/ui";
import { listJobs } from "@/lib/queries";
import { slackLink, userPage } from "@/lib/user-page";
import { sql } from "@/lib/db";

export const dynamic = "force-dynamic";

export default userPage(async (me) => {
  const [jobs, [u]] = await Promise.all([
    listJobs(),
    sql`select count(*)::int as n from emails e where e.job_id is null and e.category = 'action' and e.done_at is null`,
  ]);
  return <ToastProvider><Board initial={jobs} unmatched={u.n} slackThread={slackLink(me)} /></ToastProvider>;
});
