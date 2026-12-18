"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { ArrowRight, Clock3, Flag, Headphones, Maximize2, Play, Send, WifiOff } from "lucide-react";
import { createSupabaseBrowserClient } from "@/lib/supabase/client";
import { LanguageSwitch } from "@/components/i18n/language-switch";
import { useLocale } from "@/components/i18n/locale-provider";
import { ContinuousAudioPlayer, type ListeningCue, type ListeningStatus } from "@/components/exam/continuous-audio-player";
import type { MessageKey } from "@/lib/i18n";

type ExamOption = { id: string; content?: unknown; text?: unknown };
type ExamQuestion = {
  form_item_id: string;
  question_id: string;
  position: number;
  section_code: string;
  item_type_code: string;
  stimulus?: unknown;
  prompt: unknown;
  options: ExamOption[];
  selected_option_id: string | null;
  is_flagged: boolean;
};
type StoredPendingAnswer = { form_item_id: string; selected_option_id: string | null };
type AttemptSection = {
  section_code: string;
  section_order: number;
  status: "locked" | "active" | "completed" | "expired";
  deadline_at: string | null;
  duration_seconds: number;
};
export type ExamAttemptPayload = {
  attempt: {
    id: string;
    level: string;
    status: "in_progress" | "submitted" | "expired";
    started_at: string;
    deadline_at: string;
    form_code: string;
    version: string;
    preparation_required: boolean;
    preparation_started_at: string | null;
    preparation_deadline_at: string | null;
    break_started_at?: string | null;
    break_deadline_at?: string | null;
    break_from_section_order?: number | null;
    break_extended_at?: string | null;
    candidate_name: string | null;
    candidate_number: string | null;
    total_questions?: number;
    answered_questions?: number;
    flagged_questions?: number;
  };
  active_section: {
    section_code: string;
    section_order: number;
    deadline_at: string;
    duration_seconds: number;
  } | null;
  sections: AttemptSection[];
  questions: ExamQuestion[];
  assets: Array<{ question_id: string; purpose: string; media_type: string; storage_path: string; duration_seconds: number | null; play_count: number; recovery_used: boolean; playback_completed_at: string | null }>;
  section_audio: Record<string, {
    asset_id: string;
    storage_path: string;
    media_type: string;
    file_name: string | null;
    duration_seconds: number | null;
    cue_map: ListeningCue[];
    recovery_policy: "no_replay" | "one_recovery";
    playback_status: ListeningStatus;
    recovery_count: number;
    playback_position_ms: number;
    playback_completed_at: string | null;
    recovery_pause_started_at: string | null;
    recovery_pause_granted_seconds: number;
    recovery_pause_used_seconds: number;
  }>;
};

function ListeningAudioPlayer({ asset, src, attemptId, t }: {
  asset: ExamAttemptPayload["assets"][number];
  src: string;
  attemptId: string;
  t: (key: MessageKey, values?: Record<string, string | number>) => string;
}) {
  const audioRef = useRef<HTMLAudioElement>(null);
  const playbackStarted = useRef(false);
  const [status, setStatus] = useState<"ready" | "claiming" | "playing" | "played" | "recovery">(() =>
    asset.playback_completed_at ? "played" : asset.play_count > 0 ? "recovery" : "ready",
  );
  const [message, setMessage] = useState<MessageKey | null>(null);

  async function play(recovery: boolean) {
    const supabase = createSupabaseBrowserClient();
    if (!supabase || !audioRef.current) {
      setMessage("exam.errorConfig");
      return;
    }
    setMessage(null);
    setStatus("claiming");
    const { data, error: claimError } = await supabase.rpc("claim_exam_audio_playback", {
      p_attempt_id: attemptId,
      p_storage_path: asset.storage_path,
      p_recovery: recovery,
    });
    if (claimError || data !== true) {
      setStatus("played");
      setMessage("exam.audioRecoveryUnavailable");
      return;
    }
    playbackStarted.current = true;
    try {
      await audioRef.current.play();
      setStatus("playing");
    } catch {
      setStatus("recovery");
      setMessage("exam.audioFailure");
    }
  }

  async function complete() {
    setStatus("played");
    const supabase = createSupabaseBrowserClient();
    if (!supabase) return;
    const args = { p_attempt_id: attemptId, p_storage_path: asset.storage_path };
    const firstSave = await supabase.rpc("complete_exam_audio_playback", args);
    if (firstSave.error) await supabase.rpc("complete_exam_audio_playback", args);
  }

  function failed() {
    if (!playbackStarted.current) return;
    playbackStarted.current = false;
    setStatus("recovery");
    setMessage("exam.audioFailure");
  }

  const recovery = status === "recovery" && asset.play_count < 2 && !asset.recovery_used && !asset.playback_completed_at;
  const disabled = status === "claiming" || status === "playing" || status === "played" || (!recovery && status !== "ready");
  return <div className="exam-question-media exam-question-media--listening">
    <span><Headphones size={15} aria-hidden="true" /> {t("exam.listeningAudio")}</span>
    <button className="exam-audio-start" type="button" disabled={disabled} onClick={() => void play(recovery)}>
      <Play size={14} aria-hidden="true" /> {status === "ready" ? t("exam.playListening") : status === "claiming" ? t("exam.audioChecking") : recovery ? t("exam.retryListening") : status === "playing" ? t("exam.audioPlaying") : t("exam.audioPlayed")}
    </button>
    {message ? <p role="status">{t(message)}</p> : null}
    <audio ref={audioRef} className="exam-audio-engine" aria-hidden="true" preload="auto" src={src} onEnded={() => void complete()} onError={failed} />
  </div>;
}

function ExamAnswerSheet({ questions, t, onSelect, disabled }: {
  questions: ExamQuestion[];
  t: (key: MessageKey, values?: Record<string, string | number>) => string;
  onSelect: (question: ExamQuestion, optionId: string) => void;
  disabled: boolean;
}) {
  return <aside className="exam-answer-sheet" aria-label={t("exam.answerSheet")}>
    <p>{t("exam.answerSheet")}</p>
    <div className="exam-answer-sheet__rows notranslate" translate="no">{questions.map((question) => <div className="exam-answer-sheet__row" key={question.form_item_id}>
      <span className="exam-answer-sheet__number">{String(question.position).padStart(2, "0")}</span>
      <div className="exam-answer-sheet__bubbles" role="group" aria-label={t("exam.question", { number: question.position })}>
        {question.options.map((option) => <button className={question.selected_option_id === option.id ? "is-selected" : ""} type="button" key={option.id} disabled={disabled} aria-pressed={question.selected_option_id === option.id} aria-label={`${t("exam.question", { number: question.position })} · ${t("exam.selectAnswerOption", { option: option.id })}`} onClick={() => onSelect(question, option.id)}><span>{option.id}</span></button>)}
      </div>
      {question.is_flagged ? <Flag size={13} aria-label={t("exam.flagged")} /> : null}
    </div>)}</div>
  </aside>;
}

