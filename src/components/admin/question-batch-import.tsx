"use client";

import { useEffect, useRef, useState, type ChangeEvent } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { createSupabaseBrowserClient } from "@/lib/supabase/client";
import { createClientUuid } from "@/lib/client-uuid";
import { normalizeItemTypeCode } from "@/lib/jlpt-format";
import {
  getQuestionExplanationCoverage,
  mergeOptionExplanations,
  normalizeLocalizedTextMap,
  resolveScoreCategoryForLevel,
  resolveSectionCodeForLevel,
} from "@/features/content/question-schema";

type ImportAsset = { file: string; purpose: "question_audio" | "question_image" | "stimulus_audio" | "stimulus_image"; media_type?: string };
type ImportQuestion = {
  content_key: string;
  revision: number;
  level: "N1" | "N2" | "N3" | "N4" | "N5";
  test_section_code: string;
  score_category_code: string;
  item_type_code: string;
  difficulty_estimate: number | null;
  stimulus: unknown[] | null;
  metadata: Record<string, unknown>;
  prompt: unknown[];
  options: { id: string; content?: unknown; text?: unknown }[];
  tags: string[];
  answer_key: { correct_option_id: string; explanation: Record<string, unknown>; distractor_rationales?: Record<string, unknown> };
  source_type: string;
  source_reference: string | null;
  rights_notes: string | null;
  part_label: string;
  assets: ImportAsset[];
};
type ImportPackage = { questions: ImportQuestion[]; title: string; warnings: string[]; fileName: string };

const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const maxAssetBytes = 50 * 1024 * 1024;
const maxStructuredFileBytes = 10 * 1024 * 1024;
const maxArchiveBytes = 150 * 1024 * 1024;
const maxArchiveExpandedBytes = 250 * 1024 * 1024;
const allowedTypes = new Set(["audio/mpeg", "audio/mp4", "audio/aac", "audio/ogg", "audio/wav", "audio/webm", "image/jpeg", "image/png", "image/webp"]);

function objectValue(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
}

