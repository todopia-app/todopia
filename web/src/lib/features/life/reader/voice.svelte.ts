import type { OpenBook } from "../../../life/reading/open";
import { readableSection } from "../../../life/reading/search";
import type { Spot } from "../../../life/reading/types";
import type { Passage } from "./ink";

// Reads the book aloud with the device's own voices, a sentence at a time: so it can be stopped, gone back in and marked, and the page
// can follow. Nothing leaves the device but what a voice of the system itself may send.

export interface VoiceOptions {
  book: OpenBook;
  lang(): string;
  settings(): { voice: string; rate: number };
  /** A sentence begins. `null`: it is over. */
  onsentence(passage: Passage | null): void;
}

export class Voice {
  state = $state<"off" | "on" | "paused">("off");
  /** The voices that speak the book's language; they come after the page in some browsers. */
  voices = $state.raw<SpeechSynthesisVoice[]>([]);
  readonly #o: VoiceOptions;
  #sentences: Passage[] = [];
  #texts: string[] = [];
  #at = 0;
  #s = 0;
  /** A cancelled sentence still says that it has ended: only the newest one is listened to. */
  #turn = 0;
  readonly #stop = new AbortController();

  constructor(options: VoiceOptions) {
    this.#o = options;
    if (!Voice.isHere) return;
    this.#find();
    speechSynthesis.addEventListener("voiceschanged", () => this.#find(), { signal: this.#stop.signal });
  }

  static get isHere(): boolean {
    return typeof speechSynthesis !== "undefined" && typeof SpeechSynthesisUtterance !== "undefined";
  }

  async start({ s, o }: Spot): Promise<void> {
    const turn = ++this.#turn;
    speechSynthesis.cancel();
    this.state = "on";
    await this.#load(s);
    if (turn !== this.#turn) return;
    const at = this.#sentences.findIndex(({ to }) => to > o);
    this.#at = at < 0 ? this.#sentences.length : at;
    void this.#say();
  }
  pause(): void {
    if (this.state !== "on") return;
    this.#turn++;
    // Its own pause is forgotten by some systems after a while; a sentence begun again is not.
    speechSynthesis.cancel();
    this.state = "paused";
  }
  resume(): void {
    if (this.state !== "paused") return;
    this.state = "on";
    void this.#say();
  }
  skip(by: 1 | -1): void {
    if (this.state === "off") return;
    this.#at = Math.max(0, this.#at + by);
    this.state = "on";
    void this.#say();
  }
  /** Another voice or pace: from this sentence on. */
  again(): void {
    if (this.state === "on") void this.#say();
  }
  off(): void {
    if (this.state === "off") return;
    this.#turn++;
    speechSynthesis.cancel();
    this.state = "off";
    this.#o.onsentence(null);
  }
  close(): void {
    this.#stop.abort();
    this.off();
  }

  #find(): void {
    const lang = this.#o.lang().slice(0, 2).toLowerCase();
    const all = speechSynthesis.getVoices();
    const own = all.filter((voice) => voice.lang.toLowerCase().startsWith(lang));
    this.voices = (own.length ? own : all).toSorted((a, b) => Number(b.localService) - Number(a.localService));
  }

  async #load(s: number): Promise<void> {
    this.#s = s;
    const { text, origin } = await readableSection(this.#o.book, s).catch(() => ({ text: "", origin: (i: number) => i }));
    this.#sentences = [];
    this.#texts = [];
    for (const { text: sentence, from, to } of sentencesOf(text, this.#o.lang())) {
      this.#texts.push(sentence);
      this.#sentences.push({ s, from: origin(from), to: origin(to - 1) + 1 });
    }
  }

  async #say(): Promise<void> {
    const turn = ++this.#turn;
    speechSynthesis.cancel();
    const sections = this.#o.book.kind === "pdf" ? this.#o.book.pages : this.#o.book.weights.length;
    while (this.#at >= this.#sentences.length) {
      if (this.#s + 1 >= sections) return this.off();
      await this.#load(this.#s + 1);
      if (turn !== this.#turn) return;
      this.#at = 0;
    }
    const passage = this.#sentences[this.#at]!;
    const { voice, rate } = this.#o.settings();
    const speech = new SpeechSynthesisUtterance(this.#texts[this.#at]);
    speech.rate = rate;
    const chosen = this.voices.find(({ voiceURI }) => voiceURI === voice) ?? this.voices[0];
    if (chosen) speech.voice = chosen;
    speech.lang = chosen?.lang ?? this.#o.lang();
    const next = () => {
      if (turn !== this.#turn) return;
      this.#at++;
      void this.#say();
    };
    speech.onend = next;
    speech.onerror = ({ error }) => {
      if (turn !== this.#turn || error === "interrupted" || error === "canceled") return;
      console.warn("reader: the voice has stopped", error);
      this.off();
    };
    this.#o.onsentence(passage);
    speechSynthesis.speak(speech);
  }
}

/** Longer ones are cut at a comma: some voices fall silent in the middle of them. */
const LONGEST = 280;

export function sentencesOf(text: string, lang: string): { text: string; from: number; to: number }[] {
  const out: { text: string; from: number; to: number }[] = [];
  const add = (from: number, to: number) => {
    const piece = text.slice(from, to);
    const start = from + (piece.length - piece.trimStart().length);
    const said = piece.trim();
    if (/[\p{L}\p{N}]/u.test(said)) out.push({ text: said.replace(/\s+/g, " "), from: start, to: start + said.length });
  };
  let segmenter: Intl.Segmenter;
  try {
    segmenter = new Intl.Segmenter(lang || undefined, { granularity: "sentence" });
  } catch {
    segmenter = new Intl.Segmenter(undefined, { granularity: "sentence" });
  }
  // A heading without a full stop is a sentence of its own.
  for (const block of text.matchAll(/[^\n]+/g)) {
    for (const { segment, index } of segmenter.segment(block[0])) {
      let from = block.index + index;
      const end = from + segment.length;
      while (end - from > LONGEST) {
        const part = text.slice(from, from + LONGEST);
        const cut = Math.max(part.lastIndexOf(", "), part.lastIndexOf("; "), part.lastIndexOf(" — "));
        const to = from + (cut > 60 ? cut + 2 : LONGEST);
        add(from, to);
        from = to;
      }
      add(from, end);
    }
  }
  return out;
}
