import { SettingsPage } from "@/components/Settings";
import { ToastProvider } from "@/components/ui";
import { slackLink, userPage } from "@/lib/user-page";
export const dynamic = "force-dynamic";
export default userPage((me) => <ToastProvider><SettingsPage slackThread={slackLink(me)} owner={me.owner} username={me.username} /></ToastProvider>);
