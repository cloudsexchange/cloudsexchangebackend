import { PageHeader } from "@/components/common/format";
import { AuthGate } from "@/components/auth/auth-gate";
import { AdminView } from "@/components/admin/admin-view";

export const metadata = { title: "Admin" };
export const dynamic = "force-dynamic";

export default function AdminPage() {
  return (
    <div className="space-y-4">
      <PageHeader
        eyebrow="Operations"
        title="Admin"
        description="Platform counts, fee ledger, moderation queue, audit log, and integration readiness."
      />
      <AuthGate message="Admin tools require a signed-in administrator account."><AdminView /></AuthGate>
    </div>
  );
}