function normalizeImport(input: unknown): ImportQuestion[] {
  const root = objectValue(input);
  const entries = Array.isArray(input) ? input : root && Array.isArray(root.questions) ? root.questions : [input];
  if (!entries.length || entries.length > 100) throw new Error("Choose a manifest with between 1 and 100 questions.");
  return entries.map((entry, index) => {
    const record = objectValue(entry);
    if (!record) throw new Error(`Item ${index + 1} must be an object.`);
    const question = objectValue(record.question) ?? record;
    const rawTags = record.tags ?? question.tags;
    const answerKey = objectValue(record.answer_key);
    const options = question.options;
    const prompt = question.prompt;
    const level = String(question.level ?? "");
    if (!answerKey || !Array.isArray(prompt) || !prompt.length || !Array.isArray(options) || options.length < 2) throw new Error(`Item ${index + 1} needs question.prompt, question.options and answer_key.`);
    if (!Array.isArray(rawTags) || rawTags.length < 1 || rawTags.length > 8) throw new Error(`Item ${index + 1} needs one to eight skill tags.`);
    const tags = [...new Set(rawTags.map((tag) => String(tag).trim().toLowerCase()))];
    if (tags.length !== rawTags.length || tags.some((tag) => !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(tag))) throw new Error(`Item ${index + 1} tags must be unique lowercase slugs using hyphens.`);
    const cleanOptions = options.map((option) => {
      const optionObject = objectValue(option);
      if (!optionObject || typeof optionObject.id !== "string" || !("content" in optionObject || "text" in optionObject)) throw new Error(`Item ${index + 1} has an option without an ID and content.`);
      return {
        id: optionObject.id,
        content: optionObject.content,
        text: optionObject.text,
        explanation: optionObject.explanation,
        explanations: optionObject.explanations,
      };
    });
    if (new Set(cleanOptions.map((option) => option.id)).size !== cleanOptions.length || !cleanOptions.some((option) => option.id === answerKey.correct_option_id)) throw new Error(`Item ${index + 1} has duplicate option IDs or an answer key that does not match an option.`);
    if (!("explanation" in answerKey) || !["N1", "N2", "N3", "N4", "N5"].includes(level)) throw new Error(`Item ${index + 1} needs a supported JLPT level and explanation.`);
    const declaredSourceType = String(record.source_type ?? "original");
    if (!["original", "licensed", "public_domain", "permission_granted", "unconfirmed_reference"].includes(declaredSourceType)) throw new Error(`Item ${index + 1} has an unsupported source_type.`);
    const sourceType = declaredSourceType === "unconfirmed_reference" ? "permission_granted" : declaredSourceType;
    const uploaderConfirmedRights = sourceType !== "original";
    const sourceReference = typeof record.source_reference === "string" && record.source_reference.trim()
      ? record.source_reference.trim()
      : uploaderConfirmedRights ? "Uploader-confirmed uploaded content" : null;
    const suppliedRightsNotes = typeof record.rights_notes === "string" ? record.rights_notes.trim() : "";
    const rightsNotes = declaredSourceType === "unconfirmed_reference" || (uploaderConfirmedRights && !suppliedRightsNotes)
      ? "The uploader confirms they have permission to use this uploaded content."
      : suppliedRightsNotes || null;
    const contentKey = String(question.content_key ?? "");
    const difficulty = question.difficulty_estimate == null || question.difficulty_estimate === "" ? null : Number(question.difficulty_estimate);
    if (difficulty != null && (!Number.isInteger(difficulty) || difficulty < 1 || difficulty > 5)) throw new Error(`Item ${index + 1} difficulty must be from 1 to 5.`);
    const rawAssets = record.assets ?? question.assets ?? [];
    if (!Array.isArray(rawAssets) || rawAssets.length > 20) throw new Error(`Item ${index + 1} may attach up to 20 media files.`);
    const assets = rawAssets.map((rawAsset) => {
      const asset = objectValue(rawAsset);
      const file = typeof asset?.file === "string" ? asset.file.trim().replaceAll("\\", "/") : "";
      const purpose = String(asset?.purpose ?? "");
      if (!file || file.startsWith("/") || file.split("/").some((part) => part === ".." || part === ".") || !["question_audio", "question_image", "stimulus_audio", "stimulus_image"].includes(purpose)) throw new Error(`Item ${index + 1} has an invalid asset file or purpose.`);
      return { file, purpose: purpose as ImportAsset["purpose"], media_type: typeof asset?.media_type === "string" ? asset.media_type : undefined };
    });
    const typedLevel = level as ImportQuestion["level"];
    const itemTypeCode = normalizeItemTypeCode(String(question.item_type_code ?? ""));
    const resolvedSectionCode = resolveSectionCodeForLevel(typedLevel, String(question.test_section_code ?? ""));
    const resolvedScoreCategory = resolveScoreCategoryForLevel(
      typedLevel,
      String(question.score_category_code ?? ""),
      resolvedSectionCode,
      itemTypeCode,
    );
    const rawStimulus = question.stimulus ?? record.stimulus;
    const stimulusObject = objectValue(rawStimulus);
    const stimulus = Array.isArray(rawStimulus) && rawStimulus.length
      ? rawStimulus
      : stimulusObject && Array.isArray(stimulusObject.content) && stimulusObject.content.length
        ? stimulusObject.content
        : typeof rawStimulus === "string" && rawStimulus.trim()
          ? [{ type: "text", text: rawStimulus.trim() }]
          : null;
    const rawMetadata = objectValue(question.metadata ?? record.metadata) ?? {};
    const transcriptRaw = rawMetadata.transcript ?? rawMetadata.audio_transcript ?? record.transcript;
    const metadata: Record<string, unknown> = {
      schema_version: 3,
      ...rawMetadata,
      ...(transcriptRaw ? { transcript: normalizeLocalizedTextMap(transcriptRaw) } : {}),
    };
    const normalizedExplanation = normalizeLocalizedTextMap(answerKey.explanation);
    return {
      content_key: uuidPattern.test(contentKey) ? contentKey : createClientUuid(),
      revision: Number(question.revision ?? 1),
      level: typedLevel,
      test_section_code: resolvedSectionCode,
      score_category_code: resolvedScoreCategory,
      item_type_code: itemTypeCode,
      difficulty_estimate: difficulty,
      stimulus,
      metadata,
      prompt,
      options: cleanOptions.map(({ id, content, text }) => ({ id, content, text })),
      tags,
      answer_key: {
        correct_option_id: String(answerKey.correct_option_id ?? ""),
        explanation: normalizedExplanation,
        distractor_rationales: mergeOptionExplanations(
          answerKey.distractor_rationales,
          answerKey.option_explanations,
          cleanOptions.map((option) => option.id),
          cleanOptions,
        ),
      },
      source_type: sourceType,
      source_reference: sourceReference,
      rights_notes: rightsNotes,
      part_label: String(record.part_label ?? question.part_label ?? question.item_type_code ?? "").slice(0, 120),
      assets,
    };
  });
}

