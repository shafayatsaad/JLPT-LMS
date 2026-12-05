import Link from "next/link";
import { ArrowUpRight, Crown, Layers } from "lucide-react";
import { LocalizedText } from "@/components/i18n/localized-text";
import { MistakeQuiz } from "@/components/mistake-quiz";
import { PaperPanel, ProductPage, ProductSection } from "@/components/product-page";
import { requireSignedInUser } from "@/lib/auth";
import type { JlptLevel } from "@/lib/jlpt-format";
import { getEntitledMistakeQuizLevels, loadMistakeQuizItems } from "@/lib/mistake-quiz-data";
import type { ExplanationLanguage } from "@/lib/question-review";

export const metadata = { title: "Exam mistake quiz · JLPT practice" };
export const dynamic = "force-dynamic";

function queryValue(value: string | string[] | undefined) {
  return Array.isArray(value) ? value[0] ?? "" : value ?? "";
}

export default async function PracticePage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const query = await searchParams;
  const queryLevel = queryValue(query.level);
  const rawStatus = queryValue(query.status);
  const mistakeStatus = rawStatus === "open" ? "open" : "all";
  const requestedLanguage = queryValue(query.lang);

  const { supabase, user } = await requireSignedInUser("/practice");
  if (!supabase || !user) {
    return (
      <ProductPage
        eyebrow="Practice"
        eyebrowKey="practice.eyebrow"
        title="Exam mistake quiz"
        titleKey="practice.mistakePageTitle"
        description="Practice all missed questions from your completed mock exams arranged as interactive quiz cards."
        descriptionKey="practice.mistakeQuizDescription"
        className="product-page--dashboard"
      >
        <ProductSection title="Quiz cards from exam mistakes" titleKey="practice.mistakeQuizSection">
          <PaperPanel>
            <p><LocalizedText messageKey="practice.login" /></p>
            <Link className="btn btn--primary" href="/auth/login?next=%2Fpractice"><LocalizedText messageKey="common.signIn" /></Link>
          </PaperPanel>
        </ProductSection>
      </ProductPage>
    );
  }

  const [{ data: profile }, entitledLevels] = await Promise.all([
    supabase.from("profiles").select("preferred_timezone,explanation_language").eq("user_id", user.id).maybeSingle(),
    getEntitledMistakeQuizLevels(supabase, user.id),
  ]);

  const timezone = profile?.preferred_timezone ?? "Asia/Dhaka";
  const explanationLanguage: ExplanationLanguage = ["en", "bn", "ja"].includes(requestedLanguage)
    ? requestedLanguage as ExplanationLanguage
    : ["en", "bn", "ja"].includes(profile?.explanation_language ?? "")
      ? profile!.explanation_language as ExplanationLanguage
      : "en";
  const explicitLevel = ["N1", "N2", "N3", "N4", "N5"].includes(queryLevel) ? queryLevel as JlptLevel : null;
  const hasPremium = explicitLevel ? entitledLevels.has(explicitLevel) : entitledLevels.size > 0;

  const mistakeQuizResult = hasPremium
    ? await loadMistakeQuizItems(supabase, {
        userId: user.id,
        level: explicitLevel,
        allowedLevels: entitledLevels,
        timezone,
        reviewed: mistakeStatus === "open" ? false : null,
        language: explanationLanguage,
        limit: 200,
        includeUnanswered: mistakeStatus === "all",
      })
    : { items: [], error: false };

  return (
    <ProductPage
      eyebrow="Practice"
      eyebrowKey="practice.eyebrow"
      title="Exam mistake quiz"
      titleKey="practice.mistakePageTitle"
      description="All missed questions from your completed mock exams, arranged as repeatable quiz cards with explanations."
      descriptionKey="practice.mistakeQuizDescription"
      className="product-page--dashboard"
    >
      <ProductSection title="Quiz cards from exam mistakes" titleKey="practice.mistakeQuizSection" className="product-section--tint">
        <PaperPanel className="data-panel">
          {!hasPremium ? (
            <div className="practice-premium-gate">
              <span className="practice-premium-badge">
                <Crown size={13} aria-hidden="true" />
                <LocalizedText messageKey="practice.premiumBadge" />
              </span>
              <h2><LocalizedText messageKey="practice.mistakePremiumTitle" /></h2>
              <p><LocalizedText messageKey="practice.mistakePremiumBody" /></p>
              <div className="product-cta-row">
                <Link className="btn btn--primary" href={`/pricing?${explicitLevel ? `level=${explicitLevel}&` : ""}next=${encodeURIComponent(explicitLevel ? `/practice?level=${explicitLevel}` : "/practice")}`}>
                  <LocalizedText messageKey="mistakes.quizSeePlans" /> <ArrowUpRight size={15} aria-hidden="true" />
                </Link>
                <Link className="btn btn--secondary" href="/mistakes">
                  <LocalizedText messageKey="practice.openNotebook" /> <ArrowUpRight size={15} aria-hidden="true" />
                </Link>
              </div>
            </div>
          ) : (
            <div className="practice-mistakes-workspace">
              <div className="practice-mistakes-workspace__head">
                <span className="practice-premium-badge">
                  <Crown size={13} aria-hidden="true" />
                  <LocalizedText messageKey="practice.premiumBadge" />
                </span>
                <p><LocalizedText messageKey="practice.mistakeModeSummary" /></p>
              </div>

              <form className="practice-mistake-filters" method="get">
                <label>
                  <LocalizedText messageKey="mistakes.level" />
                  <select name="level" defaultValue={explicitLevel ?? ""}>
                    <option value=""><LocalizedText messageKey="mistakes.anyLevel" /></option>
                    {(["N1", "N2", "N3", "N4", "N5"] as JlptLevel[]).map((item) => (
                      <option key={item} value={item}>{item}</option>
                    ))}
                  </select>
                </label>
                <label>
                  <LocalizedText messageKey="practice.mistakeFilterStatus" />
                  <select name="status" defaultValue={mistakeStatus}>
                    <option value="all"><LocalizedText messageKey="practice.mistakeStatusAll" /></option>
                    <option value="open"><LocalizedText messageKey="practice.mistakeStatusOpen" /></option>
                  </select>
                </label>
                <label>
                  <LocalizedText messageKey="practice.mistakeLanguage" />
                  <select name="lang" defaultValue={explanationLanguage}>
                    <option value="en">English</option>
                    <option value="bn">বাংলা</option>
                    <option value="ja">日本語</option>
                  </select>
                </label>
                <div className="mistake-filters__actions">
                  <button className="btn btn--secondary" type="submit">
                    <Layers size={15} aria-hidden="true" /> <LocalizedText messageKey="practice.mistakeApply" />
                  </button>
                </div>
              </form>

              {mistakeQuizResult.error ? (
                <p className="inline-notice"><LocalizedText messageKey="mistakes.unavailable" /></p>
              ) : mistakeQuizResult.items.length ? (
                <MistakeQuiz
                  key={`${explicitLevel ?? "all"}-${mistakeStatus}-${explanationLanguage}-${mistakeQuizResult.items.length}`}
                  items={mistakeQuizResult.items}
                  language={explanationLanguage}
                  notebookHref="/mistakes"
                />
              ) : (
                <div className="empty-state">
                  <p><LocalizedText messageKey="practice.mistakeEmpty" /></p>
                  <div className="product-cta-row">
                    <Link className="btn btn--primary" href="/exams">
                      <LocalizedText messageKey="practice.openExams" /> <ArrowUpRight size={15} aria-hidden="true" />
                    </Link>
                    <Link className="text-link" href="/mistakes">
                      <LocalizedText messageKey="practice.openNotebook" /> <ArrowUpRight size={15} aria-hidden="true" />
                    </Link>
                  </div>
                </div>
              )}
            </div>
          )}
        </PaperPanel>
      </ProductSection>
    </ProductPage>
  );
}
