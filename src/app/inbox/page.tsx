import { Suspense } from "react";
import { InboxPage } from "@/components/Inbox";
import { ToastProvider } from "@/components/ui";
import { mailAccount } from "@/lib/mail-account";
import { listInboxJobs } from "@/lib/queries";
import { slackLink, userPage } from "@/lib/user-page";

export const dynamic = "force-dynamic";

export default userPage(async (me) => {
  const [jobs, account] = await Promise.all([listInboxJobs(), mailAccount()]);
  return <ToastProvider><Suspense><InboxPage initial={jobs} slackThread={slackLink(me)} gmailAccount={account?.address} /></Suspense></ToastProvider>;
});
