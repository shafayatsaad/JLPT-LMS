import { redirect } from "next/navigation";
import { isPhoneVerificationRequired, safeNextPath } from "@/lib/auth-security";
import { resolveStepUpAccess } from "@/lib/auth-step-up";
import { canSkipMfaForSharedRemoteDemoAdmin } from "@/lib/local-demo";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export async function hasStaffMfaAssurance(supabase: NonNullable<Awaited<ReturnType<typeof createSupabaseServerClient>>>) {
  if (process.env.LOCAL_DEMO_PUBLIC_TUNNEL_ENABLED === "true") {
    const { data: { user } } = await supabase.auth.getUser();
    if (canSkipMfaForSharedRemoteDemoAdmin(user?.email)) return true;
  }
  const { data, error } = await supabase.auth.mfa.getAuthenticatorAssuranceLevel();
  return !error && data?.currentLevel === "aal2";
}

export async function requireStaffMfa(supabase: NonNullable<Awaited<ReturnType<typeof createSupabaseServerClient>>>, nextPath: string) {
  if (!(await hasStaffMfaAssurance(supabase))) {
    redirect(`/admin/mfa?next=${encodeURIComponent(nextPath)}`);
  }
}

export async function requireSignedInUser(
  nextPath = "/dashboard",
  options: { context?: "learner" | "staff"; allowUnverifiedPhone?: boolean } = {},
) {
  const safeNext = safeNextPath(nextPath, "/dashboard");
  const supabase = await createSupabaseServerClient();
  if (!supabase) return { supabase: null, user: null };

  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect(`/auth/login?next=${encodeURIComponent(safeNext)}`);

  const stepUp = canSkipMfaForSharedRemoteDemoAdmin(user.email)
    ? "ready"
    : await resolveStepUpAccess(supabase);
  if (stepUp === "required") {
    const destination = options.context === "staff" ? "/admin/mfa" : "/auth/continue";
    redirect(`${destination}?next=${encodeURIComponent(safeNext)}`);
  }
  if (stepUp === "unavailable") redirect(`/auth/step-up-unavailable?next=${encodeURIComponent(safeNext)}`);

  if (!options.allowUnverifiedPhone && isPhoneVerificationRequired() && (!user.phone || !user.phone_confirmed_at)) {
    redirect(`/auth/phone?next=${encodeURIComponent(safeNext)}`);
  }

  return { supabase, user };
}

export async function requireStaff(roles: string[], nextPath: string) {
  const { supabase, user } = await requireSignedInUser(nextPath, { context: "staff" });
  if (!supabase || !user) return { supabase: null, user: null, role: null };

  const { data } = await supabase
    .from("user_roles")
    .select("role")
    .eq("user_id", user.id);
  const assignedRoles = new Set((data ?? []).map((row) => row.role));
  // Use the caller's order as its explicit privilege preference. Database row
  // order is unspecified, so an administrator with several roles must not
  // randomly receive the narrower content-editor view.
  const role = roles.find((candidate) => assignedRoles.has(candidate)) ?? null;

  if (!role) redirect("/dashboard?notice=staff-access-required");
  await requireStaffMfa(supabase, nextPath);
  return { supabase, user, role };
}
