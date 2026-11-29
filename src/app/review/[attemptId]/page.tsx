import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowUpRight } from "lucide-react";
import { PaperPanel, ProductPage, ProductSection } from "@/components/product-page";
import { LocalizedText } from "@/components/i18n/localized-text";
import { requireSignedInUser } from "@/lib/auth";
import { AttemptReviewList, type AttemptReviewItem } from "@/components/attempt-review-list";
import type { ExplanationLanguage } from "@/lib/question-review";
import { getBrowserStorageUrl } from "@/lib/supabase/storage-url";

export const dynamic = "force-dynamic";

export default async function AttemptReviewPage({ params, searchParams }: { params: Promise<{ attemptId: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const [{ attemptId }, query] = await Promise.all([params, searchParams]);
  const requestedLanguage = Array.isArray(query.lang) ? query.lang[0] : query.lang;
  const { supabase, user } = await requireSignedInUser(`/review/${attemptId}`);
  if (!supabase || !user) {
    return <ProductPage eyebrow="Answer review" eyebrowKey="review.eyebrow" title="Review a completed attempt" titleKey="review.title" description="Connect Supabase and sign in to request the answer review for a saved attempt." descriptionKey="review.description"><ProductSection title="Supabase setup required" titleKey="results.setupTitle"><PaperPanel><p><LocalizedText messageKey="review.setupMessage" /></p><Link className="btn btn--primary" href="/auth/login"><LocalizedText messageKey="results.signIn" /></Link></PaperPanel></ProductSection></ProductPage>;
  }

  const [{ data: attempt, error: attemptError }, { data: profile }] = await Promise.all([
    supabase.from("exam_attempts").select("id,level,status").eq("id", attemptId).eq("user_id", user.id).maybeSingle(),
    supabase.from("profiles").select("explanation_language").eq("user_id", user.id).maybeSingle(),
  ]);
  if (!attempt && !attemptError) notFound();
  const closed = attempt && ["submitted", "expired"].includes(attempt.status);
  const review = closed ? await supabase.rpc("get_attempt_review", { p_attempt_id: attemptId }) : { data: null, error: null };
  const rowsWithStoredAssets = (review.data ?? []) as (Omit<AttemptReviewItem, "assets"> & { assets?: { storage_path: string; media_type: string; purpose: string }[] })[];
  const rows: AttemptReviewItem[] = await Promise.all(rowsWithStoredAssets.map(async (row) => {
    const assets = await Promise.all((row.assets ?? []).filter((asset) => asset.media_type.startsWith("image/")).map(async (asset) => {
      const { data } = await supabase.storage.from("jlpt-question-assets").createSignedUrl(asset.storage_path, 1800);
      const url = getBrowserStorageUrl(data?.signedUrl);
      return url ? { url, media_type: asset.media_type, purpose: asset.purpose } : null;
    }));
    return { ...row, assets: assets.filter((asset): asset is NonNullable<typeof asset> => asset !== null) };
  }));
  const bookmarkResult = rows.length
    ? await supabase.from("user_bookmarks").select("question_id").eq("user_id", user.id).in("question_id", rows.map((row) => row.question_id))
    : { data: [], error: null };
  const bookmarkedIds = new Set((bookmarkResult.data ?? []).map((item) => item.question_id));
  const savedLanguage = ["en", "bn", "ja"].includes(profile?.explanation_language ?? "") ? profile!.explanation_language as ExplanationLanguage : "en";
  const language: ExplanationLanguage = ["en", "bn", "ja"].includes(requestedLanguage ?? "") ? requestedLanguage as ExplanationLanguage : savedLanguage;

  return (
    <ProductPage eyebrow="Answer review" eyebrowKey="review.eyebrow" title="Review your answers" titleKey="review.title" description="Correct answers and explanations are released only after a saved attempt is submitted or expired." descriptionKey="review.description" className="product-page--dashboard">
      <ProductSection title="Completed attempt review" titleKey="review.completedTitle" className="product-section--tint">
        {attemptError || review.error ? <PaperPanel><p className="inline-notice"><LocalizedText messageKey="review.loadError" /></p></PaperPanel> : !closed ? <PaperPanel><p><LocalizedText messageKey="review.activeAttempt" /></p></PaperPanel> : !rows.length ? <PaperPanel><p><LocalizedText messageKey="review.noItems" /></p></PaperPanel> : <AttemptReviewList rows={rows} bookmarkedIds={[...bookmarkedIds]} language={language} />}
      </ProductSection>
      <ProductSection title="Continue" titleKey="review.continue" className="product-section--compact"><PaperPanel><Link className="text-link" href={`/results/${attemptId}`}><LocalizedText messageKey="review.returnResult" /> <ArrowUpRight size={15} aria-hidden="true" /></Link><span className="link-separator">·</span><Link className="text-link" href="/dashboard"><LocalizedText messageKey="review.dashboard" /> <ArrowUpRight size={15} aria-hidden="true" /></Link></PaperPanel></ProductSection>
    </ProductPage>
  );
}
