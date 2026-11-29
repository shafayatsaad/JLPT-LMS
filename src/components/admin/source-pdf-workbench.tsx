"use client";

import { useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import JSZip from "jszip";

type Viewport = { width: number; height: number };
type PdfPage = {
  getViewport(options: { scale: number }): Viewport;
  getTextContent(): Promise<{ items: unknown[] }>;
  render(options: { canvas: HTMLCanvasElement; canvasContext: CanvasRenderingContext2D; viewport: Viewport }): { promise: Promise<void> };
};
type PdfDocument = { numPages: number; getPage(pageNumber: number): Promise<PdfPage>; destroy(): Promise<void> };
type PdfLibrary = { GlobalWorkerOptions: { workerSrc: string }; getDocument(options: { data: ArrayBuffer }): { promise: Promise<PdfDocument> } };
type SourcePacket = { id: string; title: string; level: string; releaseLabel: string; pdfName: string; rightsStatus: string; rightsNotes: string; pdfFiles?: { fileName: string; url: string }[] };
type DraftQuestion = {
  pageStart: number;
  pageEnd: number;
  prompt: string;
  choices: string[];
  correctChoice: number;
  explanation: string;
  section: string;
  category: string;
  itemType: string;
  tags: string;
  crop: File | null;
};
type SavedQuestion = DraftQuestion & { key: string };

const supportedSections = ["vocabulary", "grammar-reading", "listening"];
const questionTypes = [
  "kanji-reading", "orthography", "contextual-expressions", "paraphrases", "usage",
  "sentential-grammar-form", "sentence-composition", "text-grammar", "short-passages",
  "mid-size-passages", "information-retrieval", "task-based-comprehension", "key-points",
  "verbal-expressions", "quick-response",
];
function categoriesFor(level: string, section: string) {
  if (section === "listening") return ["listening"];
  if (level === "N4" || level === "N5") return ["language-knowledge-reading"];
  if (section === "vocabulary") return ["language-knowledge"];
  return ["language-knowledge", "reading"];
}

function emptyQuestion(section = "vocabulary"): DraftQuestion {
  return { pageStart: 1, pageEnd: 1, prompt: "", choices: ["", "", "", ""], correctChoice: -1, explanation: "", section, category: "language-knowledge-reading", itemType: "kanji-reading", tags: "n5-vocabulary", crop: null };
}

function safeName(value: string) {
  return value.normalize("NFKD").replace(/[^a-zA-Z0-9._-]+/g, "-").replace(/^-+|-+$/g, "").slice(-100) || "source";
}

export function SourcePdfWorkbench({ packet, pdfUrl }: { packet: SourcePacket; pdfUrl: string }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const pdfBytesRef = useRef<ArrayBuffer | null>(null);
  const pointerStartRef = useRef<{ x: number; y: number } | null>(null);
  const [open, setOpen] = useState(false);
  const [selectedPdf, setSelectedPdf] = useState({ fileName: packet.pdfName, url: pdfUrl });
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [pages, setPages] = useState<{ number: number; text: string; thumbnail: string }[]>([]);
  const [pageNumber, setPageNumber] = useState(1);
  const [pageText, setPageText] = useState("");
  const [ocrBusy, setOcrBusy] = useState(false);
  const [ocrNotice, setOcrNotice] = useState("");
  const [cropPreview, setCropPreview] = useState("");
  const [cropFile, setCropFile] = useState<File | null>(null);
  const [questions, setQuestions] = useState<SavedQuestion[]>([]);
  const [question, setQuestion] = useState<DraftQuestion>(() => emptyQuestion());
  const [downloadUrl, setDownloadUrl] = useState("");
  const [buildingZip, setBuildingZip] = useState(false);
  const [zipMessage, setZipMessage] = useState("");

  const currentPage = useMemo(() => pages.find((page) => page.number === pageNumber), [pages, pageNumber]);
  const cropRectangle = cropPreview && !cropPreview.startsWith("blob:") ? JSON.parse(cropPreview) as { x: number; y: number; width: number; height: number } : null;

  useEffect(() => {
    if (!open || pages.length) return;
    let active = true;
    async function inspectPdf() {
      setLoading(true); setError("");
      let document: PdfDocument | null = null;
      try {
        const response = await fetch(selectedPdf.url, { cache: "no-store" });
        if (!response.ok) throw new Error("The private PDF link expired or could not be loaded. Close this panel and reopen it to request a fresh link.");
        const bytes = await response.arrayBuffer();
        pdfBytesRef.current = bytes;
        const pdfjs = await import("pdfjs-dist") as unknown as PdfLibrary;
        pdfjs.GlobalWorkerOptions.workerSrc = "/pdf.worker.min.mjs";
        document = await pdfjs.getDocument({ data: bytes.slice(0) }).promise;
        if (document.numPages > 240) throw new Error("This workbench supports up to 240 pages per source PDF. Split a very large scan into smaller source packets first.");
        const pageRows: { number: number; text: string; thumbnail: string }[] = [];
        for (let number = 1; number <= document.numPages; number++) {
          const page = await document.getPage(number);
          const textContent = await page.getTextContent();
          const text = textContent.items.map((item) => item && typeof item === "object" && "str" in item ? String((item as { str: unknown }).str) : "").join(" ").replace(/\s+/g, " ").trim();
          const viewport = page.getViewport({ scale: Math.min(0.27, 240 / page.getViewport({ scale: 1 }).width) });
          const thumbnailCanvas = window.document.createElement("canvas");
          thumbnailCanvas.width = Math.ceil(viewport.width); thumbnailCanvas.height = Math.ceil(viewport.height);
          const context = thumbnailCanvas.getContext("2d");
          if (!context) throw new Error("This browser could not create the PDF page preview.");
          await page.render({ canvas: thumbnailCanvas, canvasContext: context, viewport }).promise;
          pageRows.push({ number, text, thumbnail: thumbnailCanvas.toDataURL("image/jpeg", 0.7) });
        }
        if (active) {
          setLoading(false);
          setPages(pageRows); setPageNumber(1); setPageText(pageRows[0]?.text ?? "");
          setQuestion((current) => ({ ...current, pageStart: 1, pageEnd: 1, section: current.section || "vocabulary" }));
        }
      } catch (cause) {
        if (active) setError(cause instanceof Error ? cause.message : "The PDF could not be inspected.");
      } finally {
        await document?.destroy().catch(() => undefined);
        if (active) setLoading(false);
      }
    }
    void inspectPdf();
    return () => { active = false; };
  }, [open, pages.length, selectedPdf.url]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !open || !pages.length) return;
    const renderCanvas = canvas;
    let active = true;
    async function renderPage() {
      try {
        const pdfjs = await import("pdfjs-dist") as unknown as PdfLibrary;
        pdfjs.GlobalWorkerOptions.workerSrc = "/pdf.worker.min.mjs";
        let bytes = pdfBytesRef.current;
        if (!bytes) {
          const response = await fetch(selectedPdf.url, { cache: "no-store" });
          if (!response.ok) throw new Error("The private PDF link expired. Close and reopen the workbench to continue.");
          bytes = await response.arrayBuffer();
          pdfBytesRef.current = bytes;
        }
        const document = await pdfjs.getDocument({ data: bytes.slice(0) }).promise;
        const page = await document.getPage(pageNumber);
        const base = page.getViewport({ scale: 1 });
        const viewport = page.getViewport({ scale: Math.min(1.25, 1160 / base.width) });
        renderCanvas.width = Math.ceil(viewport.width); renderCanvas.height = Math.ceil(viewport.height);
        const context = renderCanvas.getContext("2d");
        if (!context) throw new Error("This browser could not draw the selected page.");
        await page.render({ canvas: renderCanvas, canvasContext: context, viewport }).promise;
        if (active) setPageText(currentPage?.text ?? "");
        await document.destroy();
      } catch (cause) {
        if (active) setError(cause instanceof Error ? cause.message : "The selected PDF page could not be rendered.");
      }
    }
    void renderPage();
    return () => { active = false; };
  }, [open, pages.length, pageNumber, selectedPdf.url, currentPage?.text]);

  function selectPage(number: number) {
    setPageNumber(number); setCropFile(null); setCropPreview(""); setOcrNotice("");
    setQuestion((current) => ({ ...current, pageStart: Math.min(current.pageStart, number), pageEnd: Math.max(current.pageEnd, number) }));
  }

  function pointFromEvent(event: ReactPointerEvent<HTMLCanvasElement>) {
    const rect = event.currentTarget.getBoundingClientRect();
    return { x: Math.max(0, Math.min(event.clientX - rect.left, rect.width)), y: Math.max(0, Math.min(event.clientY - rect.top, rect.height)) };
  }

  function cropFromCanvas() {
    const canvas = canvasRef.current;
    if (!canvas || !cropPreview) return;
    const selection = JSON.parse(cropPreview) as { x: number; y: number; width: number; height: number };
    const bounds = canvas.getBoundingClientRect();
    const scaleX = canvas.width / bounds.width; const scaleY = canvas.height / bounds.height;
    const left = Math.round(selection.x * scaleX); const top = Math.round(selection.y * scaleY);
    const width = Math.round(selection.width * scaleX); const height = Math.round(selection.height * scaleY);
    if (width < 20 || height < 20) { setError("Select a larger image region before adding a crop."); return; }
    const output = window.document.createElement("canvas"); output.width = width; output.height = height;
    const context = output.getContext("2d");
    if (!context) { setError("This browser could not prepare the selected crop."); return; }
    context.drawImage(canvas, left, top, width, height, 0, 0, width, height);
    output.toBlob((blob) => {
      if (!blob) return setError("The selected crop could not be encoded.");
      setCropFile(new File([blob], `page-${pageNumber}-crop.png`, { type: "image/png" }));
      setCropPreview(URL.createObjectURL(blob)); setError("");
    }, "image/png");
  }

  async function runOcr() {
    const canvas = canvasRef.current;
    if (!canvas) return;
    setOcrBusy(true); setError(""); setOcrNotice("");
    try {
      const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"));
      if (!blob) throw new Error("Could not capture the page preview for OCR.");
      const formData = new FormData(); formData.set("image", blob, `page-${pageNumber}.png`);
      const response = await fetch("/api/admin/content/ocr", { method: "POST", body: formData, cache: "no-store" });
      const result = await response.json() as { text?: string; error?: string; requiresHumanCorrection?: boolean };
      if (!response.ok) throw new Error(result.error ?? "Local OCR failed.");
      setPageText(result.text ?? ""); setOcrNotice("OCR is a starting draft only. Correct the text and confirm question boundaries, choices, and answer key yourself.");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Local OCR failed.");
    } finally { setOcrBusy(false); }
  }

  function addQuestion() {
    setError(""); setZipMessage("");
    if (!question.prompt.trim() || question.choices.some((choice) => !choice.trim()) || !question.explanation.trim()) {
      setError("Enter the visible question, all four choices, and a separate explanation before adding this draft."); return;
    }
    if (question.correctChoice < 0 || question.correctChoice > 3) {
      setError("Confirm the correct answer explicitly. OCR and source text never choose an answer for you."); return;
    }
    if (question.pageStart < 1 || question.pageEnd < question.pageStart || question.pageEnd > Math.max(1, pages.length)) {
      setError("Set a valid inclusive source page range."); return;
    }
    const tags = question.tags.split(",").map((tag) => tag.trim().toLowerCase());
    if (tags.length < 1 || tags.length > 8 || tags.some((tag) => !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(tag))) {
      setError("Use one to eight lowercase skill tags separated by commas."); return;
    }
    setQuestions((current) => [...current, { ...question, tags: tags.join(", "), crop: cropFile, key: crypto.randomUUID() }]);
    setQuestion(emptyQuestion(question.section)); setCropFile(null); setCropPreview("");
    setZipMessage("Question added to the package preview. Review it below; the answer key still requires human confirmation.");
  }

  async function buildPackage() {
    if (!questions.length) return setError("Add at least one complete question before building the package.");
    setBuildingZip(true); setError(""); setZipMessage("");
    try {
      const zip = new JSZip();
      const rightsType = packet.rightsStatus === "licensed" || packet.rightsStatus === "permission_granted" || packet.rightsStatus === "public_domain" ? packet.rightsStatus : "unconfirmed_reference";
      const rows = questions.map((item, index) => {
        const number = String(index + 1).padStart(2, "0");
        const optionIds = ["A", "B", "C", "D"];
        const assets = item.crop ? [{ file: `media/question-${number}-crop.png`, purpose: "stimulus_image", media_type: "image/png" }] : [];
        if (item.crop) zip.file(`media/question-${number}-crop.png`, item.crop);
        return {
          content_key: item.key,
          revision: 1,
          level: packet.level,
          test_section_code: item.section,
          score_category_code: item.category,
          item_type_code: item.itemType,
          difficulty_estimate: null,
          source_page_range: { start: item.pageStart, end: item.pageEnd },
          prompt: [{ type: "text", text: item.prompt.trim() }],
          options: item.choices.map((choice, choiceIndex) => ({ id: optionIds[choiceIndex], content: [{ type: "text", text: choice.trim() }] })),
          tags: item.tags.split(",").map((tag) => tag.trim()),
          answer_key: { correct_option_id: optionIds[item.correctChoice], explanation: { en: item.explanation.trim() }, distractor_rationales: {} },
          source_type: rightsType,
          source_reference: `${packet.title} · ${packet.releaseLabel} · ${selectedPdf.fileName} · pages ${item.pageStart}-${item.pageEnd}`,
          rights_notes: `${packet.rightsStatus}: ${packet.rightsNotes}`,
          assets,
        };
      });
      zip.file("manifest.json", JSON.stringify({ schema_version: 1, source_packet_id: packet.id, questions: rows }, null, 2));
      zip.file("source-record.json", JSON.stringify({
        source_packet_id: packet.id,
        title: packet.title,
        release: packet.releaseLabel,
        level: packet.level,
        source_pdf: selectedPdf.fileName,
        rights_status: packet.rightsStatus,
        rights_notes: packet.rightsNotes,
        extraction_method: "Staff-entered with optional page OCR and staff-created crop; no answer was inferred.",
        questions: questions.map((item, index) => ({ item: index + 1, pages: [item.pageStart, item.pageEnd], section: item.section })),
      }, null, 2));
      const blob = await zip.generateAsync({ type: "blob", compression: "DEFLATE", compressionOptions: { level: 6 } });
      if (downloadUrl) URL.revokeObjectURL(downloadUrl);
      const nextUrl = URL.createObjectURL(blob); setDownloadUrl(nextUrl);
      setZipMessage(`Ready: ${questions.length} draft question${questions.length === 1 ? "" : "s"} plus source references${questions.some((item) => item.crop) ? " and extracted image crops" : ""}. Import this ZIP from Question Sets → Upload set.`);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "The question package could not be built.");
    } finally { setBuildingZip(false); }
  }

  useEffect(() => () => { if (downloadUrl) URL.revokeObjectURL(downloadUrl); if (cropPreview.startsWith("blob:")) URL.revokeObjectURL(cropPreview); }, [downloadUrl, cropPreview]);

  return <section className="source-pdf-workbench">
    <button className="btn btn--secondary" type="button" aria-expanded={open} onClick={() => setOpen((value) => !value)}>{open ? "Close PDF question workbench" : "Inspect PDF & build question package"}</button>
    {open ? <div className="source-pdf-workbench__body">
      <div className="source-pdf-workbench__intro"><div><strong>Private paper-to-draft workflow</strong><p>Inspect pages, correct any OCR text, identify question ranges, capture a relevant image crop, confirm the answer manually, then build a ZIP that the existing importer can validate.</p></div><span className="status-chip status-chip--muted">{packet.level} · {packet.rightsStatus.replaceAll("_", " ")}</span></div>
      {packet.pdfFiles && packet.pdfFiles.length > 1 ? <label className="source-pdf-select">Source PDF<select value={selectedPdf.url} onChange={(event) => { const file = packet.pdfFiles?.find((item) => item.url === event.target.value); if (file) { setSelectedPdf(file); setPages([]); setPageNumber(1); setPageText(""); setError(""); pdfBytesRef.current = null; } }}><option value={selectedPdf.url}>{selectedPdf.fileName}</option>{packet.pdfFiles.filter((file) => file.url !== selectedPdf.url).map((file) => <option key={file.url} value={file.url}>{file.fileName}</option>)}</select></label> : null}
      {loading ? <p role="status" className="section-note">Rendering private source pages locally… Large scans may take a moment.</p> : null}
      {error ? <p role="alert" className="form-message form-message--error">{error}</p> : null}
      {pages.length ? <>
        <div className="source-pdf-workbench__layout">
          <aside className="source-pdf-thumbnails" aria-label="PDF pages">
            {pages.map((page) => <button key={page.number} type="button" className={page.number === pageNumber ? "source-pdf-thumbnail is-active" : "source-pdf-thumbnail"} aria-current={page.number === pageNumber ? "page" : undefined} onClick={() => selectPage(page.number)}><img src={page.thumbnail} alt={`Source page ${page.number}`} /><span>Page {page.number}</span>{page.text ? <small>Selectable text</small> : <small>Scanned image</small>}</button>)}
          </aside>
          <div className="source-pdf-inspector">
            <div className="source-pdf-inspector__toolbar"><button className="btn btn--secondary" type="button" disabled={pageNumber <= 1} onClick={() => selectPage(pageNumber - 1)}>Previous</button><span>Page {pageNumber} of {pages.length}</span><button className="btn btn--secondary" type="button" disabled={pageNumber >= pages.length} onClick={() => selectPage(pageNumber + 1)}>Next</button><button className="btn btn--secondary" type="button" disabled={ocrBusy} onClick={() => void runOcr()}>{ocrBusy ? "Reading page…" : "Run local Japanese + English OCR"}</button></div>
            <div className="source-pdf-page-wrap"><canvas ref={canvasRef} aria-label={`PDF page ${pageNumber}; drag to select a crop`} onPointerDown={(event) => { pointerStartRef.current = pointFromEvent(event); event.currentTarget.setPointerCapture(event.pointerId); }} onPointerUp={(event) => { const start = pointerStartRef.current; pointerStartRef.current = null; if (!start) return; const end = pointFromEvent(event); const rectangle = { x: Math.min(start.x, end.x), y: Math.min(start.y, end.y), width: Math.abs(start.x - end.x), height: Math.abs(start.y - end.y) }; setCropPreview(JSON.stringify(rectangle)); setCropFile(null); }} />{cropRectangle ? <div className="source-pdf-crop-selection" style={{ left: `${cropRectangle.x}px`, top: `${cropRectangle.y}px`, width: `${cropRectangle.width}px`, height: `${cropRectangle.height}px` }} aria-hidden="true" /> : null}</div>
            <div className="source-pdf-inspector__toolbar"><button className="btn btn--secondary" type="button" disabled={!cropPreview || cropPreview.startsWith("blob:")} onClick={cropFromCanvas}>Use selected crop as question image</button>{cropFile ? <span role="status">Crop ready: {cropFile.name} ({Math.ceil(cropFile.size / 1024)} KB)</span> : <span className="field-hint">Drag over a map, picture, notice, or diagram to crop it.</span>}</div>
            {cropPreview.startsWith("blob:") ? <figure className="source-pdf-crop-preview"><img src={cropPreview} alt="Selected question image crop" /><figcaption>Selected crop included in the next question you add.</figcaption></figure> : null}
            <label className="source-pdf-ocr-text">Page text · correct before using<textarea rows={5} value={pageText} onChange={(event) => setPageText(event.target.value)} placeholder="Embedded PDF text appears here. For a scanned page, run local OCR or type the source text." /></label>
            <button className="btn btn--secondary" type="button" disabled={!pageText.trim()} onClick={() => setQuestion((current) => ({ ...current, prompt: current.prompt ? `${current.prompt}\n${pageText.trim()}` : pageText.trim(), pageStart: Math.min(current.pageStart, pageNumber), pageEnd: Math.max(current.pageEnd, pageNumber) }))}>Use corrected page text in question</button>
            {ocrNotice ? <p className="workflow-note" role="status">{ocrNotice}</p> : null}
          </div>
        </div>

        <details className="source-pdf-question-builder" open>
          <summary>Question draft details · answer key is staff-confirmed</summary>
          <div className="source-pdf-question-builder__grid">
            <label>Source pages<input type="number" min="1" max={pages.length} value={question.pageStart} onChange={(event) => setQuestion((current) => ({ ...current, pageStart: Number(event.target.value) }))} /></label>
            <label>Through page<input type="number" min={question.pageStart} max={pages.length} value={question.pageEnd} onChange={(event) => setQuestion((current) => ({ ...current, pageEnd: Number(event.target.value) }))} /></label>
            <label>JLPT section<select value={question.section} onChange={(event) => { const section = event.target.value; setQuestion((current) => ({ ...current, section, category: categoriesFor(packet.level, section)[0] })); }}>{supportedSections.map((section) => <option key={section} value={section}>{section.replaceAll("-", " ")}</option>)}</select></label>
            <label>Score category<select value={question.category} onChange={(event) => setQuestion((current) => ({ ...current, category: event.target.value }))}>{categoriesFor(packet.level, question.section).map((category) => <option key={category}>{category}</option>)}</select></label>
            <label>Question type<select value={question.itemType} onChange={(event) => setQuestion((current) => ({ ...current, itemType: event.target.value }))}>{questionTypes.map((type) => <option key={type} value={type}>{type.replaceAll("-", " ")}</option>)}</select></label>
            <label>Skill tags<input value={question.tags} onChange={(event) => setQuestion((current) => ({ ...current, tags: event.target.value }))} placeholder="n5-vocabulary, kanji-reading" /></label>
            <label className="source-pdf-question-builder__wide">Question as it should appear in the exam<textarea rows={3} value={question.prompt} onChange={(event) => setQuestion((current) => ({ ...current, prompt: event.target.value }))} placeholder="Correct the source transcription and preserve blanks/line breaks as needed." /></label>
          </div>
          <article className="source-question-paper-preview" lang="ja"><span>Candidate view preview · {packet.level}</span><p>{question.prompt || "The exam question will appear here after you enter the corrected source text."}</p><ol type="A">{question.choices.map((choice, index) => <li key={index}>{choice || `Choice ${String.fromCharCode(65 + index)}`}</li>)}</ol></article>
          <fieldset className="source-pdf-answer-key"><legend>Answer key · choose the correct answer yourself</legend>{question.choices.map((choice, index) => <label key={index} className="source-pdf-answer-key__row"><input type="radio" name={`answer-${packet.id}`} checked={question.correctChoice === index} onChange={() => setQuestion((current) => ({ ...current, correctChoice: index }))} aria-label={`Choice ${String.fromCharCode(65 + index)} is correct`} /><span>{String.fromCharCode(65 + index)}</span><input value={choice} onChange={(event) => setQuestion((current) => ({ ...current, choices: current.choices.map((value, choiceIndex) => choiceIndex === index ? event.target.value : value) }))} aria-label={`Choice ${String.fromCharCode(65 + index)} text`} placeholder={`Choice ${String.fromCharCode(65 + index)}`} /></label>)}</fieldset>
          <label className="source-pdf-ocr-text">Explanation and rationale<textarea rows={2} value={question.explanation} onChange={(event) => setQuestion((current) => ({ ...current, explanation: event.target.value }))} placeholder="A separate learner-facing explanation; required before saving." /></label>
          {cropFile ? <p className="field-hint">This question will include the image crop {cropFile.name}.</p> : null}
          <button className="btn btn--secondary" type="button" onClick={addQuestion}>Add confirmed question to package</button>
        </details>
      </> : !loading && !error ? <p className="section-note">Open the workbench to render this PDF into page thumbnails.</p> : null}

      {questions.length ? <div className="source-pdf-package-list"><div className="source-pdf-package-list__heading"><div><h3>Package preview</h3><p>{questions.length} question{questions.length === 1 ? "" : "s"} · {questions.filter((item) => item.crop).length} image crop{questions.filter((item) => item.crop).length === 1 ? "" : "s"}</p></div><button className="btn btn--primary" type="button" disabled={buildingZip} onClick={() => void buildPackage()}>{buildingZip ? "Building ZIP…" : "Build re-importable ZIP"}</button></div>
        <ol>{questions.map((item, index) => <li key={item.key}><div><strong>{index + 1}. Pages {item.pageStart}–{item.pageEnd} · {item.section}</strong><p lang="ja">{item.prompt}</p><small>Confirmed answer: {String.fromCharCode(65 + item.correctChoice)} · {item.crop ? `Image: ${item.crop.name}` : "No image"}</small></div><button className="text-link" type="button" onClick={() => setQuestions((current) => current.filter((saved) => saved.key !== item.key))}>Remove</button></li>)}</ol>
        {error ? <p role="alert" className="form-message form-message--error">{error}</p> : null}{zipMessage ? <p role="status" className="form-message form-message--success">{zipMessage}</p> : null}
        {downloadUrl ? <a className="btn btn--secondary" href={downloadUrl} download={`${safeName(packet.releaseLabel)}-${safeName(packet.level)}-questions.zip`}>Download generated question ZIP</a> : null}
      </div> : null}
    </div> : null}
  </section>;
}
