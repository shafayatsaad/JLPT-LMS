import { redirect } from "next/navigation";
import { AuthPhoneVerification } from "@/components/auth-phone-verification";
import { PaperPanel, ProductPage, ProductSection } from "@/components/product-page";
import { safeNextPath } from "@/lib/auth-security";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";
export const metadata = { title: "Verify phone · JLPT practice" };

export default async function VerifyPhonePage({ searchParams }: { searchParams: Promise<{ next?: string }> }) {
  const { next = "/dashboard" } = await searchParams;
  const safeNext = safeNextPath(next, "/dashboard");
  const supabase = await createSupabaseServerClient();
  const { data: { user } } = supabase ? await supabase.auth.getUser() : { data: { user: null } };
  if (!user) redirect(`/auth/login?next=${encodeURIComponent(`/auth/phone?next=${encodeURIComponent(safeNext)}`)}`);
  if (user.phone && user.phone_confirmed_at) redirect(safeNext);

  return <ProductPage eyebrow="Account verification" title="Verify your phone number" description="Verify one unique mobile number to unlock your account and ensure one learner per mobile number." className="product-page--auth"><ProductSection title="One-time mobile verification"><PaperPanel className="auth-panel"><AuthPhoneVerification /></PaperPanel></ProductSection></ProductPage>;
}
