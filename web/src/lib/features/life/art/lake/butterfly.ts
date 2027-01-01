import { clamp } from '../../../../life/domain/misc';
import type { Spot } from './plants';

/**
 * A butterfly is a rare guest: one at a time, never on a loop. It steers with drifting noise, darts, glides,
 * rests on an open flower with slow wings, then leaves.
 */
type Mode = 'fly' | 'approach' | 'rest' | 'leave';

interface Butterfly {
  mode: Mode;
  /** Seconds since it came. */
  age: number;
  x: number;
  y: number;
  speedX: number;
  speedY: number;
  goal: { x: number; y: number };
  /** How many more places it visits before it thinks of landing or leaving. */
  legs: number;
  wantsToLand: boolean;
  spot: Spot | null;
  /** Drawn size, and how much of it has faded in. */
  scale: number;
  shown: number;
  tilt: number;
  /** -1 looks left, 1 looks right. */
  facing: number;
  /** 0 = wings together, 1 = flat. */
  open: number;
  beat: number;
  beatRate: number;
  gliding: number;
  /** Seconds to the next change of mind, and the push it gives. */
  nextDart: number;
  pushX: number;
  pushY: number;
  /** Six slow waves that make the path wander. */
  waves: { speed: number; phase: number }[];
  /** While resting: seconds left, how slowly the wings move, how it leans, a short shiver. */
  stay: number;
  calm: number;
  lean: number;
  shiver: number;
}

export interface Pose {
  x: number;
  y: number;
  tilt: number;
  scale: number;
  /** Widths of the two wings; the far one looks narrower. */
  right: number;
  left: number;
  color: string;
}

const COLOURS = ['#ef9a5a', '#8f7fd0', '#f3c04f', '#e58aa6', '#6fa8dc', '#fff1d6'];
const WIDTH = 1440;
const WAVE_SPEEDS: [number, number][] = [[0.5, 0.9], [1.3, 2.1], [2.7, 4.1], [0.4, 0.8], [1.1, 1.9], [2.4, 3.8]];
const LONGEST_FLIGHT = 40;

export class ButterflyFlight {
  #random: () => number;
  #guest: Butterfly | null = null;
  #color = COLOURS[0]!;
  /** Seconds until the next one may come. */
  #wait: number;

  constructor(random: () => number = Math.random) {
    this.#random = random;
    this.#wait = this.#between(10, 40);
  }

