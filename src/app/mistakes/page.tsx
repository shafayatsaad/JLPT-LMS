import Link from "next/link";
import { ArrowUpRight, Bookmark } from "lucide-react";
import { BookmarkButton } from "@/components/bookmark-button";
import { LocalizedText } from "@/components/i18n/localized-text";
import { MistakeReviewToggle } from "@/components/mistake-review-toggle";
import { PaperPanel, ProductPage, ProductSection } from "@/components/product-page";
import { requireSignedInUser } from "@/lib/auth";
import type { JlptLevel } from "@/lib/jlpt-format";
import { MistakeQuiz, type MistakeQuizItem } from "@/components/mistake-quiz";
import { contentText, localizedExplanation, optionText, rationaleForOption, type ExplanationLanguage } from "@/lib/question-review";
import { getBrowserStorageUrl } from "@/lib/supabase/storage-url";

export const metadata = { title: "Mistake notebook · JLPT practice" };
export const dynamic = "force-dynamic";

type SearchParams = Record<string, string | string[] | undefined>;
type MistakeRow = {
  question_id: string;
  attempt_id: string;
  level: JlptLevel;
  test_section_code: string;
  item_type_code: string;
  prompt: unknown;
  options: unknown;
  selected_option_id: string;
  correct_option_id: string;
  explanation: unknown;
  distractor_rationales: unknown;
  review_images?: { url: string; media_type: string }[];
  wrong_at: string;
  times_wrong: number;
  tag_slugs: string[];
  reviewed_at: string | null;
};

function queryValue(value: string | string[] | undefined) {
  return Array.isArray(value) ? value[0] ?? "" : value ?? "";
}

function validDate(value: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(parsed.valueOf()) && parsed.toISOString().slice(0, 10) === value;
}

