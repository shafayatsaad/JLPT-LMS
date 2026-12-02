import Link from "next/link";
import { ArrowUpRight, Crown, Layers } from "lucide-react";
import { LocalizedText } from "@/components/i18n/localized-text";
import { MistakeQuiz } from "@/components/mistake-quiz";
import { PaperPanel, ProductPage, ProductSection } from "@/components/product-page";
import { TargetedPracticeSetup, type PracticeHistoryItem, type PracticeTagOption } from "@/components/targeted-practice-setup";
import { requireSignedInUser } from "@/lib/auth";
import type { JlptLevel } from "@/lib/jlpt-format";
import { hasMistakeQuizPremium, loadMistakeQuizItems } from "@/lib/mistake-quiz-data";
import type { ExplanationLanguage } from "@/lib/question-review";

export const metadata = { title: "Targeted practice · JLPT practice" };
export const dynamic = "force-dynamic";

function queryValue(value: string | string[] | undefined) {
  return Array.isArray(value) ? value[0] ?? "" : value ?? "";
}

export default async function TargetedPracticePage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const query = await searchParams;
  const queryMode = queryValue(query.mode);
  const mode = queryMode === "mistakes" ? "mistakes" : "skills";
  const queryLevel = queryValue(query.level);
  const queryTag = queryValue(query.tag);
  const rawStatus = queryValue(query.status);
  const mistakeStatus = rawStatus === "open" ? "open" : "all";
  const requestedLanguage = queryValue(query.lang);

  const { supabase, user } = await requireSignedInUser("/practice");
  if (!supabase || !user) {
    return (
      <ProductPage eyebrow="Targeted practice" eyebrowKey="practice.eyebrow" title="Practice a skill" titleKey="practice.title" description="Choose a JLPT level and skill to start a short set from reviewed questions." descriptionKey="practice.description" className="product-page--dashboard">
        <ProductSection title="Practice access" titleKey="practice.setupTitle"><PaperPanel><p><LocalizedText messageKey="practice.login" /></p><Link className="btn btn--primary" href="/auth/login?next=%2Fpractice"><LocalizedText messageKey="common.signIn" /></Link></PaperPanel></ProductSection>
      </ProductPage>
    );
  }

  const [{ data: profile }, hasPremium] = await Promise.all([
    supabase.from("profiles").select("target_level,preferred_timezone,explanation_language").eq("user_id", user.id).maybeSingle(),
    hasMistakeQuizPremium(supabase, user.id),
  ]);

  const timezone = profile?.preferred_timezone ?? "Asia/Dhaka";
  const explanationLanguage: ExplanationLanguage = ["en", "bn", "ja"].includes(requestedLanguage)
    ? requestedLanguage as ExplanationLanguage
    : ["en", "bn", "ja"].includes(profile?.explanation_language ?? "")
      ? profile!.explanation_language as ExplanationLanguage
      : "en";
  const explicitLevel = ["N1", "N2", "N3", "N4", "N5"].includes(queryLevel) ? queryLevel as JlptLevel : null;
  const initialSkillLevel = explicitLevel ?? (["N1", "N2", "N3", "N4", "N5"].includes(profile?.target_level ?? "")
    ? profile!.target_level as JlptLevel
    : "N5");

  const [tagsResult, historyResult, mistakeQuizResult] = await Promise.all([
    mode === "skills" ? supabase.rpc("list_targeted_practice_tags") : Promise.resolve({ data: [], error: null }),
    mode === "skills" ? supabase.rpc("list_my_targeted_practice_sessions") : Promise.resolve({ data: [], error: null }),
    mode === "mistakes" && hasPremium
      ? loadMistakeQuizItems(supabase, {
          level: explicitLevel,
          timezone,
          reviewed: mistakeStatus === "open" ? false : null,
          language: explanationLanguage,
          limit: 200,
        })
      : Promise.resolve({ items: [], error: false }),
  ]);

  const availableTags = (tagsResult.data ?? []) as PracticeTagOption[];
  const history = (historyResult.data ?? []) as PracticeHistoryItem[];
  const skillDataError = tagsResult.error ?? historyResult.error;
  const skillsHref = explicitLevel ? `/practice?level=${explicitLevel}` : "/practice";
  const mistakesHref = explicitLevel ? `/practice?mode=mistakes&level=${explicitLevel}` : "/practice?mode=mistakes";

  return (
    <ProductPage
      eyebrow="Targeted practice"
      eyebrowKey="practice.eyebrow"
      title={mode === "mistakes" ? "Exam mistake quiz cards" : "Practice a skill"}
      titleKey={mode === "mistakes" ? "practice.mistakeQuizTitle" : "practice.title"}
      description={mode === "mistakes" ? "All missed questions from your completed mock exams, arranged as repeatable quiz cards with explanations." : "Choose a JLPT level and skill to start a short set from reviewed questions."}
      descriptionKey={mode === "mistakes" ? "practice.mistakeQuizDescription" : "practice.description"}
      className="product-page--dashboard"
    >
      <ProductSection
        title={mode === "mistakes" ? "Quiz cards from exam mistakes" : "Choose a level and skill"}
        titleKey={mode === "mistakes" ? "practice.mistakeQuizSection" : "practice.setupTitle"}
        className="product-section--tint"
      >
        <div className="practice-mode-options" role="navigation" aria-label="Practice options">
          <Link
            href={skillsHref}
            className={`practice-mode-card${mode === "skills" ? " is-active" : ""}`}
            aria-current={mode === "skills" ? "page" : undefined}
          >
            <div className="practice-mode-card__head">
              <span className="product-small-label"><LocalizedText messageKey="practice.skillModeBadge" /></span>
              <span className="practice-mode-card__state">
                <LocalizedText messageKey={mode === "skills" ? "practice.modeActive" : "practice.skillModeOpen"} />
              </span>
            </div>
            <h3><LocalizedText messageKey="practice.skillModeTitle" /></h3>
            <p><LocalizedText messageKey="practice.skillModeSummary" /></p>
          </Link>

          <Link
            href={mistakesHref}
            className={`practice-mode-card practice-mode-card--premium${mode === "mistakes" ? " is-active" : ""}`}
            aria-current={mode === "mistakes" ? "page" : undefined}
          >
            <div className="practice-mode-card__head">
              <span className="practice-premium-badge">
                <Crown size={13} aria-hidden="true" />
                <LocalizedText messageKey="practice.premiumBadge" />
              </span>
              <span className="practice-mode-card__state">
                <LocalizedText
                  messageKey={
                    mode === "mistakes"
                      ? "practice.modeActive"
                      : hasPremium
                        ? "practice.mistakeModeOpen"
                        : "practice.mistakeModeUnlock"
                  }
                />
                {mode !== "mistakes" ? <ArrowUpRight size={14} aria-hidden="true" /> : null}
              </span>
            </div>
            <h3><LocalizedText messageKey="practice.mistakeModeTitle" /></h3>
            <p><LocalizedText messageKey="practice.mistakeModeSummary" /></p>
          </Link>
        </div>

        <PaperPanel className="data-panel">
          {mode === "skills" ? (
            skillDataError ? (
              <p className="inline-notice"><LocalizedText messageKey="practice.migration" /></p>
            ) : (
              <TargetedPracticeSetup
                tags={availableTags}
                history={history}
                initialLevel={initialSkillLevel}
                initialTagSlug={queryTag}
                timeZone={timezone}
              />
            )
          ) : !hasPremium ? (
            <div className="practice-premium-gate">
              <span className="practice-premium-badge">
                <Crown size={13} aria-hidden="true" />
                <LocalizedText messageKey="practice.premiumBadge" />
              </span>
              <h2><LocalizedText messageKey="practice.mistakePremiumTitle" /></h2>
              <p><LocalizedText messageKey="practice.mistakePremiumBody" /></p>
              <div className="product-cta-row">
                <Link className="btn btn--primary" href="/pricing?next=%2Fpractice%3Fmode%3Dmistakes">
                  <LocalizedText messageKey="mistakes.quizSeePlans" /> <ArrowUpRight size={15} aria-hidden="true" />
                </Link>
                <Link className="btn btn--secondary" href="/mistakes">
                  <LocalizedText messageKey="practice.openNotebook" /> <ArrowUpRight size={15} aria-hidden="true" />
                </Link>
                <Link className="text-link" href="/practice">
                  <LocalizedText messageKey="practice.backToPractice" />
                </Link>
              </div>
            </div>
          ) : (
            <div className="practice-mistakes-workspace">
              <form className="practice-mistake-filters" method="get">
                <input type="hidden" name="mode" value="mistakes" />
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
                  key={`${explicitLevel ?? "all"}-${mistakeStatus}-${explanationLanguage}`}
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
