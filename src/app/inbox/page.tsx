import { Suspense } from "react";
import { InboxPage } from "@/components/Inbox";
import { ToastProvider } from "@/components/ui";
import { mailAccount } from "@/lib/mail-account";
import { listJobs } from "@/lib/queries";
import { slackLink, userPage } from "@/lib/user-page";

export const dynamic = "force-dynamic";

export default userPage(async (me) => {
  const [jobs, account] = await Promise.all([listJobs(), mailAccount()]);
  return <ToastProvider><Suspense><InboxPage initial={jobs} slackThread={slackLink(me)} gmailAccount={account?.address} /></Suspense></ToastProvider>;
});
