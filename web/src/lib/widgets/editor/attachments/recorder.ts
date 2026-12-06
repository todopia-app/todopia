import { peaks } from "./waveform";

// The microphone side of a voice note (M5d spec A25, §7.2): `MediaRecorder` on the first supported
// of WebM / Opus, AAC in MP4 and plain MP4, at 32 kbit/s (about 0.25 MB a minute); the level of the
// input sampled from an `AnalyserNode` for the meter, its loudest value per sample kept for the 48
// waveform peaks. `record.ts` draws it; this file knows nothing of the editor.

const MIMES = ["audio/webm;codecs=opus", "audio/mp4;codecs=mp4a.40.2", "audio/mp4"];
const BITS_PER_SECOND = 32_000;
/** The level is sampled this often (ms): the meter's refresh and the waveform's resolution. */
const SAMPLE_MS = 50;

/** The first of A25's types the browser records, else null (then its default type is used). */
export function pickRecorderMime(isTypeSupported: (mime: string) => boolean): string | null {
  return MIMES.find(isTypeSupported) ?? null;
}

/** Why a take did not start: the user (or the browser's policy) said no, no recorder here, or any other failure. */
export class MicError extends Error {
  constructor(readonly reason: "denied" | "unsupported" | "failed") {
    super(reason);
  }
}

export interface Recorded {
  blob: Blob;
  durationMs: number;
  waveform: Uint8Array;
}

/** A recording in progress. */
export interface Take {
  /** Milliseconds recorded so far. */
  elapsed(): number;
  /** The input's level now, 0-1. */
  level(): number;
  /** Stops and resolves with the audio; the microphone is released. */
  stop(): Promise<Recorded>;
  /** Stops and drops everything; the microphone is released. */
  cancel(): void;
}

/** The browser's parts, replaceable by a test. */
export interface Env {
  getUserMedia?: (c: MediaStreamConstraints) => Promise<MediaStream>;
  MediaRecorder?: typeof MediaRecorder;
  AudioContext?: typeof AudioContext;
}

/** Asks for the microphone and starts recording; throws `MicError`. */
export async function startTake(env: Env = {}): Promise<Take> {
  const Recorder = env.MediaRecorder ?? (typeof MediaRecorder === "undefined" ? undefined : MediaRecorder);
  const devices = typeof navigator === "undefined" ? undefined : navigator.mediaDevices;
  const getUserMedia = env.getUserMedia ?? devices?.getUserMedia?.bind(devices);
  if (!Recorder || !getUserMedia) throw new MicError("unsupported");
  let stream: MediaStream;
  try {
    stream = await getUserMedia({ audio: true });
  } catch (e) {
    const name = (e as { name?: string }).name;
    throw new MicError(name === "NotAllowedError" || name === "SecurityError" ? "denied" : "failed");
  }
  const release = () => stream.getTracks().forEach((t) => t.stop());

  let rec: MediaRecorder;
  try {
    const type = pickRecorderMime((m) => Recorder.isTypeSupported?.(m) ?? false);
    rec = new Recorder(stream, { audioBitsPerSecond: BITS_PER_SECOND, ...(type ? { mimeType: type } : {}) });
  } catch {
    release();
    throw new MicError("failed");
  }

  // The level meter is a convenience: without an analyser the note records with a flat waveform.
  const levels: number[] = [];
  let level = 0;
  let audio: AudioContext | undefined;
  let analyser: AnalyserNode | undefined;
  let frame: Float32Array<ArrayBuffer> | undefined;
  try {
    const Context = env.AudioContext ?? (typeof AudioContext === "undefined" ? undefined : AudioContext);
    if (Context) {
      audio = new Context();
      analyser = audio.createAnalyser();
      analyser.fftSize = 2048;
      audio.createMediaStreamSource(stream).connect(analyser);
      frame = new Float32Array(analyser.fftSize);
      void audio.resume?.().catch(() => {});
    }
  } catch {
    analyser = undefined;
  }

  const chunks: Blob[] = [];
  rec.ondataavailable = (e) => {
    if (e.data.size > 0) chunks.push(e.data);
  };
  const t0 = performance.now();
  const sample = () => {
    if (!analyser || !frame) return;
    analyser.getFloatTimeDomainData(frame);
    let m = 0;
    for (const v of frame) m = Math.max(m, Math.abs(v));
    level = Math.min(1, m);
    levels.push(m);
  };
  const timer = setInterval(sample, SAMPLE_MS);
  let over = false;
  const finish = () => {
    if (over) return;
    over = true;
    clearInterval(timer);
    release();
    void audio?.close().catch(() => {});
  };
  // The recorder may end on its own (a headset drops, a mic is unplugged, permission is revoked, an
  // `error`): the take is over, the microphone is released, and what was collected is kept for `stop()`.
  let endedAt: number | undefined;
  let settle: (() => void) | undefined;
  const ended = () => {
    endedAt ??= performance.now();
    finish();
    settle?.();
  };
  rec.onstop = rec.onerror = ended;
  try {
    rec.start(1000);
  } catch {
    finish();
    throw new MicError("failed");
  }
  const recorded = (durationMs: number): Recorded => ({
    blob: new Blob(chunks, { type: rec.mimeType || chunks[0]?.type || "audio/webm" }),
    durationMs,
    waveform: peaks([Float32Array.from(levels)]),
  });

  return {
    elapsed: () => (endedAt ?? performance.now()) - t0,
    level: () => level,
    stop: () =>
      new Promise<Recorded>((resolve, reject) => {
        if (over && endedAt === undefined) return reject(new Error("The take is over"));
        if (endedAt !== undefined) return resolve(recorded(Math.round(endedAt - t0)));
        const durationMs = Math.round(performance.now() - t0);
        settle = () => resolve(recorded(durationMs));
        if (rec.state === "inactive") return ended(); // it stopped itself without telling
        try {
          rec.stop();
        } catch {
          ended();
        }
      }),
    cancel() {
      if (over) return;
      rec.ondataavailable = rec.onstop = rec.onerror = null;
      try {
        rec.stop();
      } catch {
        // already inactive
      }
      finish();
    },
  };
}