function content(value: unknown): React.ReactNode {
  if (typeof value === "string" || typeof value === "number") return String(value);
  if (Array.isArray(value)) return value.map((part, index) => <span key={index}>{content(part)}</span>);
  if (!value || typeof value !== "object") return null;
  const block = value as Record<string, unknown>;
  if (block.type === "text") return String(block.text ?? block.value ?? "");
  if (block.type === "ruby") return <ruby>{content(block.base ?? block.text)}<rt>{content(block.reading ?? block.rt)}</rt></ruby>;
  if (block.type === "line_break") return <br />;
  if (block.type === "image" && typeof block.url === "string" && /^https?:\/\//.test(block.url)) {
    return <img className="exam-content-image" src={block.url} alt={String(block.alt ?? "Question image")} />;
  }
  if ("content" in block) return content(block.content);
  if ("text" in block) return content(block.text);
  return null;
}

function formatTime(seconds: number) {
  const safe = Math.max(0, seconds);
  const hours = Math.floor(safe / 3600);
  const minutes = Math.floor((safe % 3600) / 60).toString().padStart(2, "0");
  const remainder = (safe % 60).toString().padStart(2, "0");
  return hours ? `${hours.toString().padStart(2, "0")}:${minutes}:${remainder}` : `${minutes}:${remainder}`;
}

function secondsUntil(deadline: string | null | undefined) {
  if (!deadline) return 0;
  const timestamp = Date.parse(deadline);
  return Number.isFinite(timestamp) ? Math.max(0, Math.ceil((timestamp - Date.now()) / 1000)) : 0;
}

function japaneseSectionLabel(value: string, level?: string) {
  const normalized = value.toLowerCase().replaceAll("-", "_");
  if (normalized === "vocabulary" && (level === "N4" || level === "N5")) return "言語知識（文字・語彙）";
  if (normalized === "grammar_reading" && (level === "N4" || level === "N5")) return "言語知識（文法）・読解";
  const labels: Record<string, string> = {
    language_knowledge_vocabulary: "言語知識（文字・語彙）",
    language_knowledge_grammar_reading: "言語知識（文法）・読解",
    language_knowledge_reading: "言語知識（文字・語彙・文法）・読解",
    grammar_reading: "文法・読解",
    listening: "聴解",
    vocabulary: "文字・語彙",
    grammar: "文法",
    reading: "読解",
  };
  return labels[normalized] ?? "日本語能力試験";
}

function japaneseItemLabel(value: string) {
  const normalized = value.toLowerCase().replaceAll("-", "_");
  const labels: Record<string, string> = {
    kanji_reading: "漢字読み",
    orthography: "表記",
    word_formation: "語形成",
    contextual_expressions: "文脈規定",
    paraphrases: "言い換え類義",
    usage: "用法",
    sentential_grammar_form: "文の文法",
    sentence_composition: "文の組み立て",
    text_grammar: "文章の文法",
    short_passages: "内容理解（短文）",
    mid_size_passages: "内容理解（中文）",
    long_passages: "内容理解（長文）",
    integrated_comprehension: "統合理解",
    thematic_comprehension: "主張理解",
    information_retrieval: "情報検索",
    task_based_comprehension: "課題理解",
    key_points: "ポイント理解",
    general_outline: "概要理解",
    verbal_expressions: "発話表現",
    quick_response: "即時応答",
    listening_integrated_comprehension: "統合理解",
  };
  return labels[normalized] ?? "問題";
}

function label(value: string, translate: (key: MessageKey, values?: Record<string, string | number>) => string, level?: string) {
  const normalized = value.toLowerCase().replaceAll("-", "_");
  if (normalized === "vocabulary" && (level === "N4" || level === "N5")) return translate("exam.section.language_knowledge_vocabulary");
  if (normalized === "grammar_reading" && (level === "N4" || level === "N5")) return translate("exam.section.language_knowledge_grammar_reading");
  const knownLabels: Record<string, MessageKey> = {
    active: "exam.status.active",
    completed: "exam.status.completed",
    expired: "exam.status.expired",
    locked: "exam.status.locked",
    language_knowledge_vocabulary: "exam.section.language_knowledge_vocabulary",
    language_knowledge_grammar_reading: "exam.section.language_knowledge_grammar_reading",
    language_knowledge_reading: "exam.section.language_knowledge_reading",
    grammar_reading: "exam.section.grammar_reading",
    listening: "exam.section.listening",
    vocabulary: "exam.section.vocabulary",
    grammar: "exam.section.grammar",
    reading: "exam.section.reading",
    kanji_reading: "exam.item.kanjiReading",
    orthography: "exam.item.orthography",
    word_formation: "exam.item.wordFormation",
    contextual_expressions: "exam.item.contextualExpressions",
    paraphrases: "exam.item.paraphrases",
    usage: "exam.item.usage",
    sentential_grammar_form: "exam.item.sententialGrammarForm",
    sentence_composition: "exam.item.sentenceComposition",
    text_grammar: "exam.item.textGrammar",
    short_passages: "exam.item.shortPassages",
    mid_size_passages: "exam.item.midSizePassages",
    long_passages: "exam.item.longPassages",
    integrated_comprehension: "exam.item.integratedComprehension",
    thematic_comprehension: "exam.item.thematicComprehension",
    information_retrieval: "exam.item.informationRetrieval",
    task_based_comprehension: "exam.item.taskBasedComprehension",
    key_points: "exam.item.keyPoints",
    general_outline: "exam.item.generalOutline",
    verbal_expressions: "exam.item.verbalExpressions",
    quick_response: "exam.item.quickResponse",
    listening_integrated_comprehension: "exam.item.listeningIntegratedComprehension",
  };
  const key = knownLabels[normalized];
  return key ? translate(key) : value.replaceAll("_", " ").replaceAll("-", " ");
}

