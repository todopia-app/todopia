import { t } from "../../../core/i18n";
import { shape } from "./waveform";
import { clock, el, plainButton, svg } from "./view";

// The voice note's player (M5d spec §8.2, A25): a pill with play / pause, the waveform (the stored
// peaks as bars, seekable by a click), the time and the speed (1× → 1.5× → 2× → 1×). Plain DOM, one
// per block, kept across the block's redraws so a note keeps playing while its state changes. The
// audio element is made on the first play or seek, from `source()`; until then the stored waveform
// paints. A recorder's WebM has no duration in its header, so the row's `durationMs` is the length.

export interface PlayerOptions {
  /** The play button's accessible name, "Voice note, 42 seconds". */
  label: string;
  durationMs: number;
  /** The row's stored peaks. */
  waveform?: Uint8Array;
  /** Where the audio is: the device's copy, else the original; undefined (the owner says why) when there is none yet. */
  source(): Promise<string | undefined>;
  /** The audio could not be decoded or loaded. */
  failed(): void;
}

const RATES = [1, 1.5, 2] as const;

export class Player {
  readonly dom = el("span", "att-pill");
  private readonly play = plainButton("att-play");
  private readonly wave = el("div", "att-wave");
  private readonly time = el("span", "att-time");
  private readonly speed = plainButton("att-speed");
  private bars: HTMLElement[] = [];
  private audio: HTMLAudioElement | undefined;
  private loading: Promise<HTMLAudioElement | undefined> | undefined;
  private rate = 0;
  private playing = false;
  private gone = false;
  private frame = 0;
  /** What was last painted: the bars lit and the clock text. */
  private lit = -1;
  private waveFor: Uint8Array | undefined;

  constructor(private o: PlayerOptions) {
    this.wave.setAttribute("role", "slider");
    this.wave.setAttribute("aria-label", t("Seek"));
    this.wave.setAttribute("aria-valuemin", "0");
    this.wave.addEventListener("click", (e) => {
      e.preventDefault();
      const r = this.wave.getBoundingClientRect();
      this.seek(r.width > 0 ? (e.clientX - r.left) / r.width : 0);
    });
    this.play.addEventListener("click", (e) => {
      e.preventDefault();
      this.toggle();
    });
    this.speed.addEventListener("click", (e) => {
      e.preventDefault();
      this.rate = (this.rate + 1) % RATES.length;
      if (this.audio) this.audio.playbackRate = RATES[this.rate]!;
      this.paintSpeed();
    });
    this.dom.append(this.play, this.wave, this.time, this.speed);
    this.set(o);
    this.paintSpeed();
    this.paintPlay();
  }

  /** The row changed (its duration or waveform arrived): redraw what shows it. */
  set(o: PlayerOptions): void {
    this.o = o;
    this.play.setAttribute("aria-label", o.label);
    this.wave.setAttribute("aria-valuemax", String(Math.round(o.durationMs / 1000)));
    if (o.waveform !== this.waveFor || this.bars.length === 0) {
      this.waveFor = o.waveform;
      this.bars = shape(o.waveform).map((h) => {
        const bar = el("i", "att-bar-i");
        bar.style.height = `${h}%`;
        return bar;
      });
      this.wave.replaceChildren(...this.bars);
      this.lit = -1;
    }
    this.paint();
  }

  /** Play or pause (the block's `Space` and `Enter`, its button). */
  toggle(): void {
    if (this.playing) return void this.audio?.pause();
    void this.ensure().then((a) => {
      if (!a) return;
      a.play().catch(() => {
        // A play() the page is not allowed, or an interrupted one: the element's own events say the rest.
      });
    });
  }

  /** Moves the playhead to `fraction` (0-1) of the note; does not start it. */
  seek(fraction: number): void {
    const f = Math.min(Math.max(fraction, 0), 1);
    void this.ensure().then((a) => {
      if (!a) return;
      a.currentTime = (f * this.o.durationMs) / 1000;
      this.paint();
    });
    // The bars follow the click at once, before the audio has loaded.
    this.light(f);
  }

  destroy(): void {
    this.gone = true;
    cancelAnimationFrame(this.frame);
    if (this.audio) {
      this.audio.pause();
      this.audio.removeAttribute("src");
      this.audio.load();
    }
  }

  private ensure(): Promise<HTMLAudioElement | undefined> {
    return (this.loading ??= this.o.source().then((url) => {
      if (!url || this.gone) {
        this.loading = undefined;
        return undefined;
      }
      const a = new Audio();
      a.preload = "metadata";
      a.playbackRate = RATES[this.rate]!;
      a.addEventListener("play", () => this.state(true));
      a.addEventListener("pause", () => this.state(false));
      a.addEventListener("ended", () => {
        a.currentTime = 0;
        this.state(false);
      });
      a.addEventListener("timeupdate", () => this.paint());
      a.addEventListener("error", () => {
        if (this.gone) return;
        this.loading = this.audio = undefined;
        this.state(false);
        this.o.failed();
      });
      a.src = url;
      return (this.audio = a);
    }));
  }

  private state(playing: boolean): void {
    this.playing = playing;
    this.paintPlay();
    cancelAnimationFrame(this.frame);
    if (playing) {
      const tick = () => {
        this.paint();
        this.frame = requestAnimationFrame(tick);
      };
      tick();
    } else this.paint();
  }

  private progress(): number {
    const total = this.o.durationMs / 1000;
    return this.audio && total > 0 ? Math.min(this.audio.currentTime / total, 1) : 0;
  }

  private paint(): void {
    const p = this.progress();
    this.light(p);
    const at = this.audio?.currentTime ?? 0;
    this.time.textContent = at > 0 || this.playing ? clock(at * 1000) : clock(this.o.durationMs);
    this.wave.setAttribute("aria-valuenow", String(Math.round(at)));
  }

  /** Lights the bars up to `fraction`. */
  private light(fraction: number): void {
    const k = Math.round(fraction * this.bars.length);
    if (k === this.lit) return;
    this.bars.forEach((bar, i) => bar.classList.toggle("att-played", i < k));
    this.lit = k;
  }

  private paintPlay(): void {
    this.play.innerHTML = svg(this.playing ? "pause" : "play", 14);
    this.play.setAttribute("aria-pressed", String(this.playing));
  }

  private paintSpeed(): void {
    const r = `${RATES[this.rate]}×`;
    this.speed.textContent = r;
    this.speed.setAttribute("aria-label", t("Playback speed {speed}", { speed: r }));
  }
}