export default async function MistakesPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const query = await searchParams;
  const { supabase, user } = await requireSignedInUser("/mistakes");
  if (!supabase || !user) {
    return <ProductPage eyebrow="Mistake notebook" title="Review questions you have missed" description="Sign in to load your private question history."><ProductSection title="Your review list"><PaperPanel><p><LocalizedText messageKey="mistakes.signIn" /></p><Link className="btn btn--primary" href="/auth/login?next=%2Fmistakes"><LocalizedText messageKey="common.signIn" /></Link></PaperPanel></ProductSection></ProductPage>;
  }

  const rawLevel = queryValue(query.level);
  const level = ["N1", "N2", "N3", "N4", "N5"].includes(rawLevel) ? rawLevel as JlptLevel : null;
  const rawStatus = queryValue(query.status);
  const status = ["open", "reviewed"].includes(rawStatus) ? rawStatus : "all";
  const from = queryValue(query.from);
  const to = queryValue(query.to);
  const fromValue = validDate(from) ? from : null;
  const toValue = validDate(to) ? to : null;
  const selectedTag = queryValue(query.tag).trim().toLowerCase();
  const selectedType = queryValue(query.type).trim();
  const isQuiz = queryValue(query.mode) === "quiz";
  const requestedLanguage = queryValue(query.lang);
  const [{ data: profile }, entitlementsResult] = await Promise.all([
    supabase.from("profiles").select("preferred_timezone,ui_language,explanation_language").eq("user_id", user.id).maybeSingle(),
    isQuiz ? supabase.from("user_entitlements").select("plan_id").eq("user_id", user.id).eq("status", "active").lte("starts_at", new Date().toISOString()).gt("ends_at", new Date().toISOString()).limit(20) : Promise.resolve({ data: [], error: null }),
  ]);
  const planIds = (entitlementsResult.data ?? []).map((row) => row.plan_id);
  const premiumPlans = isQuiz && planIds.length ? await supabase.from("plans").select("features").in("id", planIds) : { data: [], error: null };
  const hasPremium = Boolean(premiumPlans.data?.some((plan) => plan.features && typeof plan.features === "object" && (plan.features as Record<string, unknown>).mistake_quiz === true));
  const language: ExplanationLanguage = ["en", "bn", "ja"].includes(requestedLanguage) ? requestedLanguage as ExplanationLanguage : ["en", "bn", "ja"].includes(profile?.explanation_language ?? "") ? profile!.explanation_language as ExplanationLanguage : "en";
  const timezone = profile?.preferred_timezone ?? "Asia/Dhaka";

  const notebookResult = isQuiz && !hasPremium ? { data: [], error: null } : await supabase.rpc("get_my_mistake_notebook", {
    p_level: level,
    p_tag_slug: selectedTag || null,
    p_item_type_code: selectedType || null,
    p_from: fromValue,
    p_to: toValue,
    p_timezone: timezone,
    p_reviewed: status === "all" ? null : status === "reviewed",
    p_limit: isQuiz ? 30 : 200,
  });
  const mistakes = (notebookResult.data ?? []) as MistakeRow[];
  if (isQuiz && hasPremium && mistakes.length) {
    const { data: imageRows } = await supabase.rpc("get_my_mistake_images", { p_question_ids: mistakes.map((item) => item.question_id) });
    const rowsByQuestion = new Map<string, { url: string; media_type: string }[]>();
    await Promise.all(((imageRows ?? []) as { question_id: string; storage_path: string; media_type: string }[]).map(async (image) => {
      const { data } = await supabase.storage.from("jlpt-question-assets").createSignedUrl(image.storage_path, 1800);
      const url = getBrowserStorageUrl(data?.signedUrl);
      if (url) rowsByQuestion.set(image.question_id, [...(rowsByQuestion.get(image.question_id) ?? []), { url, media_type: image.media_type }]);
    }));
    for (const mistake of mistakes) mistake.review_images = rowsByQuestion.get(mistake.question_id) ?? [];
  }
  const tagSlugs = Array.from(new Set(mistakes.flatMap((row) => row.tag_slugs ?? [])));
  const [tagResult, bookmarksResult] = isQuiz
    ? [{ data: [], error: null }, { data: [], error: null }]
    : await Promise.all([
      tagSlugs.length ? supabase.from("tags").select("slug,label").in("slug", tagSlugs) : Promise.resolve({ data: [], error: null }),
      mistakes.length ? supabase.from("user_bookmarks").select("question_id").eq("user_id", user.id).in("question_id", mistakes.map((row) => row.question_id)) : Promise.resolve({ data: [], error: null }),
    ]);
  const tagLabels = new Map((tagResult.data ?? []).map((tag) => [tag.slug, tag.label]));
  const bookmarked = new Set((bookmarksResult.data ?? []).map((row) => row.question_id));
  const filterDataError = Boolean(notebookResult.error);
  const displayedCount = mistakes.length;
  const quizItems: MistakeQuizItem[] = mistakes.map((item) => {
    const options = optionText(item.options);
    return {
      questionId: item.question_id,
      prompt: item.prompt,
      options,
      correctOptionId: item.correct_option_id,
      explanation: localizedExplanation(item.explanation, language),
      rationales: Object.fromEntries(options.map((option) => [option.id, rationaleForOption(item.distractor_rationales, option.id, language, item.explanation)])),
      timesWrong: item.times_wrong,
      images: item.review_images ?? [],
    };
  });

  return (
    <ProductPage eyebrow="Mistake notebook" title="Return to questions that need work" description="Review incorrect answers from completed mocks, mark an item reviewed, and practise the same skill." className="product-page--dashboard">
      <ProductSection title={isQuiz ? "Mistake quiz" : "Your question history"} titleKey={isQuiz ? "mistakes.quizTitle" : "mistakes.historyTitle"} className="product-section--tint">
        {isQuiz ? !hasPremium ? <PaperPanel><h2><LocalizedText messageKey="mistakes.quizPremiumTitle" /></h2><p><LocalizedText messageKey="mistakes.quizPremiumBody" /></p><Link className="btn btn--primary" href="/pricing"><LocalizedText messageKey="mistakes.quizSeePlans" /> <ArrowUpRight size={15} aria-hidden="true" /></Link><span className="link-separator">·</span><Link className="text-link" href="/mistakes"><LocalizedText messageKey="mistakes.backToNotebook" /></Link></PaperPanel>
          : filterDataError ? <PaperPanel><p className="inline-notice"><LocalizedText messageKey="mistakes.unavailable" /></p></PaperPanel>
            : quizItems.length ? <PaperPanel><MistakeQuiz items={quizItems} language={language} /></PaperPanel>
              : <PaperPanel><p><LocalizedText messageKey="mistakes.empty" /></p><Link className="text-link" href="/mistakes"><LocalizedText messageKey="mistakes.backToNotebook" /> <ArrowUpRight size={15} aria-hidden="true" /></Link></PaperPanel>
          : <PaperPanel className="data-panel">
            <div className="mistakes-mode-switch"><Link className="btn btn--primary" href={`/mistakes?mode=quiz${level ? `&level=${level}` : ""}`}><LocalizedText messageKey="mistakes.startQuiz" /> <ArrowUpRight size={15} aria-hidden="true" /></Link><span><LocalizedText messageKey="mistakes.quizPremiumNote" /></span></div>
            <form className="mistake-filters" method="get">
              <label><LocalizedText messageKey="mistakes.level" />
                <select name="level" defaultValue={level ?? ""}><option value=""><LocalizedText messageKey="mistakes.anyLevel" /></option>{(["N1", "N2", "N3", "N4", "N5"] as JlptLevel[]).map((item) => <option key={item} value={item}>{item}</option>)}</select>
              </label>
              <label><LocalizedText messageKey="mistakes.tag" />
                <select name="tag" defaultValue={selectedTag}><option value=""><LocalizedText messageKey="mistakes.anyTag" /></option>{tagSlugs.map((slug) => <option key={slug} value={slug}>{tagLabels.get(slug) ?? slug}</option>)}{selectedTag && !tagSlugs.includes(selectedTag) ? <option value={selectedTag}>{tagLabels.get(selectedTag) ?? selectedTag}</option> : null}</select>
              </label>
              <label><LocalizedText messageKey="mistakes.questionType" /><input name="type" defaultValue={selectedType} placeholder="kanji-reading" /></label>
              <label><LocalizedText messageKey="mistakes.from" /><input name="from" type="date" defaultValue={validDate(from) ? from : ""} /></label>
              <label><LocalizedText messageKey="mistakes.to" /><input name="to" type="date" defaultValue={validDate(to) ? to : ""} /></label>
              <label><LocalizedText messageKey="mistakes.reviewState" />
                <select name="status" defaultValue={status}><option value="all"><LocalizedText messageKey="mistakes.all" /></option><option value="open"><LocalizedText messageKey="mistakes.unreviewed" /></option><option value="reviewed"><LocalizedText messageKey="mistakes.reviewed" /></option></select>
              </label>
              <div className="mistake-filters__actions"><button className="btn btn--primary" type="submit"><LocalizedText messageKey="mistakes.apply" /></button><Link className="text-link" href="/mistakes"><LocalizedText messageKey="mistakes.clear" /></Link></div>
            </form>
            {filterDataError ? <p className="inline-notice"><LocalizedText messageKey="mistakes.unavailable" /></p> : displayedCount ? <div className="mistake-list">
              <p className="data-footnote"><LocalizedText messageKey="mistakes.resultCount" values={{ count: displayedCount }} /></p>
              {mistakes.map((item) => {
                const options = optionText(item.options);
                const chosen = options.find((option) => option.id === item.selected_option_id);
                const correct = options.find((option) => option.id === item.correct_option_id);
                const explanation = localizedExplanation(item.explanation, language);
                const tags = item.tag_slugs ?? [];
                const isReviewed = Boolean(item.reviewed_at && new Date(item.reviewed_at) >= new Date(item.wrong_at));
                return <article className="mistake-card origami-answer-card" key={item.question_id}>
                  <header className="mistake-card__head"><div><p className="product-small-label">{item.level} · {item.test_section_code} · {item.item_type_code}</p><h2 lang="ja">{contentText(item.prompt) || item.question_id}</h2></div><span className={`review-status ${isReviewed ? "review-status--correct" : "review-status--wrong"}`}>{isReviewed ? <LocalizedText messageKey="mistakes.reviewed" /> : <LocalizedText messageKey="mistakes.unreviewed" />}</span></header>
                  <div className="mistake-card__meta"><span><LocalizedText messageKey="mistakes.lastMissed" /> {new Date(item.wrong_at).toLocaleDateString(profile?.ui_language === "bn" ? "bn-BD" : "en", { timeZone: timezone, dateStyle: "medium" })}</span><span><LocalizedText messageKey="mistakes.timesMissed" values={{ count: item.times_wrong }} /></span>{tags.map((slug) => <span className="origami-tag" key={slug}>{tagLabels.get(slug) ?? slug}</span>)}</div>
                  <div className="mistake-card__answers"><p><span><LocalizedText messageKey="mistakes.yourAnswer" /></span><strong>{chosen ? `${chosen.id} · ${chosen.text}` : item.selected_option_id}</strong></p><p><span><LocalizedText messageKey="mistakes.correctAnswer" /></span><strong>{correct ? `${correct.id} · ${correct.text}` : item.correct_option_id}</strong></p></div>
                  {explanation ? <div className="answer-review-card__explanation"><p><strong><LocalizedText messageKey="mistakes.explanation" /></strong> {explanation}</p></div> : null}
                  <footer className="mistake-card__actions"><MistakeReviewToggle questionId={item.question_id} initiallyReviewed={isReviewed} /><BookmarkButton questionId={item.question_id} initiallyBookmarked={bookmarked.has(item.question_id)} /><Link className="text-link" href={`/review/${item.attempt_id}#question-${item.question_id}`}><LocalizedText messageKey="mistakes.fullReview" /> <ArrowUpRight size={15} aria-hidden="true" /></Link>{tags[0] ? <Link className="text-link" href={`/practice?level=${item.level}&tag=${encodeURIComponent(tags[0])}`}><LocalizedText messageKey="mistakes.practiceSkill" /> <ArrowUpRight size={15} aria-hidden="true" /></Link> : null}</footer>
                </article>;
              })}
            </div> : <div className="empty-state"><p><LocalizedText messageKey="mistakes.empty" /></p><Link className="text-link" href="/exams"><LocalizedText messageKey="dashboard.openLibrary" /> <ArrowUpRight size={15} aria-hidden="true" /></Link><span className="link-separator">·</span><Link className="text-link" href="/bookmarks"><Bookmark size={15} aria-hidden="true" /><LocalizedText messageKey="dashboard.openBookmarks" /></Link></div>}
          </PaperPanel>}
      </ProductSection>
    </ProductPage>
  );
}