export function ActiveExamSession({ initialPayload }: { initialPayload: ExamAttemptPayload }) {
  const { t } = useLocale();
  const router = useRouter();
  const [payload, setPayload] = useState(initialPayload);
  const [remaining, setRemaining] = useState(() => secondsUntil(initialPayload.active_section?.deadline_at ?? initialPayload.attempt.break_deadline_at ?? null));
  const [saveState, setSaveState] = useState<"saved" | "saving" | "notSaved">("saved");
  const [error, setError] = useState<MessageKey | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirmSubmit, setConfirmSubmit] = useState(false);
  const [confirmExit, setConfirmExit] = useState(false);
  const [confirmFinishSection, setConfirmFinishSection] = useState(false);
  const [fullscreen, setFullscreen] = useState(false);
  const [online, setOnline] = useState(true);
  const [mediaUrls, setMediaUrls] = useState<Record<string, string>>({});
  const [mediaError, setMediaError] = useState(false);
  const [hasUnsavedAnswers, setHasUnsavedAnswers] = useState(false);
  const [candidateName, setCandidateName] = useState(initialPayload.attempt.candidate_name ?? "");
  const [candidateNumber, setCandidateNumber] = useState(initialPayload.attempt.candidate_number ?? "");
  const [audioCueItemId, setAudioCueItemId] = useState<string | null>(null);
  const [listeningLocked, setListeningLocked] = useState(false);
  const [autoAdvancing, setAutoAdvancing] = useState(false);
  const saveQueue = useRef<Promise<void>>(Promise.resolve());
  const confirmDialogRef = useRef<HTMLDialogElement>(null);
  const pendingAnswers = useRef(new Map<string, { question: ExamQuestion; selectedOptionId: string | null }>());
  const pendingStorageKey = `jlpt-exam-pending-answers:${initialPayload.attempt.id}`;
  const timedOutKey = useRef("");
  const timedOutAudioKey = useRef("");
  const activeSection = payload.active_section;
  const activeSectionAudio = activeSection ? payload.section_audio?.[activeSection.section_code] ?? null : null;
  const listeningSection = Boolean(activeSection?.section_code.startsWith("listening"));
  const nextSection = payload.sections.find((section) => section.status === "locked") ?? null;
  const candidateCover = payload.attempt.preparation_required && !payload.attempt.preparation_started_at;
  const preparationActive = payload.attempt.preparation_required
    && Boolean(payload.attempt.preparation_started_at)
    && !activeSection
    && payload.sections.length > 0
    && payload.sections.every((section) => section.status === "locked");
  const awaitingNextSection = !activeSection && !candidateCover && !preparationActive && Boolean(nextSection) && payload.attempt.status === "in_progress";
  const breakActive = !activeSection && (Boolean(payload.attempt.break_deadline_at) || awaitingNextSection) && payload.attempt.status === "in_progress";
  const answeredCount = payload.questions.filter((question) => Boolean(question.selected_option_id)).length;
  const flaggedCount = payload.questions.filter((question) => question.is_flagged).length;
  const finished = !activeSection && !candidateCover && !preparationActive && !breakActive && !nextSection && payload.attempt.status === "in_progress";
  const confirmDialogKind = confirmExit ? "exit" : confirmFinishSection ? "finish-section" : confirmSubmit ? "submit" : null;

  function persistPendingAnswers() {
    try {
      if (!pendingAnswers.current.size) {
        window.sessionStorage.removeItem(pendingStorageKey);
        return;
      }
      const stored: StoredPendingAnswer[] = Array.from(pendingAnswers.current.values(), ({ question, selectedOptionId }) => ({
        form_item_id: question.form_item_id,
        selected_option_id: selectedOptionId,
      }));
      window.sessionStorage.setItem(pendingStorageKey, JSON.stringify(stored));
    } catch {
      // Storage may be unavailable in private browsing; server writes still run.
    }
  }

  function mergePendingAnswers(next: ExamAttemptPayload) {
    if (!pendingAnswers.current.size) return next;
    return {
      ...next,
      questions: next.questions.map((question) => {
        const pending = pendingAnswers.current.get(question.form_item_id);
        return pending ? { ...question, selected_option_id: pending.selectedOptionId } : question;
      }),
    };
  }

  useEffect(() => {
    const restoreTimer = window.setTimeout(() => {
      try {
        const raw = window.sessionStorage.getItem(pendingStorageKey);
        if (!raw) return;
        const stored = JSON.parse(raw) as StoredPendingAnswer[];
        if (!Array.isArray(stored)) throw new Error("Invalid pending answer data");
        const questions = new Map(initialPayload.questions.map((question) => [question.form_item_id, question]));
        const restored = new Map<string, { question: ExamQuestion; selectedOptionId: string | null }>();
        for (const answer of stored) {
          if (!answer || typeof answer.form_item_id !== "string") continue;
          const question = questions.get(answer.form_item_id);
          if (!question) continue;
          if (answer.selected_option_id !== null && !question.options.some((option) => option.id === answer.selected_option_id)) continue;
          restored.set(question.form_item_id, { question, selectedOptionId: answer.selected_option_id });
        }
        if (!restored.size) {
          window.sessionStorage.removeItem(pendingStorageKey);
          return;
        }
        pendingAnswers.current = restored;
        setPayload((current) => mergePendingAnswers(current));
        setHasUnsavedAnswers(true);
        setSaveState("notSaved");
      } catch {
        try { window.sessionStorage.removeItem(pendingStorageKey); } catch { /* Storage remains optional. */ }
      }
    }, 0);
    return () => window.clearTimeout(restoreTimer);
  }, [initialPayload, pendingStorageKey]);

  useEffect(() => {
    function setOnlineStatus() { setOnline(navigator.onLine); }
    setOnlineStatus();
    window.addEventListener("online", setOnlineStatus);
    window.addEventListener("offline", setOnlineStatus);
    return () => {
      window.removeEventListener("online", setOnlineStatus);
      window.removeEventListener("offline", setOnlineStatus);
    };
  }, []);

  useEffect(() => {
    const syncFullscreen = () => setFullscreen(Boolean(document.fullscreenElement));
    document.addEventListener("fullscreenchange", syncFullscreen);
    return () => document.removeEventListener("fullscreenchange", syncFullscreen);
  }, []);

  useEffect(() => {
    const dialog = confirmDialogRef.current;
    if (!dialog) return;
    if (confirmDialogKind && !dialog.open) dialog.showModal();
    else if (!confirmDialogKind && dialog.open) dialog.close();
  }, [confirmDialogKind]);

  useEffect(() => {
    if (payload.attempt.status !== "in_progress") return;
    const guardedUrl = window.location.href;
    const currentState = window.history.state && typeof window.history.state === "object" ? window.history.state as Record<string, unknown> : {};
    const guardState = { ...currentState, __jlptExamAttempt: payload.attempt.id };
    if (currentState.__jlptExamAttempt !== payload.attempt.id) window.history.pushState(guardState, "", guardedUrl);

    function guardPageClose(event: BeforeUnloadEvent) {
      event.preventDefault();
      event.returnValue = "";
    }

    function guardBrowserBack(event: PopStateEvent) {
      event.stopImmediatePropagation();
      window.history.pushState(guardState, "", guardedUrl);
      setConfirmExit(true);
    }

    window.addEventListener("beforeunload", guardPageClose);
    window.addEventListener("popstate", guardBrowserBack, true);
    return () => {
      window.removeEventListener("beforeunload", guardPageClose);
      window.removeEventListener("popstate", guardBrowserBack, true);
    };
  }, [payload.attempt.id, payload.attempt.status]);

  async function reloadAttempt() {
    const supabase = createSupabaseBrowserClient();
    if (!supabase) {
      setError("exam.errorConfig");
      return;
    }
    const { data, error: loadError } = await supabase.rpc("get_exam_attempt_payload", { p_attempt_id: payload.attempt.id });
    if (loadError || !data) {
      setError("exam.errorLoad");
      return;
    }
    const next = data as ExamAttemptPayload;
    setPayload(mergePendingAnswers(next));
    setCandidateName(next.attempt.candidate_name ?? "");
    setCandidateNumber(next.attempt.candidate_number ?? "");
    setAudioCueItemId(null);
    setListeningLocked(false);
    setAutoAdvancing(false);
    setConfirmSubmit(false);
    setConfirmFinishSection(false);
    if (["submitted", "expired"].includes(next.attempt.status)) {
      try { window.sessionStorage.removeItem(pendingStorageKey); } catch { /* Optional cleanup. */ }
      exitExamFullscreen();
      router.replace(`/results/${next.attempt.id}`);
    }
  }

  async function autoSaveAndAdvanceOnTimeout(isTimedSection: boolean) {
    if (isTimedSection) setAutoAdvancing(true);
    await saveQueue.current.catch(() => undefined);
    if (pendingAnswers.current.size > 0 && navigator.onLine) {
      await retryUnsavedAnswers().catch(() => undefined);
    }
    window.setTimeout(() => void reloadAttempt(), 250);
  }

  useEffect(() => {
    const deadline = activeSection?.deadline_at ?? (breakActive ? payload.attempt.break_deadline_at : preparationActive ? payload.attempt.preparation_deadline_at : null);
    if (!deadline) return;
    const attemptKey = `${payload.attempt.id}:${activeSection?.section_code ?? (breakActive ? "break" : "preparation")}:${deadline}`;
    const update = () => {
      let displayedDeadline = deadline;
      const pauseStartedAt = activeSectionAudio?.recovery_pause_started_at;
      const pauseGrantedSeconds = activeSectionAudio?.recovery_pause_granted_seconds ?? 0;
      if (activeSection && listeningSection && pauseStartedAt && pauseGrantedSeconds > 0) {
        const elapsedMs = Math.max(0, Date.now() - Date.parse(pauseStartedAt));
        const unelapsedPauseMs = Math.max(0, pauseGrantedSeconds * 1000 - elapsedMs);
        displayedDeadline = new Date(Date.parse(deadline) - unelapsedPauseMs).toISOString();
      }
      const seconds = secondsUntil(displayedDeadline);
      setRemaining(seconds);
      if (seconds === 0 && timedOutKey.current !== attemptKey) {
        timedOutKey.current = attemptKey;
        void autoSaveAndAdvanceOnTimeout(Boolean(activeSection));
      }
    };
    update();
    const timer = window.setInterval(update, 500);
    return () => window.clearInterval(timer);
    // reloadAttempt is intentionally rebound to the current payload after the
    // deadline; including it would restart the interval after each render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeSection?.section_code, activeSection?.deadline_at, activeSectionAudio?.recovery_pause_started_at, activeSectionAudio?.recovery_pause_granted_seconds, listeningSection, payload.attempt.preparation_deadline_at, payload.attempt.break_deadline_at, preparationActive, breakActive, payload.attempt.id]);

  useEffect(() => {
    if (remaining > 0 || !listeningSection || !activeSectionAudio || activeSectionAudio.playback_status !== "started") return;
    const key = `${payload.attempt.id}:${activeSection?.section_code}:${activeSection?.deadline_at}`;
    if (timedOutAudioKey.current === key) return;
    timedOutAudioKey.current = key;
    void recordSectionAudioEvent("section_timed_out", activeSectionAudio.playback_position_ms ?? 0);
    // The end timestamp is stable for the active listening section.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [remaining, listeningSection, activeSectionAudio?.playback_status, payload.attempt.id, activeSection?.section_code, activeSection?.deadline_at]);

  useEffect(() => {
    let cancelled = false;
    async function loadMedia() {
      const sectionAssets = Object.values(payload.section_audio ?? {});
      const assetsToSign = [
        ...payload.assets.map((asset) => ({ storage_path: asset.storage_path })),
        ...sectionAssets.map((asset) => ({ storage_path: asset.storage_path })),
      ];
      if (!assetsToSign.length) {
        setMediaUrls({});
        setMediaError(false);
        return;
      }
      const supabase = createSupabaseBrowserClient();
      if (!supabase) return;
      const entries = await Promise.all(assetsToSign.map(async (asset) => {
        // Cover the longest official single section (110 minutes) with a small
        // playback buffer so listening media does not expire mid-exam.
        const { data, error: signedError } = await supabase.storage.from("jlpt-question-assets").createSignedUrl(asset.storage_path, 7200);
        return [asset.storage_path, signedError ? "" : data?.signedUrl ?? ""] as const;
      }));
      if (cancelled) return;
      setMediaUrls(Object.fromEntries(entries));
      setMediaError(entries.some(([, url]) => !url));
    }
    void loadMedia();
    return () => { cancelled = true; };
  }, [payload.assets, payload.section_audio]);

  async function saveAnswer(question: ExamQuestion, selectedOptionId: string | null) {
    const supabase = createSupabaseBrowserClient();
    if (!supabase) return setError("exam.errorConfig");
    setPayload((current) => ({ ...current, questions: current.questions.map((item) => item.form_item_id === question.form_item_id ? { ...item, selected_option_id: selectedOptionId } : item) }));
    pendingAnswers.current.set(question.form_item_id, { question, selectedOptionId });
    persistPendingAnswers();
    setHasUnsavedAnswers(true);
    setSaveState("saving");
    setError(null);
    const write = saveQueue.current.catch(() => undefined).then(async () => {
      const { error: saveError } = await supabase.rpc("save_exam_answer", {
        p_attempt_id: payload.attempt.id,
        p_form_item_id: question.form_item_id,
        p_selected_option_id: selectedOptionId,
        p_time_spent_seconds: 0,
      });
      if (saveError) throw saveError;
      const pending = pendingAnswers.current.get(question.form_item_id);
      if (pending?.selectedOptionId === selectedOptionId) pendingAnswers.current.delete(question.form_item_id);
      persistPendingAnswers();
    });
    saveQueue.current = write;
    try {
      await write;
      setSaveState("saved");
      setHasUnsavedAnswers(pendingAnswers.current.size > 0);
    } catch {
      setSaveState("notSaved");
      setError("exam.errorSave");
    }
  }

  async function toggleFlag(question: ExamQuestion) {
    const supabase = createSupabaseBrowserClient();
    if (!supabase) return setError("exam.errorConfig");
    const flagged = !question.is_flagged;
    setPayload((current) => ({ ...current, questions: current.questions.map((item) => item.form_item_id === question.form_item_id ? { ...item, is_flagged: flagged } : item) }));
    const { error: flagError } = await supabase.rpc("set_exam_answer_flag", {
      p_attempt_id: payload.attempt.id,
      p_form_item_id: question.form_item_id,
      p_is_flagged: flagged,
    });
    if (flagError) {
      setError("exam.errorFlag");
      void reloadAttempt();
    }
  }

  async function advanceSection() {
    const supabase = createSupabaseBrowserClient();
    if (!supabase) { setError("exam.errorConfig"); return; }
    if (busy) return;
    setBusy(true);
    setError(null);
    await saveQueue.current.catch(() => undefined);
    if (pendingAnswers.current.size > 0 && navigator.onLine) {
      await retryUnsavedAnswers();
    }
    if (pendingAnswers.current.size > 0) {
      setError("exam.unsavedBeforeAdvance");
      setBusy(false);
      return;
    }
    const { error: advanceError } = await supabase.rpc("advance_exam_section", { p_attempt_id: payload.attempt.id });
    if (advanceError) setError("exam.errorAdvance");
    else await reloadAttempt();
    setBusy(false);
  }

  async function claimSectionAudio(recovery: boolean) {
    const supabase = createSupabaseBrowserClient();
    if (!supabase || !activeSection || !activeSectionAudio) {
      setError("exam.errorConfig");
      throw new Error("Listening setup is unavailable");
    }
    const { data, error: claimError } = await supabase.rpc("claim_exam_section_audio_playback", {
      p_attempt_id: payload.attempt.id,
      p_section_code: activeSection.section_code,
      p_recovery: recovery,
    });
    if (claimError) {
      setError("exam.audioAuditSave");
      throw claimError;
    }
    if (data === true && recovery) await reloadAttempt();
    return data === true;
  }

  async function refreshSectionAudioUrl() {
    if (!activeSectionAudio) return null;
    const supabase = createSupabaseBrowserClient();
    if (!supabase) return null;
    const { data, error: signingError } = await supabase.storage
      .from("jlpt-question-assets")
      .createSignedUrl(activeSectionAudio.storage_path, 7200);
    if (signingError || !data?.signedUrl) return null;
    setMediaUrls((current) => ({ ...current, [activeSectionAudio.storage_path]: data.signedUrl }));
    setMediaError(false);
    return data.signedUrl;
  }

  async function recordSectionAudioEvent(eventType: "interrupted" | "failed" | "buffering" | "progress" | "page_unload" | "visibility_lost" | "visibility_restored" | "section_timed_out", positionMs: number) {
    const supabase = createSupabaseBrowserClient();
    if (!supabase || !activeSection) return;
    const { error: eventError } = await supabase.rpc("record_exam_section_audio_event", {
      p_attempt_id: payload.attempt.id,
      p_section_code: activeSection.section_code,
      p_event_type: eventType,
      p_position_ms: positionMs,
    });
    if (eventError) setError("exam.audioAuditSave");
    else if (eventType === "interrupted" || eventType === "failed") await reloadAttempt();
  }

  async function completeSectionAudio(positionMs: number): Promise<boolean> {
    const supabase = createSupabaseBrowserClient();
    if (!supabase || !activeSection) {
      setError("exam.errorConfig");
      return false;
    }
    setListeningLocked(true);
    setBusy(true);
    setError(null);
    const args = {
      p_attempt_id: payload.attempt.id,
      p_section_code: activeSection.section_code,
      p_position_ms: positionMs,
    };
    let { error: completionError } = await supabase.rpc("complete_exam_section_audio_playback", args);
    if (completionError) ({ error: completionError } = await supabase.rpc("complete_exam_section_audio_playback", args));
    if (completionError) {
      setError("exam.audioAuditSave");
      setBusy(false);
      return false;
    }
    await saveQueue.current.catch(() => undefined);
    if (pendingAnswers.current.size > 0) {
      setError("exam.unsavedBeforeAdvance");
      setBusy(false);
      return false;
    }
    const { error: advanceError } = await supabase.rpc("advance_exam_section", { p_attempt_id: payload.attempt.id });
    if (advanceError) setError("exam.errorAdvance");
    else await reloadAttempt();
    setBusy(false);
    return !advanceError;
  }

  async function submitAttempt() {
    const supabase = createSupabaseBrowserClient();
    if (!supabase) { setError("exam.errorConfig"); return; }
    if (busy) return;
    setBusy(true);
    setError(null);
    await saveQueue.current.catch(() => undefined);
    if (pendingAnswers.current.size > 0 && navigator.onLine) {
      await retryUnsavedAnswers();
    }
    if (pendingAnswers.current.size > 0) {
      setError("exam.unsavedBeforeSubmit");
      setBusy(false);
      return;
    }
    const { data, error: submitError } = await supabase.rpc("submit_exam_attempt", { p_attempt_id: payload.attempt.id });
    if (submitError) {
      if (submitError.message?.toLowerCase().includes("complete all exam sections")) {
        await reloadAttempt();
      } else {
        setError("exam.errorSubmit");
      }
      setBusy(false);
      return;
    }
    try { window.sessionStorage.removeItem(pendingStorageKey); } catch { /* Optional cleanup. */ }
    exitExamFullscreen();
    router.replace(`/results/${String(data ?? payload.attempt.id)}`);
    router.refresh();
  }

  function dismissConfirmDialog() {
    setConfirmExit(false);
    setConfirmFinishSection(false);
    setConfirmSubmit(false);
  }

  function confirmDialogAction() {
    if (confirmExit) {
      confirmExitDestination();
      return;
    }
    if (confirmFinishSection) {
      setConfirmFinishSection(false);
      void advanceSection();
      return;
    }
    if (confirmSubmit) {
      setConfirmSubmit(false);
      void submitAttempt();
    }
  }

  function confirmExitDestination() {
    setConfirmExit(false);
    exitExamFullscreen();
    router.push("/dashboard");
  }

  function exitExamFullscreen() {
    if (document.fullscreenElement) void document.exitFullscreen().catch(() => undefined);
  }

  function enterFullscreen() {
    if (document.fullscreenElement || !document.documentElement.requestFullscreen) return;
    void document.documentElement.requestFullscreen({ navigationUI: "hide" }).catch(() => setError("exam.fullscreenUnavailable"));
  }

  async function beginPreparation(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    enterFullscreen();
    const supabase = createSupabaseBrowserClient();
    if (!supabase) { setError("exam.errorConfig"); return; }
    if (!candidateName.trim()) { setError("exam.candidateNameRequired"); return; }
    setBusy(true);
    setError(null);
    const { error: preparationError } = await supabase.rpc("begin_exam_preparation", {
      p_attempt_id: payload.attempt.id,
      p_candidate_name: candidateName.trim(),
      p_candidate_number: candidateNumber.trim() || null,
    });
    setBusy(false);
    if (preparationError) {
      setError("exam.errorPrep");
      return;
    }
    await reloadAttempt();
  }

  async function retryUnsavedAnswers() {
    const pending = Array.from(pendingAnswers.current.values());
    for (const answer of pending) await saveAnswer(answer.question, answer.selectedOptionId);
  }

  const sectionUnanswered = Math.max(0, payload.questions.length - answeredCount);
  const overallTotal = payload.attempt.total_questions ?? payload.questions.length;
  const overallAnswered = payload.attempt.answered_questions ?? answeredCount;
  const overallFlagged = payload.attempt.flagged_questions ?? flaggedCount;
  const overallUnanswered = Math.max(0, overallTotal - overallAnswered);

  function focusQuestion(question: ExamQuestion) {
    window.requestAnimationFrame(() => document.getElementById(`exam-question-${question.form_item_id}`)?.scrollIntoView({ behavior: "smooth", block: "start" }));
  }

  function selectFromAnswerSheet(question: ExamQuestion, optionId: string) {
    focusQuestion(question);
    void saveAnswer(question, optionId);
  }

  async function extendBreak() {
    const supabase = createSupabaseBrowserClient();
    if (!supabase || busy || !breakActive) return;
    setBusy(true); setError(null);
    const { error: extendError } = await supabase.rpc("extend_exam_section_break", { p_attempt_id: payload.attempt.id });
    if (extendError) setError("exam.breakExtensionUnavailable");
    else await reloadAttempt();
    setBusy(false);
  }

  async function skipBreak() {
    const supabase = createSupabaseBrowserClient();
    if (!supabase || busy || !breakActive) return;
    setBusy(true); setError(null);
    const { error: skipError } = await supabase.rpc("skip_exam_section_break", { p_attempt_id: payload.attempt.id });
    if (skipError) {
      await reloadAttempt();
      setError("exam.errorAdvance");
    } else {
      await reloadAttempt();
    }
    setBusy(false);
  }

  return (
    <div className="exam-shell active-exam-shell">
      <a className="skip-link" href="#exam-content">{t("common.skip")}</a>
      <header className="exam-topbar">
        <div className="exam-topbar__brand"><span aria-hidden="true">JLPT</span><strong>{t("exam.workspace")}</strong></div>
        <p>JLPT {payload.attempt.level} · {payload.attempt.form_code} · {t("exam.form")} {payload.attempt.version}</p>
        <div className="exam-topbar__account-actions">
          <LanguageSwitch compact />
          {!fullscreen ? <button className="exam-topbar__fullscreen" type="button" onClick={enterFullscreen}><Maximize2 size={14} aria-hidden="true" />{t("exam.enterFullscreen")}</button> : <span className="exam-topbar__fullscreen-state">{t("exam.fullscreenActive")}</span>}
        </div>
      </header>
      <dialog
        ref={confirmDialogRef}
        className="exam-confirm-dialog"
        aria-labelledby="exam-confirm-title"
        aria-describedby="exam-confirm-description"
        onCancel={(event) => { event.preventDefault(); dismissConfirmDialog(); }}
      >
        <p className="exam-confirm-dialog__eyebrow">{t("exam.workspace")}</p>
        <h2 id="exam-confirm-title">{confirmDialogKind === "exit" ? t("exam.exitConfirmTitle") : confirmDialogKind === "finish-section" ? t("exam.finishSectionTitle") : t("exam.confirmGroup")}</h2>
        <p id="exam-confirm-description">{confirmDialogKind === "exit"
          ? t("exam.exitConfirmBody")
          : confirmDialogKind === "finish-section"
            ? nextSection ? t("exam.finishSectionBody") : t("exam.finishSectionBodyLast")
            : t("exam.submitWarning")}</p>
        {confirmDialogKind === "finish-section" ? (
          <div className={`exam-confirm-dialog__caution ${sectionUnanswered > 0 ? "is-warning" : ""}`} role="note">
            <p className="exam-confirm-dialog__stats">
              {t("exam.sectionStats", { answered: answeredCount, unanswered: sectionUnanswered, flagged: flaggedCount })}
            </p>
            <p>
              <strong>{t("exam.sectionCautionTitle")}</strong>{" "}
              {sectionUnanswered > 0
                ? t("exam.sectionCautionUnanswered", { count: sectionUnanswered })
                : t("exam.sectionCautionAllAnswered")}
            </p>
          </div>
        ) : confirmDialogKind === "submit" ? (
          <div className={`exam-confirm-dialog__caution ${overallUnanswered > 0 ? "is-warning" : ""}`} role="note">
            <p className="exam-confirm-dialog__stats">
              {t("exam.sectionStats", { answered: overallAnswered, unanswered: overallUnanswered, flagged: overallFlagged })}
            </p>
            <p>
              <strong>{t("exam.sectionCautionTitle")}</strong>{" "}
              {overallUnanswered > 0
                ? t("exam.submitCautionUnanswered", { count: overallUnanswered })
                : t("exam.submitCautionAllAnswered")}
            </p>
          </div>
        ) : null}
        <div className="exam-confirm-dialog__actions">
          <button className="exam-control" type="button" disabled={busy} onClick={confirmDialogAction}>
            {confirmDialogKind === "exit" ? t("exam.confirmExit") : confirmDialogKind === "finish-section" ? t("exam.finishSectionConfirm") : busy ? t("exam.submitting") : t("exam.confirmSubmission")}
          </button>
          <button className="exam-control exam-control--quiet" type="button" disabled={busy} onClick={dismissConfirmDialog}>
            {confirmDialogKind === "exit" ? t("exam.stayInExam") : confirmDialogKind === "finish-section" ? t("exam.keepWorking") : t("exam.continueReviewing")}
          </button>
        </div>
      </dialog>
      <main className="exam-main" id="exam-content" tabIndex={-1}>
        <div className="exam-workspace">
          <div className="exam-workspace__head">
            <div><span className="exam-kicker">{candidateCover ? t("exam.candidateStep") : preparationActive ? t("exam.preparationStep") : breakActive ? t("exam.breakStep") : activeSection ? t("exam.timedSection", { order: activeSection.section_order }) : t("exam.reviewSection")}</span><h1>{candidateCover ? t("exam.candidateTitle") : preparationActive ? t("exam.preparationTitle") : breakActive ? t("exam.breakTitle") : activeSection ? label(activeSection.section_code, t, payload.attempt.level) : t("exam.readySubmit")}</h1><p>{candidateCover ? t("exam.candidateLede") : preparationActive ? t("exam.preparationLede") : breakActive ? t("exam.breakLede") : t("exam.answerProgress", { answered: answeredCount, total: payload.questions.length, flagged: flaggedCount })}</p></div>
            {activeSection || preparationActive || breakActive ? <div className="exam-clock" role="timer" aria-live="off" aria-label={t("exam.remaining", { time: formatTime(remaining) })}><Clock3 size={17} aria-hidden="true" /><span>{formatTime(remaining)}</span><small>{breakActive ? t("exam.breakTime") : activeSection ? t("exam.sectionTime") : t("exam.preparationTime")}</small></div> : null}
          </div>
          {!online ? <div className="exam-preview-banner exam-preview-banner--offline" role="status"><WifiOff size={15} aria-hidden="true" /> {t("exam.offline")}</div> : null}
          {autoAdvancing ? <div className="exam-preview-banner" role="status">{t("exam.autoAdvanceNotice")}</div> : null}
          {!candidateCover && !preparationActive && payload.sections.length > 0 ? <div className="exam-progress" aria-label={t("exam.sections")}>{payload.sections.map((section) => <div className={`exam-progress__section ${section.status === "active" ? "is-active" : ""} ${section.status === "completed" || section.status === "expired" ? "is-answered" : ""}`} key={section.section_code} aria-current={section.status === "active" ? "step" : undefined}><span className="exam-progress__index">{String(section.section_order).padStart(2, "0")}</span><span className="exam-progress__name">{label(section.section_code, t, payload.attempt.level)}</span><span className="exam-progress__time">{label(section.status, t)}</span></div>)}</div> : null}

          {candidateCover ? <form className="exam-cover-paper" onSubmit={(event) => void beginPreparation(event)}>
            <header className="exam-paper__header"><div><p>{t("exam.candidateCover")}</p><strong lang="ja" translate="no">日本語能力試験 · {payload.attempt.level}</strong></div><span>{payload.attempt.form_code} · {t("exam.form")} {payload.attempt.version}</span></header>
            <div className="exam-cover-title"><span>{t("exam.candidateStep")}</span><h2>{t("exam.candidateTitle")}</h2><p>{t("exam.candidateLede")}</p></div>
            <div className="exam-cover-fields">
              <label>{t("exam.candidateName")}<input autoComplete="name" required maxLength={120} value={candidateName} onChange={(event) => setCandidateName(event.target.value)} /></label>
              <label>{t("exam.candidateNumber")} <span>{t("exam.optional")}</span><input maxLength={60} value={candidateNumber} onChange={(event) => setCandidateNumber(event.target.value)} /></label>
            </div>
            <dl className="exam-cover-facts"><div><dt>{t("exam.level")}</dt><dd>{payload.attempt.level}</dd></div><div><dt>{t("exam.form")}</dt><dd>{payload.attempt.form_code} · {payload.attempt.version}</dd></div></dl>
            <div className="exam-paper__directions"><strong>{t("exam.instructions")}</strong><p>{t("exam.candidateInstructions")}</p></div>
            <button className="exam-control" type="submit" disabled={busy}>{busy ? t("exam.preparationStarting") : t("exam.beginPreparation")} <ArrowRight size={16} aria-hidden="true" /></button>
          </form> : preparationActive ? <section className="exam-preparation-panel">
            <div className="exam-paper__header"><div><p>{t("exam.candidateCover")}</p><strong lang="ja" translate="no">日本語能力試験 · {payload.attempt.level}</strong></div><span>{payload.attempt.form_code} · {t("exam.form")} {payload.attempt.version}</span></div>
            <h2>{t("exam.preparationTitle")}</h2><p>{t("exam.preparationInstructions")}</p>
            <dl className="exam-cover-facts"><div><dt>{t("exam.candidateName")}</dt><dd>{payload.attempt.candidate_name}</dd></div>{payload.attempt.candidate_number ? <div><dt>{t("exam.candidateNumber")}</dt><dd>{payload.attempt.candidate_number}</dd></div> : null}</dl>
            <p className="exam-preparation-notice">{t("exam.preparationNotice")}</p>
          </section> : breakActive ? <section className="exam-break-paper exam-paper" aria-labelledby="exam-break-heading">
            <header className="exam-paper__header"><div><p>{t("exam.breakStep")}</p><strong lang="ja" translate="no">日本語能力試験 · {payload.attempt.level}</strong></div><span>{payload.attempt.form_code} · {t("exam.form")} {payload.attempt.version}</span></header>
            <div className="exam-break-paper__body">
              <p className="exam-kicker">{t("exam.sectionBreak")}</p>
              <h2 id="exam-break-heading">{t("exam.breakTitle")}</h2>
              <p className="exam-break-paper__saved" role="status">{t("exam.breakSavedNotice")}</p>
              <p>{nextSection ? t("exam.breakNextSection", { section: label(nextSection.section_code, t, payload.attempt.level) }) : t("exam.breakLede")}</p>
              <p>{t("exam.breakAutoAdvance")}</p>
              <div className="exam-break-paper__actions">
                <button className="exam-control" type="button" disabled={busy} onClick={() => void skipBreak()}>{t("exam.continueNextSection")}</button>
                {payload.attempt.break_extended_at
                  ? <p className="exam-break-paper__extended" role="status">{t("exam.breakExtensionUsed")}</p>
                  : payload.attempt.break_deadline_at ? <button className="exam-control exam-control--quiet exam-break-paper__extend" type="button" disabled={busy || remaining <= 0} onClick={() => void extendBreak()}>{t("exam.addThreeMinutes")}</button> : null}
              </div>
            </div>
          </section> : payload.questions.length > 0 && activeSection ? <div className="exam-question-layout">
            <section className="exam-question-panel exam-paper notranslate" translate="no" aria-label={label(activeSection.section_code, t, payload.attempt.level)}>
              <header className="exam-paper__header" lang="ja"><div><p>日本語能力試験 · {payload.attempt.level}</p><strong>{japaneseSectionLabel(activeSection.section_code, payload.attempt.level)}</strong></div><span>{payload.attempt.form_code} · 第{payload.attempt.version}回</span></header>
              <div className="exam-paper__candidate" lang="ja"><div><span>受験者名</span><strong>{payload.attempt.candidate_name || "—"}</strong></div>{payload.attempt.candidate_number ? <div><span>受験番号</span><strong>{payload.attempt.candidate_number}</strong></div> : null}</div>
              <div className="exam-paper__directions" lang="ja"><strong>注意</strong><p>もんだいを じゅんばんに よんで、いちばん いい ものを ひとつ えらんで ください。</p></div>
              {activeSectionAudio ? mediaUrls[activeSectionAudio.storage_path] ? <ContinuousAudioPlayer
                key={`${payload.attempt.id}:${activeSection?.section_code}`}
                src={mediaUrls[activeSectionAudio.storage_path]}
                fileName={activeSectionAudio.file_name ?? activeSectionAudio.storage_path.split("/").at(-1) ?? t("exam.listeningAudio")}
                durationSeconds={activeSectionAudio.duration_seconds}
                cues={activeSectionAudio.cue_map ?? []}
                recoveryPolicy={activeSectionAudio.recovery_policy}
                initialStatus={activeSectionAudio.playback_status}
                recoveryCount={activeSectionAudio.recovery_count}
                resumePositionMs={activeSectionAudio.playback_position_ms}
                onRefresh={refreshSectionAudioUrl}
                autoStart
                labels={{
                  title: t("exam.listeningAudio"), preparing: t("exam.audioPreparing"), ready: t("exam.audioReady"), playing: t("exam.audioPlaying"),
                  start: t("exam.playListening"), recovery: t("exam.audioRecovery"), loadingError: t("exam.audioLoadingError"),
                  noRecovery: t("exam.audioNoRecovery"), interrupted: t("exam.audioInterrupted"), buffering: t("exam.audioBuffering"),
                  completed: t("exam.audioPlayed"), retryCompletion: t("exam.audioRetryCompletion"), nowPlaying: t("exam.audioNowPlaying"), invalidFile: t("exam.audioInvalidRecording"),
                }}
                onStart={claimSectionAudio}
                onComplete={completeSectionAudio}
                onEvent={recordSectionAudioEvent}
                onCueChange={(cue) => setAudioCueItemId(cue?.form_item_id ?? null)}
              /> : <p className="exam-save-state" role="status">{t("exam.mediaUnavailable")}</p> : null}
              {payload.questions.map((question, index) => {
                const questionMedia = payload.assets.filter((asset) => asset.question_id === question.question_id);
                return <article className={`exam-paper__question ${audioCueItemId === question.form_item_id ? "is-audio-cue" : ""}`} id={`exam-question-${question.form_item_id}`} key={question.form_item_id}>
                  <div className="exam-question-panel__meta" lang="ja"><span>{japaneseItemLabel(question.item_type_code)}</span><span>問 {question.position} / {payload.questions.length}</span></div>
                  {question.stimulus ? <div className="exam-question-stimulus notranslate" lang="ja" translate="no">{content(question.stimulus)}</div> : null}
                  <div className="exam-question-rich-content notranslate" lang="ja" translate="no">{content(question.prompt)}</div>
                  {questionMedia.map((asset) => {
                    const url = mediaUrls[asset.storage_path];
                    if (!url) return null;
                    return asset.media_type.startsWith("audio/") ? (!activeSectionAudio ? <ListeningAudioPlayer asset={asset} attemptId={payload.attempt.id} key={asset.storage_path} src={url} t={t} /> : null) : asset.media_type.startsWith("image/") ? <img className="exam-question-asset-image" key={asset.storage_path} src={url} alt={t("exam.questionImage")} /> : null;
                  })}
                  {mediaError ? <p className="exam-save-state" role="status">{t("exam.mediaUnavailable")}</p> : null}
                  <fieldset className="exam-answer-list notranslate" translate="no">
                    <legend className="sr-only">{t("exam.question", { number: index + 1 })} · {t("exam.chooseAnswer")}</legend>
                    {question.options.map((option) => <label className={`exam-answer-option ${question.selected_option_id === option.id ? "is-selected" : ""}`} key={option.id}><input type="radio" name={question.form_item_id} value={option.id} checked={question.selected_option_id === option.id} disabled={busy || remaining <= 0 || listeningLocked} onChange={() => void saveAnswer(question, option.id)} /><span className="exam-answer-option__letter">{option.id}</span><span lang="ja">{content(option.content ?? option.text)}</span></label>)}
                  </fieldset>
                  <button className={`exam-finish-link exam-paper__flag ${question.is_flagged ? "is-flagged" : ""}`} type="button" disabled={busy || remaining <= 0 || listeningLocked} onClick={() => void toggleFlag(question)}><Flag size={14} aria-hidden="true" /> {question.is_flagged ? t("exam.unflag") : t("exam.flagForReview")}</button>
                </article>;
              })}
              <p className="exam-save-state" aria-live="polite">{online ? t("exam.answerStatus", { status: t(`exam.${saveState}` as MessageKey) }) : t("exam.offlineHeld")}</p>
              {hasUnsavedAnswers ? <button className="exam-finish-link" type="button" disabled={!online || busy} onClick={() => void retryUnsavedAnswers()}>{t("exam.retrySave")}</button> : null}
              <div className="exam-question-panel__footer active-exam-footer">
                <span>{listeningSection && activeSectionAudio && !listeningLocked ? t("exam.audioReady") : listeningLocked ? t("exam.audioTransition") : t("exam.answerProgress", { answered: answeredCount, total: payload.questions.length, flagged: flaggedCount })}</span>
                {(!listeningSection || !activeSectionAudio) && remaining > 0 ? <button className="exam-control exam-control--quiet exam-finish-section" type="button" disabled={busy || saveState === "saving"} onClick={() => setConfirmFinishSection(true)}>{t("exam.finishSection")}</button> : null}
              </div>
            </section>
            <ExamAnswerSheet questions={payload.questions} t={t} onSelect={selectFromAnswerSheet} disabled={busy || remaining <= 0 || listeningLocked} />
          </div> : <section className="exam-finish-panel">
            <h2>{finished ? t("exam.reviewAttempt") : t("exam.attemptClosed")}</h2>
            {finished ? <><p>{t("exam.finishSummary", { answered: overallAnswered, unanswered: overallUnanswered, flagged: overallFlagged })}</p><button className="exam-control" type="button" onClick={() => setConfirmSubmit(true)}>{t("exam.reviewSubmit")} <Send size={15} aria-hidden="true" /></button></> : <p>{t("exam.loadingStatus")}</p>}
          </section>}
          {error ? <p className="exam-error" role="alert">{t(error)}</p> : null}
        </div>
      </main>
    </div>
  );
}
