import { OutreachPage } from "@/components/Outreach";
import { ToastProvider } from "@/components/ui";
import { getQueue } from "@/lib/outreach";
import { getProfile } from "@/lib/settings";

export const dynamic = "force-dynamic";

export default async function Page() {
  const queue = await getQueue();
  const profile = await getProfile();   // sequential: parallel queries through the pooler can stall
  return <ToastProvider><OutreachPage initial={queue} slackThread={process.env.SLACK_THREAD_URL} resumeLink={profile.resume_link || ""} /></ToastProvider>;
}
