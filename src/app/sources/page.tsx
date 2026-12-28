import { SourcesPage } from "@/components/Sources";
import { ToastProvider } from "@/components/ui";
import { getInsights } from "@/lib/insights";
import { getScraper } from "@/lib/settings";
import { slackLink, userPage } from "@/lib/user-page";
import { coverageFor } from "@/lib/source-coverage";

export const dynamic = "force-dynamic";

export default userPage(async (me) => {
  const [data, scraper] = await Promise.all([getInsights(), getScraper()]);
  const coverage = coverageFor(scraper);
  return <ToastProvider><SourcesPage data={data} coverage={coverage} slackThread={slackLink(me)} /></ToastProvider>;
});
