import { Suspense } from "react";
import { AuthForm } from "@/components/auth/auth-form";

export const metadata = { title: "Create account" };

export default function SignupPage() {
  return (
    <Suspense fallback={<div className="mx-auto h-72 max-w-[420px] animate-pulse rounded-lg border border-line bg-panel" />}>
      <AuthForm mode="signup" />
    </Suspense>
  );
}