function mediaType(file: File) {
  if (allowedTypes.has(file.type)) return file.type;
  const ext = file.name.split(".").pop()?.toLowerCase();
  const byExtension: Record<string, string> = { mp3: "audio/mpeg", m4a: "audio/mp4", mp4: "audio/mp4", aac: "audio/aac", ogg: "audio/ogg", wav: "audio/wav", webm: "audio/webm", jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png", webp: "image/webp" };
  return ext ? byExtension[ext] ?? "" : "";
}

function looksLikeAudio(file: File) {
  return file.type.startsWith("audio/") || /\.(?:mp3|m4a|mp4|aac|ogg|wav|webm|flac|opus|aiff?)$/i.test(file.name);
}

function fileForReference(files: File[], reference: string) {
  const normalized = reference.replaceAll("\\", "/").replace(/^\.\//, "");
  const matches = files.filter((file) => {
    const fullPath = (file as File & { webkitRelativePath?: string }).webkitRelativePath || file.name;
    return fullPath === normalized || fullPath.endsWith(`/${normalized}`) || (!normalized.includes("/") && file.name === normalized);
  });
  if (matches.length !== 1) throw new Error(matches.length ? `Asset path “${reference}” matches more than one file.` : `Asset file “${reference}” is not in the selected folder.`);
  return matches[0];
}

function isReferencedByQuestion(file: File, questions: ImportQuestion[]) {
  const fullPath = ((file as File & { webkitRelativePath?: string }).webkitRelativePath || file.name).replaceAll("\\", "/");
  return questions.some((question) => question.assets.some((asset) => {
    const reference = asset.file.replaceAll("\\", "/").replace(/^\.\//, "");
    return fullPath === reference || fullPath.endsWith(`/${reference}`) || (!reference.includes("/") && file.name === reference);
  }));
}

function standaloneListeningFiles(files: File[], questions: ImportQuestion[]) {
  return files.filter((file) => {
    const type = mediaType(file);
    return type.startsWith("audio/") && allowedTypes.has(type) && !isReferencedByQuestion(file, questions);
  });
}

function messageFromError(cause: unknown, fallback: string) {
  if (cause instanceof Error) return cause.message;
  const details = objectValue(cause);
  const message = typeof details?.message === "string" ? details.message : "";
  const hint = typeof details?.hint === "string" ? details.hint : "";
  return [message, hint].filter(Boolean).join(" ") || fallback;
}

function audioDuration(file: File) {
  return new Promise<number>((resolve, reject) => {
    const audio = new Audio();
    const url = URL.createObjectURL(file);
    const timeout = window.setTimeout(() => finish(new Error("The browser could not read this recording’s duration. Try MP3, M4A/MP4, AAC, OGG, WAV or WebM.")), 15000);
    let settled = false;
    function finish(error?: Error, duration = 0) {
      if (settled) return;
      settled = true;
      window.clearTimeout(timeout);
      URL.revokeObjectURL(url);
      audio.removeAttribute("src");
      audio.load();
      if (error) reject(error);
      else resolve(duration);
    }
    audio.preload = "metadata";
    audio.addEventListener("loadedmetadata", () => {
      if (!Number.isFinite(audio.duration) || audio.duration <= 0) finish(new Error("The selected file does not contain a readable audio recording."));
      else finish(undefined, audio.duration);
    }, { once: true });
    audio.addEventListener("error", () => finish(new Error("The browser could not read this recording. Try MP3, M4A/MP4, AAC, OGG, WAV or WebM.")), { once: true });
    audio.src = url;
  });
}

function parseCsvRows(source: string) {
  const text = source.replace(/^\uFEFF/, "");
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  for (let index = 0; index < text.length; index++) {
    const character = text[index];
    if (quoted) {
      if (character === '"' && text[index + 1] === '"') { cell += '"'; index++; }
      else if (character === '"') quoted = false;
      else cell += character;
    } else if (character === '"' && cell.length === 0) quoted = true;
    else if (character === ",") { row.push(cell); cell = ""; }
    else if (character === "\n" || character === "\r") {
      if (character === "\r" && text[index + 1] === "\n") index++;
      row.push(cell); cell = "";
      if (row.some((value) => value.trim())) rows.push(row);
      row = [];
    } else cell += character;
  }
  if (quoted) throw new Error("The CSV file ends inside a quoted field.");
  if (cell.length || row.length) { row.push(cell); if (row.some((value) => value.trim())) rows.push(row); }
  if (rows.length < 2 || rows.length > 101) throw new Error("A CSV import needs a header and between 1 and 100 question rows.");
  const headers = rows[0].map((value) => value.trim().toLowerCase());
  if (headers.some((header) => !header) || new Set(headers).size !== headers.length) throw new Error("CSV column names must be present and unique.");
  return rows.slice(1).map((values, index) => {
    const rowValue = Object.fromEntries(headers.map((header, column) => [header, values[column] ?? ""]));
    return tableRowToQuestion(rowValue, index + 2);
  });
}

function parseJsonCell(value: unknown, field: string, fallback?: unknown) {
  if (typeof value !== "string" || !value.trim()) {
    if (fallback !== undefined) return fallback;
    throw new Error(`Spreadsheet column “${field}” must contain JSON.`);
  }
  try { return JSON.parse(value); }
  catch { throw new Error(`Spreadsheet column “${field}” contains invalid JSON.`); }
}

function tableRowToQuestion(row: Record<string, unknown>, rowNumber: number) {
  const read = (field: string) => String(row[field] ?? "").trim();
  const level = read("level");
  const prompt = parseJsonCell(row.prompt_json, "prompt_json");
  const options = parseJsonCell(row.options_json, "options_json");
  const tags = parseJsonCell(row.tags_json, "tags_json");
  const explanationFromJson = row.explanation_json
    ? parseJsonCell(row.explanation_json, "explanation_json", {})
    : {};
  const explanation = {
    ...(objectValue(explanationFromJson) ?? {}),
    ...(read("explanation_en") ? { en: read("explanation_en") } : {}),
    ...(read("explanation_bn") ? { bn: read("explanation_bn") } : {}),
    ...(read("explanation_ja") ? { ja: read("explanation_ja") } : {}),
  };
  const distractors = parseJsonCell(row.distractor_rationales_json, "distractor_rationales_json", {});
  const optionExplanations = parseJsonCell(row.option_explanations_json, "option_explanations_json", {});
  const stimulus = row.stimulus_json ? parseJsonCell(row.stimulus_json, "stimulus_json", null) : null;
  const metadata = row.metadata_json ? parseJsonCell(row.metadata_json, "metadata_json", {}) : {};
  const assets = parseJsonCell(row.assets_json, "assets_json", []);
  if (!Array.isArray(prompt) || !Array.isArray(options) || !Array.isArray(tags) || !Array.isArray(assets)) {
    throw new Error(`Spreadsheet row ${rowNumber} must use JSON arrays for prompt_json, options_json, tags_json, and assets_json.`);
  }
  const difficulty = read("difficulty_estimate");
  return {
    source_type: read("source_type") || "original",
    source_reference: read("source_reference") || null,
    rights_notes: read("rights_notes") || null,
    tags,
    assets,
    question: {
      content_key: read("content_key"),
      revision: read("revision") || 1,
      level,
      test_section_code: read("test_section_code"),
      score_category_code: read("score_category_code"),
      item_type_code: read("item_type_code"),
      difficulty_estimate: difficulty,
      ...(stimulus ? { stimulus } : {}),
      metadata,
      prompt,
      options,
    },
    answer_key: {
      correct_option_id: read("correct_option_id"),
      explanation,
      distractor_rationales: distractors,
      option_explanations: optionExplanations,
    },
  };
}

async function parseWorkbook(file: File) {
  if (file.size > maxStructuredFileBytes) throw new Error("A CSV or Excel question file must be no larger than 10 MB.");
  const ExcelJS = (await import("exceljs")).default;
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(await file.arrayBuffer());
  const sheet = workbook.worksheets[0];
  if (!sheet || sheet.rowCount < 2) throw new Error("The workbook must have a first sheet with a header and question rows.");
  const headers = Array.from({ length: sheet.columnCount }, (_, index) => String(sheet.getCell(1, index + 1).text ?? "").trim().toLowerCase());
  if (headers.some((header) => !header) || new Set(headers).size !== headers.length) throw new Error("Excel column names in row 1 must be present and unique.");
  if (sheet.rowCount > 101) throw new Error("A workbook can contain up to 100 question rows.");
  const entries: unknown[] = [];
  for (let rowNumber = 2; rowNumber <= sheet.rowCount; rowNumber++) {
    const row = Object.fromEntries(headers.map((header, column) => [header, sheet.getCell(rowNumber, column + 1).text ?? ""]));
    if (Object.values(row).some((value) => String(value).trim())) entries.push(tableRowToQuestion(row, rowNumber));
  }
  if (!entries.length) throw new Error("The workbook has no question rows after its header.");
  return entries;
}

async function unpackQuestionArchive(file: File) {
  if (file.size > maxArchiveBytes) throw new Error("A ZIP question package must be no larger than 150 MB.");
  const JSZip = (await import("jszip")).default;
  const archive = await JSZip.loadAsync(file, { checkCRC32: true });
  const entries = Object.values(archive.files).filter((entry) => !entry.dir);
  if (!entries.length || entries.length > 201) throw new Error("A ZIP package can contain one data file and up to 200 media files.");
  const output: File[] = [];
  let expandedBytes = 0;
  for (const entry of entries) {
    const unsafeName = (entry as typeof entry & { unsafeOriginalName?: string }).unsafeOriginalName ?? entry.name;
    const normalized = unsafeName.replaceAll("\\", "/");
    const permissions = Number(entry.unixPermissions ?? 0);
    if (normalized.startsWith("/") || /^[a-z]:/i.test(normalized) || normalized.split("/").some((part) => part === ".." || part === ".") || normalized.includes("\0") || (permissions & 0o170000) === 0o120000) {
      throw new Error(`The ZIP package contains an unsafe path: ${unsafeName}`);
    }
    const extension = normalized.split(".").pop()?.toLowerCase() ?? "";
    const structured = ["json", "csv", "xlsx"].includes(extension);
    const type = structured ? "" : mediaType(new File([], normalized.split("/").at(-1) ?? normalized));
    if (extension === "pdf") throw new Error("PDFs belong in the private Source Library; they are not converted into questions by this importer.");
    if (!structured && (!type || !allowedTypes.has(type))) throw new Error(`ZIP entry “${normalized}” is not a supported question file or media asset.`);
    const advertisedBytes = Number((entry as typeof entry & { _data?: { uncompressedSize?: number } })._data?.uncompressedSize ?? 0);
    const entryLimit = structured ? maxStructuredFileBytes : type.startsWith("audio/") ? 100 * 1024 * 1024 : maxAssetBytes;
    if (advertisedBytes > entryLimit) throw new Error(`ZIP entry “${normalized}” is larger than its ${structured ? "10 MB" : type.startsWith("audio/") ? "100 MB" : "50 MB"} limit.`);
    expandedBytes += advertisedBytes;
    if (expandedBytes > maxArchiveExpandedBytes) throw new Error("The extracted ZIP package exceeds the 250 MB safety limit.");
    const bytes = await entry.async("uint8array");
    const basename = normalized.split("/").at(-1) ?? normalized;
    const data = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
    const extracted = new File([data], basename, { type });
    Object.defineProperty(extracted, "webkitRelativePath", { value: normalized });
    output.push(extracted);
  }
  return output;
}

async function readStructuredFile(file: File): Promise<unknown> {
  const extension = file.name.split(".").pop()?.toLowerCase();
  if (extension === "csv") return parseCsvRows(await file.text());
  if (extension === "xlsx") return parseWorkbook(file);
  if (extension === "json") {
    if (file.size > maxStructuredFileBytes) throw new Error("A JSON manifest must be no larger than 10 MB.");
    return JSON.parse(await file.text());
  }
  throw new Error("Choose a JSON, CSV, or Excel (.xlsx) question file, or a ZIP question package.");
}

function normalizedFileName(file: File) {
  return ((file as File & { webkitRelativePath?: string }).webkitRelativePath || file.name).replaceAll("\\", "/").split("/").at(-1)?.toLowerCase() ?? file.name.toLowerCase();
}

function itemsFromJson(value: unknown) {
  const root = objectValue(value);
  return Array.isArray(value) ? value : root && Array.isArray(root.items) ? root.items : root && Array.isArray(root.questions) ? root.questions : [];
}

function displayText(value: unknown) {
  return typeof value === "string" ? value.trim() : "";
}

async function parseSourceQuestionPackage(files: File[], structuredFiles: File[]): Promise<ImportPackage | null> {
  const sectionNames = ["Vocabulary", "Grammar", "Reading", "Listening"] as const;
  const sectionFiles = sectionNames.map((name) => ({ name, file: structuredFiles.find((file) => new RegExp(`_${name}\\.json$`, "i").test(normalizedFileName(file))) })).filter((row): row is { name: typeof sectionNames[number]; file: File } => Boolean(row.file));
  if (sectionFiles.length < 2) return null;
  const answerFile = structuredFiles.find((file) => /_answer_key\.json$/i.test(normalizedFileName(file)));
  const explanationFile = structuredFiles.find((file) => /_explanations[^/]*\.json$/i.test(normalizedFileName(file)));
  const answerRows = answerFile ? itemsFromJson(await readStructuredFile(answerFile)) : [];
  const explanationRows = explanationFile ? itemsFromJson(await readStructuredFile(explanationFile)) : [];
  const answerById = new Map(answerRows.map((entry) => {
    const row = objectValue(entry) ?? {};
    return [String(row["Question ID"] ?? row.question_id ?? ""), row] as const;
  }));
  const explanationById = new Map(explanationRows.map((entry) => {
    const row = objectValue(entry) ?? {};
    return [String(row["Question ID"] ?? row.question_id ?? ""), row] as const;
  }));
  let inferredTitle = "";
  const converted: unknown[] = [];
  const warnings: string[] = [];
  const referencedListeningFiles: string[] = [];

  for (const sectionFile of sectionFiles) {
    const root = objectValue(await readStructuredFile(sectionFile.file));
    if (!root) throw new Error(`${sectionFile.file.name} must contain a JSON object with an items array.`);
    inferredTitle ||= String(root.mock_id ?? "").replaceAll("_", " ");
    const entries = itemsFromJson(root);
    const sectionTag = sectionFile.name.toLowerCase();
    const sectionCode = sectionTag === "vocabulary" ? "vocabulary" : sectionTag === "listening" ? "listening" : "grammar-reading";
    const readingItemTypes = new Set([
      "short_passages",
      "mid_size_passages",
      "long_passages",
      "integrated_comprehension",
      "thematic_comprehension",
      "information_retrieval",
    ]);
    for (const [rowIndex, raw] of entries.entries()) {
      const source = objectValue(raw);
      if (!source) throw new Error(`${sectionFile.file.name} item ${rowIndex + 1} must be an object.`);
      const id = String(source.question_id ?? source.question_number ?? "");
      if (!id) throw new Error(`${sectionFile.file.name} item ${rowIndex + 1} has no question_id.`);
      const key = answerById.get(id);
      const explanation = explanationById.get(id);
      const correctChoice = String(key?.["Correct choice"] ?? source.correct_choice ?? "").trim();
      const optionsRecord = objectValue(source.options);
      if (!optionsRecord) throw new Error(`${id} has no answer options.`);
      const options = Object.entries(optionsRecord).map(([optionId, text]) => ({ id: optionId, content: [{ type: "text", text: String(text) }] }));
      const stimulusText = [displayText(source.scenario), displayText(source.passage_text)].filter(Boolean).join("\n\n");
      const rawPrompt = displayText(source.prompt) || stimulusText;
      if (sectionTag === "listening" && typeof source.audio_filename === "string") referencedListeningFiles.push(source.audio_filename);
      const levelUpper = String(source.difficulty_target ?? "N5").toUpperCase();
      const normalizedItemType = normalizeItemTypeCode(String(source.question_type ?? sectionTag));
      const scoreCategory = sectionTag === "listening"
        ? "listening"
        : levelUpper === "N1" || levelUpper === "N2" || levelUpper === "N3"
          ? readingItemTypes.has(normalizedItemType) ? "reading" : "language-knowledge"
          : "language-knowledge-reading";
      const resolvedSectionCode = levelUpper === "N1" || levelUpper === "N2"
        ? sectionTag === "listening" ? "listening" : "language-knowledge-reading"
        : sectionCode;
      converted.push({
        question: {
          content_key: "",
          revision: 1,
          level: levelUpper,
          test_section_code: resolvedSectionCode,
          score_category_code: scoreCategory,
          item_type_code: normalizedItemType,
          ...(stimulusText && displayText(source.prompt) ? { stimulus: [{ type: "text", text: stimulusText }] } : {}),
          metadata: {
            schema_version: 3,
            ...(source.grammar_point ? { grammar_point: String(source.grammar_point) } : {}),
            ...(source.transcript ? { transcript: normalizeLocalizedTextMap(source.transcript) } : {}),
          },
          prompt: [{ type: "text", text: rawPrompt }],
          options,
        },
        tags: [sectionTag],
        answer_key: {
          correct_option_id: correctChoice,
          explanation: {
            en: String(explanation?.Explanation_EN ?? explanation?.Explanation_ENG ?? "").trim(),
            bn: String(explanation?.Explanation_BN ?? explanation?.Explanation_BAN ?? "").trim(),
            ja: String(explanation?.Explanation_JA ?? explanation?.Explanation_JP ?? "").trim(),
          },
          option_explanations: explanation?.option_explanations ?? explanation?.Option_explanations,
          distractor_rationales: explanation?.distractor_rationales ?? { summary: String(explanation?.Why_distractors_wrong ?? "").trim() },
        },
        source_type: "original",
        source_reference: sectionFile.file.name,
        rights_notes: "Generated original draft. The package QA report says Japanese wording and references still need human verification before approval.",
        part_label: `${sectionFile.name} · ${String(source.question_type ?? "Questions").replaceAll("_", " ")}`,
      });
    }
  }

  if (!converted.length) throw new Error("The selected section files contain no questions.");
  warnings.push("Generated section package: verify Japanese wording, answers, source references and question layout before approving this set.");
  if (referencedListeningFiles.length) {
    const present = new Set(files.map(normalizedFileName));
    const missing = referencedListeningFiles.filter((name) => !present.has(name.toLowerCase()));
    const hasSupportedAudio = files.some((file) => allowedTypes.has(mediaType(file)) && mediaType(file).startsWith("audio/"));
    if (!hasSupportedAudio) {
      warnings.push("The section data lists per-question audio placeholders, but no complete recording was found. Upload the full recording from this set's Full listening recordings section.");
    } else {
      warnings.push(`The section data lists per-question audio placeholders${missing.length ? " that are not included" : ""}. Supported audio files will be kept whole with this set for review; they will not be split or attached to individual questions.`);
    }
  }
  if (!answerFile) warnings.push("No answer-key sidecar was found; the importer will use answer choices embedded in the section files.");
  if (!explanationFile) warnings.push("No explanation sidecar was found; explanations must be added before reviewer approval.");
  const normalized = normalizeImport(converted);
  const rootManifest = structuredFiles.map((file) => file.name.toLowerCase()).includes("manifest.json")
    ? objectValue(await readStructuredFile(structuredFiles.find((file) => file.name.toLowerCase() === "manifest.json") as File))
    : null;
  return {
    questions: normalized,
    title: String(rootManifest?.title ?? rootManifest?.set_title ?? inferredTitle ?? "Imported question set").trim(),
    warnings,
    fileName: "Section JSON package",
  };
}

export function QuestionBatchImport() {
  const router = useRouter();
  const folderInput = useRef<HTMLInputElement>(null);
  const [questions, setQuestions] = useState<ImportQuestion[]>([]);
  const [files, setFiles] = useState<File[]>([]);
  const [fileName, setFileName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [details, setDetails] = useState("");
  const [setTitle, setSetTitle] = useState("");
  const [packageWarnings, setPackageWarnings] = useState<string[]>([]);
  const [createdSetId, setCreatedSetId] = useState("");

  useEffect(() => { folderInput.current?.setAttribute("webkitdirectory", ""); }, []);

  async function loadFiles(event: ChangeEvent<HTMLInputElement>) {
    const chosen = Array.from(event.target.files ?? []);
    setQuestions([]); setFiles([]); setFileName(""); setError(""); setMessage(""); setDetails(""); setPackageWarnings([]); setCreatedSetId("");
    if (!chosen.length) return;
    try {
      const selected = chosen.length === 1 && chosen[0].name.toLowerCase().endsWith(".zip")
        ? await unpackQuestionArchive(chosen[0])
        : chosen;
      const unsupportedAudio = selected.find((file) => looksLikeAudio(file) && !allowedTypes.has(mediaType(file)));
      if (unsupportedAudio) throw new Error(`Audio file “${unsupportedAudio.name}” is not supported. Use MP3, M4A/MP4, AAC, OGG, WAV or WebM.`);
      const structuredFiles = selected.filter((file) => /\.(json|csv|xlsx)$/i.test(file.name));
      const manifests = structuredFiles.filter((file) => /^manifest\.(json|csv|xlsx)$/i.test(file.name));
      const manifest = manifests.length === 1 ? manifests[0] : structuredFiles.length === 1 ? structuredFiles[0] : null;
      const sourcePackage = await parseSourceQuestionPackage(selected, structuredFiles);
      if (!sourcePackage && !manifest) throw new Error("Choose a manifest.json, or include at least two matching section files such as Vocabulary.json and Listening.json.");
      const normalized = sourcePackage?.questions ?? normalizeImport(await readStructuredFile(manifest as File));
      const parsedRoot = manifest ? objectValue(await readStructuredFile(manifest)) : null;
      setQuestions(normalized); setFiles(selected); setFileName(sourcePackage?.fileName ?? manifest?.name ?? "Question package");
      setSetTitle(sourcePackage?.title || String(parsedRoot?.title ?? parsedRoot?.set_title ?? "").trim() || normalizedTitle(manifest?.name ?? "Question set"));
      const incompleteExplanations = normalized.filter((item) => {
        const cov = getQuestionExplanationCoverage({
          optionIds: item.options.map((option) => option.id),
          explanation: item.answer_key.explanation,
          distractorRationales: item.answer_key.distractor_rationales,
        });
        return !cov.hasAllOptionsInAllLanguages;
      }).length;
      const warnings = [...(sourcePackage?.warnings ?? [])];
      if (incompleteExplanations > 0) {
        warnings.push(`${incompleteExplanations} question${incompleteExplanations === 1 ? "" : "s"} in this package can still be enriched with full EN / BN / JA per-option explanations before approval.`);
      }
      setPackageWarnings(warnings);
      const assetCount = normalized.reduce((count, question) => count + question.assets.length, 0);
      const listeningCount = standaloneListeningFiles(selected, normalized).length;
      const sections = new Map<string, number>();
      normalized.forEach((question) => sections.set(question.test_section_code, (sections.get(question.test_section_code) ?? 0) + 1));
      setDetails(`${[...sections].map(([name, count]) => `${name}: ${count}`).join(" · ")} · ${assetCount} question media · ${listeningCount} complete listening recording${listeningCount === 1 ? "" : "s"} · ${selected.length} selected files`);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not read this import folder.");
      event.target.value = "";
    }
  }

  async function importSet() {
    const supabase = createSupabaseBrowserClient();
    if (!supabase) return setError("Supabase is not configured in this browser session.");
    setBusy(true); setError(""); setMessage("");
    const { data: userResult, error: userError } = await supabase.auth.getUser();
    if (userError || !userResult.user) { setBusy(false); return setError("Sign in again before importing questions."); }

    const uploadedPaths: string[] = [];
    let setSaved = false;
    try {
      if (setTitle.trim().length < 2 || setTitle.trim().length > 160) throw new Error("Enter a set name between 2 and 160 characters.");
      for (const question of questions) for (const asset of question.assets) {
        const file = fileForReference(files, asset.file);
        const type = mediaType(file);
        if (!type || !allowedTypes.has(type)) throw new Error(`“${file.name}” is not supported question audio or image media.`);
        if (file.size < 1 || file.size > maxAssetBytes) throw new Error(`“${file.name}” must be no larger than 50 MB.`);
      }
      const listeningFiles = standaloneListeningFiles(files, questions);
      for (const file of listeningFiles) {
        if (file.size < 1 || file.size > 100 * 1024 * 1024) throw new Error(`Complete listening audio “${file.name}” must be no larger than 100 MB.`);
      }
      const listeningDurations = await Promise.all(listeningFiles.map(audioDuration));

      const batchId = createClientUuid();
      const attachments: { question_index: number; storage_path: string; media_type: string; purpose: string; duration_seconds: number | null; file_name: string; file_size_bytes: number }[] = [];

      for (const [questionIndex, question] of questions.entries()) for (const asset of question.assets) {
        const file = fileForReference(files, asset.file);
        const type = mediaType(file);
        const safeName = file.name.normalize("NFKD").replace(/[^a-zA-Z0-9._-]+/g, "-").slice(-100) || "media";
        const storagePath = `${userResult.user.id}/imports/${batchId}/${createClientUuid()}-${safeName}`;
        const { error: uploadError } = await supabase.storage.from("jlpt-question-assets").upload(storagePath, file, { contentType: type, cacheControl: "3600", upsert: false });
        if (uploadError) throw new Error(`Upload failed for “${file.name}”: ${uploadError.message}`);
        uploadedPaths.push(storagePath);
        attachments.push({ question_index: questionIndex + 1, storage_path: storagePath, media_type: type, purpose: asset.purpose, duration_seconds: null, file_name: file.name, file_size_bytes: file.size });
      }

      const questionPayload = questions.map((question) => {
        const { assets, ...payload } = question;
        void assets;
        return payload;
      });
      const level = questions[0]?.level;
      if (!level || questions.some((question) => question.level !== level)) throw new Error("One question set must contain questions from a single JLPT level.");
      const authoringNotes = packageWarnings.length ? packageWarnings.join(" ") : "Imported as editable drafts. Check the question text, answers, provenance and required media before review.";
      const { data, error: importError } = await supabase.rpc("create_question_set_with_questions", {
        p_title: setTitle.trim(),
        p_level: level,
        p_source_packet_id: null,
        p_authoring_notes: authoringNotes,
        p_questions: questionPayload,
        p_assets: attachments,
        p_is_qa_fixture: false,
      });
      if (importError || !data || typeof data !== "object") throw importError ?? new Error("The question set could not be saved.");
      setSaved = true;
      const result = data as { set_id?: string; question_count?: number; asset_count?: number };
      if (!result.set_id) throw new Error("The database did not return the new question set ID.");
      setCreatedSetId(result.set_id);
      setQuestions([]); setFiles([]); setFileName(""); setDetails("");
      if (folderInput.current) folderInput.current.value = "";
      const audioFailures: string[] = [];
      for (const [index, file] of listeningFiles.entries()) {
        const type = mediaType(file);
        const safeName = file.name.normalize("NFKD").replace(/[^a-zA-Z0-9._-]+/g, "-").slice(-120) || "listening-audio";
        const storagePath = `${userResult.user.id}/exam-audio/${result.set_id}/${createClientUuid()}-${safeName}`;
        const { error: uploadError } = await supabase.storage.from("jlpt-question-assets").upload(storagePath, file, { contentType: type, cacheControl: "3600", upsert: false });
        if (uploadError) {
          audioFailures.push(`${file.name}: ${uploadError.message}`);
          continue;
        }
        const { data: assetId, error: registerError } = await supabase.rpc("register_exam_section_audio_asset", {
          p_storage_path: storagePath,
          p_media_type: type,
          p_file_name: file.name,
          p_file_size_bytes: file.size,
          p_duration_seconds: listeningDurations[index],
        });
        if (registerError || typeof assetId !== "string") {
          await supabase.storage.from("jlpt-question-assets").remove([storagePath]);
          audioFailures.push(`${file.name}: ${messageFromError(registerError, "Could not register the recording.")}`);
          continue;
        }
        const { error: submitError } = await supabase.rpc("submit_content_asset_for_review", { p_asset_id: assetId });
        if (submitError) audioFailures.push(`${file.name}: uploaded, but could not submit for review — ${submitError.message}`);
      }
      const audioSummary = listeningFiles.length
        ? `${listeningFiles.length - audioFailures.length} of ${listeningFiles.length} complete listening recordings uploaded and submitted for review.`
        : "No separate listening recording was included.";
      setMessage(`${result.question_count ?? questions.length} questions and ${result.asset_count ?? attachments.length} question media files saved in “${setTitle.trim()}”. ${audioSummary}`);
      if (audioFailures.length) {
        setError(`The question set was saved, but some listening audio needs attention. In the set's Full listening recordings section, upload a missing file or submit a saved draft: ${audioFailures.join(" · ")}`);
      } else {
        router.refresh();
        router.push(`/admin/question-sets/${result.set_id}`);
      }
    } catch (cause) {
      if (!setSaved && uploadedPaths.length) await supabase.storage.from("jlpt-question-assets").remove(uploadedPaths);
      setError(messageFromError(cause, "Could not complete this question-set upload."));
    } finally {
      setBusy(false);
    }
  }

  return <div className="question-batch-import">
    <p className="workflow-note">Upload one JSON manifest, a ZIP, or a folder of section JSON files with their image and audio assets. Uploading confirms you have permission to use the material; questions still go through the normal content review before exam use.</p>
    {error ? <p className="form-message form-message--error" role="alert">{error}</p> : null}
    {message ? <p className="form-message form-message--success" role="status">{message}</p> : null}
    {createdSetId ? <p className="question-set-import-success"><Link className="text-link" href={`/admin/question-sets/${createdSetId}`}>Open the uploaded set</Link></p> : null}
    <label>Set name<input value={setTitle} onChange={(event) => setSetTitle(event.target.value)} minLength={2} maxLength={160} placeholder="N5 Mock Exam 001" /></label>
    <label>Structured question file or ZIP<input type="file" accept="application/json,.json,.csv,text/csv,.xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,.zip,application/zip" onChange={(event) => void loadFiles(event)} /></label>
    <label>Or choose a question folder with media<input ref={folderInput} type="file" multiple accept="application/json,.json,.csv,.xlsx,audio/*,image/jpeg,image/png,image/webp" onChange={(event) => void loadFiles(event)} /></label>
    <p className="field-hint">JSON, ZIP and folder packages can include <code>manifest.json</code>, referenced question media and complete listening recordings. Multi-file packages with Vocabulary, Grammar, Reading, Listening, Answer_Key and Explanations JSON files are combined automatically. PDFs stay private in the source library and are not converted into question text. Maximum 100 questions, 50 MB per question media file and 100 MB per listening recording.</p>
    {packageWarnings.map((warning) => <p className="inline-notice" role="status" key={warning}>{warning}</p>)}
    {questions.length ? <div className="question-batch-import__preview"><div><strong>{setTitle || fileName}</strong><span>{questions.length} questions · {details}</span></div><ul>{[...new Map(questions.map((question) => [question.test_section_code, question])).values()].map((question) => <li key={question.test_section_code}>{question.level} · {question.test_section_code} · {questions.filter((item) => item.test_section_code === question.test_section_code).length} questions</li>)}</ul><button className="btn btn--primary" type="button" disabled={busy} onClick={() => void importSet()}>{busy ? "Uploading set…" : `Upload ${questions.length} question${questions.length === 1 ? "" : "s"} as one set`}</button></div> : null}
  </div>;
}

function normalizedTitle(fileName: string) {
  return fileName.replace(/\.[^.]+$/, "").replaceAll(/[_-]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 160) || "Imported question set";
}
