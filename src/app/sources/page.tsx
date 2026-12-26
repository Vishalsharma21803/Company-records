import { SourcesPage } from "@/components/Sources";
import { ToastProvider } from "@/components/ui";
import { getInsights } from "@/lib/insights";
import { getScraper } from "@/lib/settings";
import { slackLink, userPage } from "@/lib/user-page";
import { coverageFor } from "@/lib/source-coverage";

export const dynamic = "force-dynamic";

export default userPage(async (me) => {
  const data = await getInsights();
  const coverage = coverageFor(await getScraper());   // sequential: parallel queries through the pooler can stall
  return <ToastProvider><SourcesPage data={data} coverage={coverage} slackThread={slackLink(me)} /></ToastProvider>;
});
