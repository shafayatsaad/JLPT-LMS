import type { SupabaseClient } from "@supabase/supabase-js";
import type { AttemptReviewItem, ReviewSectionAudio } from "@/components/attempt-review-list";
import type { ExplanationLanguage } from "@/lib/question-review";
import { getBrowserStorageUrl } from "@/lib/supabase/storage-url";

export type RawAttemptReviewRow = Omit<AttemptReviewItem, "assets"> & {
  assets?: { storage_path: string; media_type: string; purpose: string }[];
};

type RawSectionAudioRow = {
  section_code: string;
  storage_path: string;
  media_type: string;
  file_name: string | null;
  duration_seconds: number | null;
  cue_map: unknown;
};

/**
 * Signs question images and audio, loads listening section recordings with cues,
 * reads bookmark state, and resolves explanation language for a completed attempt review.
 */
export async function prepareAttemptReviewProps({
  supabase,
  attemptId,
  userId,
  rawRows,
  requestedLanguage,
}: {
  supabase: SupabaseClient;
  attemptId: string;
  userId: string;
  rawRows: RawAttemptReviewRow[];
  requestedLanguage?: string;
}): Promise<{
  rows: AttemptReviewItem[];
  sectionAudio: ReviewSectionAudio[];
  bookmarkedIds: string[];
  language: ExplanationLanguage;
}> {
  const [profileResult, bookmarkResult, sectionAudioResult, rows] = await Promise.all([
    supabase.from("profiles").select("explanation_language").eq("user_id", userId).maybeSingle(),
    rawRows.length
      ? supabase
          .from("user_bookmarks")
          .select("question_id")
          .eq("user_id", userId)
          .in("question_id", rawRows.map((row) => row.question_id))
      : Promise.resolve({ data: [] as { question_id: string }[], error: null }),
    supabase.rpc("get_attempt_review_section_audio", { p_attempt_id: attemptId }).then(
      (response) => response,
      () => ({ data: [] as RawSectionAudioRow[], error: null }),
    ),
    Promise.all(
      rawRows.map(async (row) => {
        const assets = await Promise.all(
          (row.assets ?? [])
            .filter((asset) => asset.media_type.startsWith("image/") || asset.media_type.startsWith("audio/"))
            .map(async (asset) => {
              const { data } = await supabase.storage
                .from("jlpt-question-assets")
                .createSignedUrl(asset.storage_path, 3600);
              const url = getBrowserStorageUrl(data?.signedUrl);
              return url ? { url, media_type: asset.media_type, purpose: asset.purpose } : null;
            }),
        );
        return {
          ...row,
          assets: assets.filter((asset): asset is NonNullable<typeof asset> => asset !== null),
        };
      }),
    ),
  ]);

  const rawSectionAudio = (!sectionAudioResult.error && Array.isArray(sectionAudioResult.data)
    ? sectionAudioResult.data
    : []) as RawSectionAudioRow[];

  const signedSectionAudio = await Promise.all(
    rawSectionAudio.map(async (entry) => {
      const { data } = await supabase.storage
        .from("jlpt-question-assets")
        .createSignedUrl(entry.storage_path, 3600);
      const url = getBrowserStorageUrl(data?.signedUrl);
      if (!url) return null;
      const cueMap = Array.isArray(entry.cue_map)
        ? (entry.cue_map as ReviewSectionAudio["cue_map"])
        : [];
      return {
        section_code: entry.section_code,
        url,
        media_type: entry.media_type,
        file_name: entry.file_name,
        duration_seconds: entry.duration_seconds,
        cue_map: cueMap,
      } satisfies ReviewSectionAudio;
    }),
  );

  const savedLang = profileResult.data?.explanation_language ?? "";
  const savedLanguage: ExplanationLanguage = ["en", "bn", "ja"].includes(savedLang)
    ? (savedLang as ExplanationLanguage)
    : "en";
  const language: ExplanationLanguage = ["en", "bn", "ja"].includes(requestedLanguage ?? "")
    ? (requestedLanguage as ExplanationLanguage)
    : savedLanguage;

  const bookmarkedIds = Array.from(new Set((bookmarkResult.data ?? []).map((item) => item.question_id)));
  return {
    rows,
    sectionAudio: signedSectionAudio.filter((item): item is ReviewSectionAudio => item !== null),
    bookmarkedIds,
    language,
  };
}
