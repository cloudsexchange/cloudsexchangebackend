import { PageHeader } from "@/components/common/format";
import { AuthGate } from "@/components/auth/auth-gate";
import { SettingsView } from "@/components/settings/settings-view";

export const metadata = { title: "Settings" };
export const dynamic = "force-dynamic";

export default function SettingsPage() {
  return (
    <div className="mx-auto max-w-[1000px] space-y-4">
      <PageHeader eyebrow="Account" title="Settings" />
      <AuthGate><SettingsView /></AuthGate>
    </div>
  );
}
