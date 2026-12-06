/**
 * The mascot's sound gate (app mascot spec, Sound). Every theme's sound module makes its AudioContext here; the
 * context's `destination` is replaced by a gate gain wired to the speakers, so one switch silences every theme at
 * once: Mascot sounds off, and the app's small mascot before a press (hover sounds never play in the bar). A gain,
 * not `suspend()`: sounds scheduled while silent are simply not heard, nothing queues up to burst out later.
 */

const gates = new Map<AudioContext, GainNode>();
let allowed = true;

/** A new AudioContext whose `destination` is the shared gate (open while sound is allowed). */
export function createMascotAudioContext(): AudioContext {
  const ctx = new AudioContext();
  // Built with the constructor, not `ctx.createGain()`: the themes' own first gain stays their first (their tests'
  // fakes find the master that way). Without a `GainNode` constructor (those fakes) there is no gate.
  if (typeof GainNode !== "function") return ctx;
  const speakers = ctx.destination;
  const gate = new GainNode(ctx);
  gate.gain.value = allowed ? 1 : 0;
  gate.connect(speakers);
  // The themes connect to `ctx.destination`: they now reach the speakers through the gate.
  Object.defineProperty(ctx, "destination", { value: gate, configurable: true });
  gates.set(ctx, gate);
  return ctx;
}

/** Opens or closes every mascot context's gate (default open). */
export function setMascotSoundAllowed(next: boolean): void {
  allowed = next;
  for (const [ctx, gate] of gates) {
    if (ctx.state === "closed") {
      gates.delete(ctx);
      continue;
    }
    gate.gain.value = next ? 1 : 0;
  }
}

/** Whether mascot sound is allowed now. */
export function mascotSoundAllowed(): boolean {
  return allowed;
}
