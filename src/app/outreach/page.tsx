import { OutreachPage } from "@/components/Outreach";
import { ToastProvider } from "@/components/ui";
import { getQueue, signature } from "@/lib/outreach";
import { getProfile } from "@/lib/settings";
import { slackLink, userPage } from "@/lib/user-page";

export const dynamic = "force-dynamic";

export default userPage(async (me) => {
  const queue = await getQueue();
  const profile = await getProfile();   // sequential: parallel queries through the pooler can stall
  return <ToastProvider><OutreachPage initial={queue} slackThread={slackLink(me)} resumeLink={profile.resume_link || ""} sender={signature(profile)} /></ToastProvider>;
});
