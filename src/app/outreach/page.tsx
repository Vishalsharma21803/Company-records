import { OutreachPage } from "@/components/Outreach";
import { ToastProvider } from "@/components/ui";
import { getOutreachPageData, signature } from "@/lib/outreach";
import { slackLink, userPage } from "@/lib/user-page";

export const dynamic = "force-dynamic";

export default userPage(async (me) => {
  const { queue, profile } = await getOutreachPageData();
  return <ToastProvider><OutreachPage initial={queue} slackThread={slackLink(me)} resumeLink={profile.resume_link || ""} sender={signature(profile)} /></ToastProvider>;
});