  /** Moves time on; null while nobody is here. `calls` says whether one may come now: they sleep at night. */
  step(seconds: number, spots: Spot[], calls: boolean): Pose | null {
    if (!this.#guest) {
      this.#wait -= seconds;
      if (this.#wait > 0 || !calls) return null;
      this.#guest = this.#arrive();
    }
    const guest = this.#guest;
    guest.age += seconds;
    if (guest.mode === 'rest') this.#rest(guest, seconds, spots);
    else if (!this.#fly(guest, seconds, spots)) {
      this.#guest = null;
      this.#wait = this.#between(70, 210);
      return null;
    }
    guest.shown += (1 - guest.shown) * 2 * seconds;
    return this.#pose(guest);
  }

  #between(low: number, high: number): number {
    return low + this.#random() * (high - low);
  }
  #pick<T>(list: readonly T[]): T {
    return list[Math.floor(this.#random() * list.length)]!;
  }

  #arrive(): Butterfly {
    const side = this.#random() < 0.5 ? -1 : 1;
    this.#color = this.#pick(COLOURS);
    return {
      mode: 'fly',
      age: 0,
      x: side < 0 ? -40 : WIDTH + 40,
      y: this.#between(150, 330),
      speedX: -side * this.#between(50, 90),
      speedY: this.#between(-20, 20),
      goal: { x: this.#between(280, 1160), y: this.#between(170, 350) },
      legs: Math.floor(this.#between(1, 4)),
      wantsToLand: this.#random() < 0.72,
      spot: null,
      scale: this.#between(0.72, 1.08),
      shown: 0,
      tilt: 0,
      facing: -side,
      open: 0.5,
      beat: this.#between(0, 6),
      beatRate: 26,
      gliding: 0,
      nextDart: this.#between(0.3, 1),
      pushX: 0,
      pushY: 0,
      waves: WAVE_SPEEDS.map(([low, high]) => ({ speed: this.#between(low, high), phase: this.#between(0, 6.3) })),
      stay: 0,
      calm: 1,
      lean: 0,
      shiver: 0
    };
  }

  #chooseGoal(guest: Butterfly, spots: Spot[]): void {
    if (guest.legs-- > 0) {
      guest.goal = { x: clamp(guest.x + this.#between(-420, 420), 120, WIDTH - 120), y: this.#between(150, 380) };
    } else if (guest.wantsToLand && spots.length) {
      guest.spot = this.#pick(spots);
      guest.goal = guest.spot;
      guest.mode = 'approach';
      guest.wantsToLand = false;
    } else {
      guest.mode = 'leave';
      guest.goal = { x: guest.x > WIDTH / 2 ? WIDTH + 120 : -120, y: this.#between(40, 260) };
    }
  }

  /** The wings open and close slowly, with little shivers. */
  #rest(guest: Butterfly, seconds: number, spots: Spot[]): void {
    const spot = guest.spot!;
    guest.stay -= seconds;
    guest.x += (spot.x - guest.x) * 6 * seconds;
    guest.y += (spot.y - guest.y) * 6 * seconds;
    guest.speedX = guest.speedY = 0;
    guest.tilt += (guest.lean - guest.tilt) * 4 * seconds;
    guest.open += ((Math.sin(guest.age * guest.calm) * 0.5 + 0.5) * 0.82 + 0.12 - guest.open) * 5 * seconds;
    if (guest.shiver > 0) {
      guest.shiver -= seconds;
      guest.open = 0.55 + Math.sin(guest.age * 46) * 0.3;
    } else if (this.#random() < seconds * 0.22) {
      guest.shiver = this.#between(0.15, 0.4);
    }
    const flowerClosed = !spots.some(({ id }) => id === spot.id);
    if (guest.stay > 0 && !flowerClosed) return;
    guest.mode = 'fly';
    guest.legs = Math.floor(this.#between(1, 3));
    guest.speedY = -this.#between(90, 140);
    guest.speedX = this.#between(-60, 60);
    guest.gliding = 0;
    this.#chooseGoal(guest, spots);
  }

  /** False when it has left the picture. */
  #fly(guest: Butterfly, seconds: number, spots: Spot[]): boolean {
    const { mode } = guest;
    const toX = guest.goal.x - guest.x;
    const toY = guest.goal.y - guest.y;
    const distance = Math.hypot(toX, toY) || 1;
    const nearness = mode === 'approach' ? Math.min(1, distance / 150) : 1;
    const freedom = nearness * nearness;

    this.#dart(guest, seconds, freedom);

    const speed = mode === 'approach' ? 26 + 80 * nearness : mode === 'leave' ? 135 : 82;
    const wantedX = (toX / distance) * speed + (this.#wander(guest, 0, [62, 74, 46]) + guest.pushX) * freedom;
    const wantedY = (toY / distance) * speed * 0.85 + (this.#wander(guest, 3, [52, 82, 58]) + guest.pushY) * freedom + (guest.gliding > 0 ? 46 : -6);
    const grip = mode === 'approach' ? 4.4 : 2.7;
    guest.speedX += (wantedX - guest.speedX) * grip * seconds;
    guest.speedY += (wantedY - guest.speedY) * grip * seconds;
    guest.x += guest.speedX * seconds;
    guest.y += guest.speedY * seconds;
    if (guest.y > 430 && mode !== 'approach') guest.speedY -= 260 * seconds;
    if (guest.y < 30 && mode !== 'leave') guest.speedY += 200 * seconds;

    this.#beatWings(guest, seconds);
    this.#turn(guest, seconds);

    if (mode === 'approach' && distance < 5) {
      guest.mode = 'rest';
      guest.stay = this.#between(3, 8);
      guest.calm = this.#between(1.1, 2.2);
      guest.lean = this.#between(-26, 26);
      guest.shiver = 0;
    } else if (mode === 'leave' && (guest.x < -70 || guest.x > WIDTH + 70)) {
      return false;
    } else if (mode === 'fly' && (distance < 60 || guest.age > LONGEST_FLIGHT)) {
      this.#chooseGoal(guest, spots);
    }
    return true;
  }

  #wander({ age, waves }: Butterfly, from: number, strengths: number[]): number {
    return strengths.reduce((sum, strength, i) => {
      const { speed, phase } = waves[from + i]!;
      return sum + Math.sin(age * speed * 2 + phase) * strength;
    }, 0);
  }

  /** Sudden changes of mind, and short glides. */
  #dart(guest: Butterfly, seconds: number, freedom: number): void {
    guest.nextDart -= seconds;
    if (guest.nextDart < 0) {
      const angle = this.#between(0, 6.3);
      const push = this.#between(60, 230);
      guest.pushX = Math.cos(angle) * push;
      guest.pushY = Math.sin(angle) * push * 0.8;
      guest.nextDart = this.#between(0.22, 1.25);
    }
    guest.pushX *= 1 - 2.4 * seconds;
    guest.pushY *= 1 - 2.4 * seconds;
    if (guest.gliding > 0) guest.gliding -= seconds;
    else if (this.#random() < seconds * 0.5 * freedom) guest.gliding = this.#between(0.18, 0.55);
  }

  #beatWings(guest: Butterfly, seconds: number): void {
    const isGliding = guest.gliding > 0;
    const speed = Math.hypot(guest.speedX, guest.speedY);
    const climbing = Math.max(0, -guest.speedY) / 90;
    guest.beatRate += ((isGliding ? 3 : 19 + climbing * 9 + speed * 0.05) - guest.beatRate) * 9 * seconds;
    guest.beat += guest.beatRate * seconds;
    const flap = Math.sin(guest.beat) * 0.5 + 0.5;
    guest.open += ((isGliding ? 0.95 : 0.16 + flap * 0.84) - guest.open) * Math.min(1, 34 * seconds);
    // Each beat lifts it a little.
    if (!isGliding) guest.y -= Math.cos(guest.beat) * guest.beatRate * 0.85 * seconds;
  }

  #turn(guest: Butterfly, seconds: number): void {
    if (Math.abs(guest.speedX) > 14) guest.facing += (Math.sign(guest.speedX) - guest.facing) * 5 * seconds;
    const wanted = clamp(guest.speedX * 0.3, -52, 52) + clamp(guest.speedY * 0.1, -16, 16) * guest.facing;
    guest.tilt += (wanted - guest.tilt) * 5 * seconds;
  }

  #pose({ x, y, tilt, scale, shown, open, mode, facing }: Butterfly): Pose {
    const turn = mode === 'rest' ? 0 : facing * 0.2;
    return { x, y, tilt, scale: scale * shown, right: open * (1 - turn), left: open * (1 + turn), color: this.#color };
  }
}
