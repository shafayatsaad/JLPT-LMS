import Link from "next/link";
import { LocalizedText } from "@/components/i18n/localized-text";
import { BkashPaymentCheckout, type PaymentCheckoutOptions } from "@/components/bkash-payment-checkout";
import { PaperPanel, ProductPage, ProductSection } from "@/components/product-page";
import { requireSignedInUser } from "@/lib/auth";
import { isLocalDemoEnvironment } from "@/lib/local-demo";
import type { JlptLevel } from "@/lib/jlpt-format";

export const metadata = { title: "bKash Send Money · JLPT practice" };
export const dynamic = "force-dynamic";

const validLevels = new Set<JlptLevel>(["N1", "N2", "N3", "N4", "N5"]);

export default async function BkashUpgradePage({
  searchParams,
}: {
  searchParams: Promise<{ next?: string; level?: string }>;
}) {
  const query = await searchParams;
  const candidateNext = query.next ?? "/exams";
  const nextPath = candidateNext.startsWith("/") && !candidateNext.startsWith("//") && !candidateNext.includes("\\") ? candidateNext : "/exams";
  const requestedLevel = typeof query.level === "string" ? query.level.toUpperCase() : "";
  const demoMode = isLocalDemoEnvironment();
  const { supabase, user } = await requireSignedInUser(`/upgrade/bkash?next=${encodeURIComponent(nextPath)}${validLevels.has(requestedLevel as JlptLevel) ? `&level=${requestedLevel}` : ""}`);
  if (!supabase || !user) {
    return (
      <ProductPage eyebrow="Learner workspace · payment setup" title="bKash Send Money" description="Sign in before viewing payment options." eyebrowKey="paymentCheckout.eyebrow" titleKey="paymentCheckout.title" descriptionKey="paymentCheckout.description">
        <ProductSection title="Account access" titleKey="exams.accountAccess">
          <PaperPanel><Link className="btn btn--primary" href={`/auth/login?next=${encodeURIComponent(`/upgrade/bkash?next=${nextPath}`)}`}><LocalizedText messageKey="exams.signIn" /></Link></PaperPanel>
        </ProductSection>
      </ProductPage>
    );
  }

  const [{ data, error }, { data: profile }] = await Promise.all([
    supabase.rpc("get_payment_checkout_options"),
    supabase.from("profiles").select("preferred_timezone,target_level").eq("user_id", user.id).maybeSingle(),
  ]);
  const options = data && typeof data === "object" ? data as unknown as PaymentCheckoutOptions : null;
  const initialLevel: JlptLevel = validLevels.has(requestedLevel as JlptLevel)
    ? (requestedLevel as JlptLevel)
    : validLevels.has((profile?.target_level ?? "") as JlptLevel)
      ? (profile!.target_level as JlptLevel)
      : "N5";

  return (
    <ProductPage eyebrow="Learner workspace · payment setup" title="bKash Send Money" description="Submit payment details only after following the verified account instructions shown on this page." eyebrowKey="paymentCheckout.eyebrow" titleKey="paymentCheckout.title" descriptionKey="paymentCheckout.description" className="product-page--dashboard">
      <ProductSection title="Payment options" titleKey="paymentCheckout.section" className="product-section--tint">
        <PaperPanel className="data-panel">
          <BkashPaymentCheckout
            options={options}
            setupError={Boolean(error)}
            timeZone={profile?.preferred_timezone || "Asia/Dhaka"}
            demoMode={demoMode}
            nextPath={nextPath}
            initialLevel={initialLevel}
          />
        </PaperPanel>
      </ProductSection>
    </ProductPage>
  );
}
