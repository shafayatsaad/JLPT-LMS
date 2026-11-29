"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { Check, Headphones, Play, RefreshCw } from "lucide-react";

export type ListeningCue = {
  start_ms: number;
  end_ms: number;
  label?: string;
  target_type?: "instruction" | "group" | "question" | "image";
  form_item_id?: string;
};

export type ListeningStatus = "not_started" | "started" | "interrupted" | "failed" | "completed";

export type ContinuousAudioLabels = {
  title: string;
  preparing: string;
  ready: string;
  playing: string;
  start: string;
  recovery: string;
  loadingError: string;
  noRecovery: string;
  interrupted: string;
  buffering: string;
  completed: string;
  retryCompletion: string;
  nowPlaying: string;
  invalidFile: string;
};

function formatDuration(seconds: number) {
  const safe = Math.max(0, Math.floor(seconds));
  const hours = Math.floor(safe / 3600);
  const minutes = Math.floor((safe % 3600) / 60).toString().padStart(2, "0");
  const remainder = (safe % 60).toString().padStart(2, "0");
  return hours ? `${hours.toString().padStart(2, "0")}:${minutes}:${remainder}` : `${minutes}:${remainder}`;
}

export function ContinuousAudioPlayer({
  src,
  fileName,
  durationSeconds,
  cues,
  recoveryPolicy,
  initialStatus,
  recoveryCount = 0,
  resumePositionMs = 0,
  labels,
  onStart,
  onRefresh,
  onComplete,
  onEvent,
  onCueChange,
  preview = false,
  autoStart = false,
}: {
  src: string;
  fileName: string;
  durationSeconds: number | null;
  cues: ListeningCue[];
  recoveryPolicy: "no_replay" | "one_recovery";
  initialStatus: ListeningStatus;
  recoveryCount?: number;
  resumePositionMs?: number;
  labels: ContinuousAudioLabels;
  onStart?: (recovery: boolean, positionMs?: number) => Promise<boolean>;
  onRefresh?: () => Promise<string | null>;
  onComplete?: (positionMs: number) => Promise<boolean | void>;
  onEvent?: (event: "interrupted" | "failed" | "buffering" | "progress" | "page_unload" | "visibility_lost" | "visibility_restored" | "section_timed_out", positionMs: number) => void | Promise<void>;
  onCueChange?: (cue: ListeningCue | null) => void;
  preview?: boolean;
  autoStart?: boolean;
}) {
  const audioRef = useRef<HTMLAudioElement>(null);
  const lastPositionRef = useRef(0);
  const handlingEventRef = useRef(false);
  const eventSaveRef = useRef<Promise<void>>(Promise.resolve());
  const interruptedRef = useRef<() => void>(() => undefined);
  const [ready, setReady] = useState(false);
  const [actualDuration, setActualDuration] = useState<number | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [status, setStatus] = useState<ListeningStatus>(() => initialStatus === "started" ? "interrupted" : initialStatus);
  const [busy, setBusy] = useState(false);
  const [completionBusy, setCompletionBusy] = useState(false);
  const [completionPending, setCompletionPending] = useState(false);
  const [buffering, setBuffering] = useState(false);
  const [activeCue, setActiveCue] = useState<ListeningCue | null>(null);
  const [message, setMessage] = useState("");
  const [autoStartBlocked, setAutoStartBlocked] = useState(false);
  const sortedCues = useMemo(() => [...cues].sort((a, b) => a.start_ms - b.start_ms), [cues]);
  const statusRef = useRef(status);
  const onEventRef = useRef(onEvent);
  const onCueChangeRef = useRef(onCueChange);

  useEffect(() => { onEventRef.current = onEvent; }, [onEvent]);
  useEffect(() => { onCueChangeRef.current = onCueChange; }, [onCueChange]);
  useEffect(() => {
    const audio = audioRef.current;
    if (!audio || !src) return;
    audio.preload = "auto";
    audio.load();
    const handleMetadata = () => {
      setActualDuration(Number.isFinite(audio.duration) && audio.duration > 0 ? audio.duration : null);
      if (!Number.isFinite(audio.duration) || audio.duration <= 0) {
        setLoadFailed(true);
        setMessage(labels.invalidFile);
      }
    };
    const handleCanPlay = () => {
      if (audio.readyState >= HTMLMediaElement.HAVE_FUTURE_DATA && Number.isFinite(audio.duration) && audio.duration > 0) {
        setReady(true);
        setLoadFailed(false);
      if (statusRef.current === "not_started") setMessage("");
      }
    };
    const handleError = () => {
      setReady(false);
      setLoadFailed(true);
      if (statusRef.current === "started") {
        statusRef.current = "failed";
        setStatus("failed");
        lastPositionRef.current = Math.floor((audio.currentTime || lastPositionRef.current / 1000) * 1000);
        eventSaveRef.current = Promise.resolve(onEventRef.current?.("failed", lastPositionRef.current)).then(() => undefined).catch(() => undefined);
        setMessage(labels.interrupted);
      } else {
        setMessage(labels.loadingError);
      }
    };
    audio.addEventListener("loadedmetadata", handleMetadata);
    audio.addEventListener("canplay", handleCanPlay);
    audio.addEventListener("error", handleError);
    if (audio.readyState >= HTMLMediaElement.HAVE_FUTURE_DATA) handleCanPlay();
    return () => {
      audio.removeEventListener("loadedmetadata", handleMetadata);
      audio.removeEventListener("canplay", handleCanPlay);
      audio.removeEventListener("error", handleError);
    };
    }, [src, labels.invalidFile, labels.interrupted, labels.loadingError]);

  useEffect(() => {
    function visibilityChanged() {
      if (statusRef.current !== "started") return;
      const event = document.visibilityState === "hidden" ? "visibility_lost" : "visibility_restored";
      onEventRef.current?.(event, Math.floor((audioRef.current?.currentTime ?? 0) * 1000));
    }
    document.addEventListener("visibilitychange", visibilityChanged);
    const pageUnloading = () => {
      if (statusRef.current === "started") onEventRef.current?.("page_unload", lastPositionRef.current);
    };
    window.addEventListener("pagehide", pageUnloading);
    return () => {
      document.removeEventListener("visibilitychange", visibilityChanged);
      window.removeEventListener("pagehide", pageUnloading);
    };
  }, []);

  useEffect(() => {
    if (status !== "started") return;
    const timer = window.setInterval(() => {
      onEventRef.current?.("progress", Math.floor((audioRef.current?.currentTime ?? 0) * 1000));
    }, 30000);
    return () => window.clearInterval(timer);
  }, [status]);

  useEffect(() => {
    if (status !== "started" || !buffering) return;
    const timer = window.setTimeout(() => {
      const audio = audioRef.current;
      if (audio && audio.readyState < HTMLMediaElement.HAVE_FUTURE_DATA && statusRef.current === "started") {
        audio.pause();
        interruptedRef.current();
      }
    }, 10000);
    return () => window.clearTimeout(timer);
  }, [buffering, status]);

  useEffect(() => {
    onCueChangeRef.current?.(activeCue);
  }, [activeCue]);

  function waitForAudioReady(audio: HTMLAudioElement, refreshedSource?: string) {
    if (!refreshedSource && audio.readyState >= HTMLMediaElement.HAVE_FUTURE_DATA) return Promise.resolve();
    return new Promise<void>((resolve, reject) => {
      let timer = 0;
      const cleanup = () => {
        window.clearTimeout(timer);
        audio.removeEventListener("canplay", canPlay);
        audio.removeEventListener("error", loadError);
      };
      const canPlay = () => { cleanup(); resolve(); };
      const loadError = () => { cleanup(); reject(new Error("Audio could not be reloaded")); };
      audio.addEventListener("canplay", canPlay, { once: true });
      audio.addEventListener("error", loadError, { once: true });
      timer = window.setTimeout(() => { cleanup(); reject(new Error("Audio reload timed out")); }, 15000);
      if (refreshedSource) audio.src = refreshedSource;
      audio.load();
    });
  }

  async function start(recovery: boolean, alreadyClaimed = false) {
    const audio = audioRef.current;
    if (!audio || (!ready && !(recovery && loadFailed)) || busy || status === "completed" || (!preview && status === "started")) return;
    setBusy(true);
    setMessage("");
    try {
      if (recovery) await eventSaveRef.current;
      if (recovery && loadFailed) {
        const refreshedSource = await onRefresh?.();
        if (onRefresh && !refreshedSource) throw new Error("Could not refresh the listening audio");
        await waitForAudioReady(audio, refreshedSource ?? undefined);
      }
      const resumePosition = Math.max(lastPositionRef.current, resumePositionMs);
      if (onStart && !alreadyClaimed) {
        let allowed = false;
        try {
          allowed = await onStart(recovery, resumePosition);
        } catch {
          setMessage(labels.loadingError);
          return;
        }
        if (!allowed) {
          statusRef.current = "interrupted";
          setStatus("interrupted");
          setMessage(labels.noRecovery);
          return;
        }
      }
      if (recovery) {
        const durationMs = Number.isFinite(audio.duration) ? Math.floor(audio.duration * 1000) : resumePosition;
        const safePosition = Math.min(resumePosition, Math.max(0, durationMs - 1000));
        audio.currentTime = safePosition / 1000;
        lastPositionRef.current = safePosition;
      }
      audio.playbackRate = 1;
      await audio.play();
      statusRef.current = "started";
      setStatus("started");
      setBuffering(false);
      handlingEventRef.current = false;
    } catch {
      statusRef.current = "failed";
      setStatus("failed");
      if (autoStart) setAutoStartBlocked(true);
      setMessage(labels.interrupted);
      lastPositionRef.current = Math.floor((audio.currentTime || lastPositionRef.current / 1000) * 1000);
      eventSaveRef.current = Promise.resolve(onEventRef.current?.("failed", lastPositionRef.current)).then(() => undefined).catch(() => undefined);
    } finally {
      setBusy(false);
    }
  }

  useEffect(() => {
    if (!autoStart || !ready || status !== "not_started" || busy || loadFailed) return;
    const startTimer = window.setTimeout(() => void start(false), 0);
    return () => window.clearTimeout(startTimer);
    // start() is deliberately invoked once per not-started audio instance.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoStart, ready, status, busy, loadFailed]);

  async function saveCompletion() {
    const audio = audioRef.current;
    if (!audio) return;
    setCompletionBusy(true);
    try {
      const result = await onComplete?.(Math.floor(audio.duration * 1000));
      const saved = result !== false;
      setCompletionPending(!saved);
      setMessage(saved ? labels.completed : labels.retryCompletion);
    } catch {
      setCompletionPending(true);
      setMessage(labels.retryCompletion);
    } finally {
      setCompletionBusy(false);
    }
  }

  async function complete() {
    const audio = audioRef.current;
    if (!audio) return;
    statusRef.current = "completed";
    setStatus("completed");
    setBuffering(false);
    setMessage(labels.completed);
    await saveCompletion();
  }

  function interrupted() {
    const audio = audioRef.current;
    if (!audio || statusRef.current !== "started" || audio.ended || handlingEventRef.current) return;
    handlingEventRef.current = true;
    const position = Math.floor((audio.currentTime || lastPositionRef.current / 1000) * 1000);
    lastPositionRef.current = position;
    statusRef.current = "interrupted";
    setStatus("interrupted");
    setBuffering(false);
    setMessage(labels.interrupted);
    eventSaveRef.current = Promise.resolve(onEventRef.current?.("interrupted", position)).then(() => undefined).catch(() => undefined);
  }

  useEffect(() => { interruptedRef.current = interrupted; });

  function onTimeUpdate() {
    const audio = audioRef.current;
    if (!audio) return;
    const position = Math.floor(audio.currentTime * 1000);
    lastPositionRef.current = position;
    const cue = sortedCues.find((item) => position >= item.start_ms && position < item.end_ms) ?? null;
    setActiveCue((current) => current?.start_ms === cue?.start_ms && current?.form_item_id === cue?.form_item_id ? current : cue);
  }

  function preventSeek() {
    const audio = audioRef.current;
    if (!audio || statusRef.current !== "started") return;
    const position = lastPositionRef.current / 1000;
    if (Math.abs(audio.currentTime - position) > 1.5) {
      audio.currentTime = position;
      statusRef.current = "interrupted";
      eventSaveRef.current = Promise.resolve(onEventRef.current?.("interrupted", lastPositionRef.current)).then(() => undefined).catch(() => undefined);
      setStatus("interrupted");
      setMessage(labels.interrupted);
    }
  }

  const recoveryAvailable = status === "interrupted" || status === "failed";
  // Technical recovery resumes at the last saved position. It is distinct from
  // restarting a completed recording, so the no-replay policy does not block it.
  const canRecover = (recoveryAvailable && (recoveryPolicy === "no_replay" || recoveryCount <= 1)) || autoStartBlocked;
  const buttonDisabled = busy || status === "started" || status === "completed" || (!ready && !loadFailed) || (!preview && recoveryAvailable && !canRecover);
  const playbackDuration = durationSeconds && durationSeconds > 0 ? durationSeconds : actualDuration;

  return <section className={`exam-section-audio ${preview ? "exam-section-audio--preview" : ""}`} aria-label={labels.title}>
    <div className="exam-section-audio__identity"><span className="exam-section-audio__icon"><Headphones size={19} aria-hidden="true" /></span><div><strong>{labels.title}</strong><span>{fileName}{playbackDuration && Number.isFinite(playbackDuration) ? ` · ${formatDuration(playbackDuration)}` : ""}</span></div></div>
    <div className="exam-section-audio__controls">
      {status === "completed" ? <span className="exam-section-audio__state"><Check size={15} aria-hidden="true" />{labels.completed}</span>
        : status === "started" ? <span className="exam-section-audio__state" aria-live="polite">{buffering ? labels.buffering : labels.playing}</span>
          : status === "interrupted" || status === "failed" ? <span className="exam-section-audio__state" role="status">{message || labels.interrupted}</span>
            : !ready ? <span className="exam-section-audio__state" role="status">{loadFailed ? labels.loadingError : labels.preparing}</span>
              : <span className="exam-section-audio__state">{labels.ready}</span>}
      {status === "completed" ? completionPending && onComplete ? <button type="button" className="exam-audio-start" disabled={completionBusy} onClick={() => void saveCompletion()}><RefreshCw size={15} aria-hidden="true" />{completionBusy ? labels.preparing : labels.retryCompletion}</button> : null : autoStartBlocked && status === "failed" ? <button type="button" className="exam-audio-start" disabled={buttonDisabled} onClick={() => { setAutoStartBlocked(false); void start(false, true); }}><Play size={15} aria-hidden="true" />{labels.start}</button> : canRecover ? <button type="button" className="exam-audio-start" disabled={buttonDisabled} onClick={() => void start(true)}><RefreshCw size={15} aria-hidden="true" />{labels.recovery}</button>
        : status === "started" || (recoveryAvailable && !canRecover) ? null
          : loadFailed ? <button type="button" className="exam-audio-start" onClick={() => { setLoadFailed(false); setMessage(""); audioRef.current?.load(); }}>{labels.start}</button>
            : autoStart ? null : <button type="button" className="exam-audio-start" disabled={buttonDisabled} onClick={() => void start(false)}><Play size={15} aria-hidden="true" />{busy ? labels.preparing : labels.start}</button>}
    </div>
    {activeCue ? <p className="exam-section-audio__cue" aria-live="polite">{labels.nowPlaying}: {activeCue.label ?? ""}</p> : null}
    <audio
      ref={audioRef}
      className="exam-audio-engine"
      aria-hidden="true"
      preload="auto"
      src={src}
      controls={false}
      playsInline
      controlsList="nodownload noplaybackrate noremoteplayback"
      onEnded={() => void complete()}
      onPause={interrupted}
      onWaiting={() => {
        setBuffering(true);
        if (statusRef.current === "started") eventSaveRef.current = Promise.resolve(onEventRef.current?.("buffering", Math.floor((audioRef.current?.currentTime ?? 0) * 1000))).then(() => undefined).catch(() => undefined);
      }}
      onStalled={() => {
        setBuffering(true);
        if (statusRef.current === "started") eventSaveRef.current = Promise.resolve(onEventRef.current?.("buffering", Math.floor((audioRef.current?.currentTime ?? 0) * 1000))).then(() => undefined).catch(() => undefined);
      }}
      onPlaying={() => setBuffering(false)}
      onTimeUpdate={onTimeUpdate}
      onSeeking={preventSeek}
      onRateChange={() => { if (audioRef.current && audioRef.current.playbackRate !== 1) audioRef.current.playbackRate = 1; }}
    >Audio playback is not supported by this browser.</audio>
  </section>;
}
