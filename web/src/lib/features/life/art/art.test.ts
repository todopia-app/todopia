import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { isLight, mix } from './colour';
import { pauseOffScreen, REST_AFTER_MS, wantsLessMotion, whileVisible } from './pause';
import { grammar } from '../../../life/words/en/capture';
import { placeFor, placeOf, TRIP_PLACES, tripSky } from '../../../life/domain/trip-places';

describe('colours', () => {
  it('are mixed by share', () => {
    expect(mix('#000000', '#ffffff', 0)).toBe('#000000');
    expect(mix('#000000', '#ffffff', 0.5)).toBe('#808080');
    expect(mix('#102030', '#405060', 1)).toBe('#405060');
  });
  it('say which letters read on them', () => {
    expect(isLight('#f3efe2')).toBe(true);
    expect(isLight('#3b2f63')).toBe(false);
  });
});

describe('the picture of a countdown', () => {
  it.each([
    ['Kyoto', 'japan'],
    ['A week in New York', 'newyork'],
    ['Anna’s wedding in Rome', 'wedding'],
    ['Half marathon', 'race'],
    ['brunch', 'balloons'],
    ['a run', 'race'],
    ['bali', 'beach'],
    ['', 'balloons']
  ])('%s → %s', (title, place) => expect(placeFor(title, grammar.pictures)).toBe(place));

  it('can be picked by hand; a picture that is gone counts as not picked', () => {
    expect(placeOf({ t: 'Kyoto', pic: 'paris' })).toBe('paris');
    expect(placeOf({ t: 'Kyoto', pic: 'atlantis' }, grammar.pictures)).toBe('japan');
    expect(placeOf({ t: 'Kyoto', pic: 'toString' }, grammar.pictures)).toBe('japan');
  });
  it('is a balloon in a language without words for it', () => expect(placeFor('Kyoto')).toBe('balloons'));
  it('has a sky', () => expect(tripSky(TRIP_PLACES.japan)).toBe('linear-gradient(165deg, #f2b8a6, #e99aa0)'));
});

describe('resting while nobody looks', () => {
  let look: (isVisible: boolean) => void;
  const disconnect = vi.fn();
  const watch = () =>
    vi.stubGlobal(
      'IntersectionObserver',
      class {
        constructor(seen: (entries: { isIntersecting: boolean }[]) => void) {
          look = (isIntersecting) => seen([{ isIntersecting }]);
        }
        observe() {}
        disconnect = disconnect;
      }
    );
  const inputs = new EventTarget();
  beforeEach(() => {
    vi.useFakeTimers();
    vi.stubGlobal('addEventListener', inputs.addEventListener.bind(inputs));
    vi.stubGlobal('removeEventListener', inputs.removeEventListener.bind(inputs));
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it('rests after a minute without a touch, and wakes with the first one', () => {
    watch();
    const [one, two] = [vi.fn(), vi.fn()];
    const stops = [one, two].map((toggleAttribute) => pauseOffScreen({ toggleAttribute } as unknown as Element));
    vi.advanceTimersByTime(REST_AFTER_MS - 1_000);
    inputs.dispatchEvent(new Event('pointermove'));
    vi.advanceTimersByTime(REST_AFTER_MS - 1);
    expect(one).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect([one.mock.lastCall, two.mock.lastCall]).toEqual([['data-resting', true], ['data-resting', true]]);
    inputs.dispatchEvent(new Event('keydown'));
    expect([one.mock.lastCall, two.mock.lastCall]).toEqual([['data-resting', false], ['data-resting', false]]);
    for (const stop of stops) stop();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('marks an element that is off screen', () => {
    watch();
    const toggleAttribute = vi.fn();
    const stop = pauseOffScreen({ toggleAttribute } as unknown as Element);
    look(false);
    look(true);
    expect(toggleAttribute.mock.calls).toEqual([['data-resting', true], ['data-resting', false]]);
    stop();
    expect(disconnect).toHaveBeenCalled();
  });

  it('draws frames only while on screen', () => {
    watch();
    let frame: FrameRequestCallback | null = null;
    vi.stubGlobal('requestAnimationFrame', (next: FrameRequestCallback) => ((frame = next), 1));
    vi.stubGlobal('cancelAnimationFrame', () => (frame = null));
    const seconds: number[] = [];
    const stop = whileVisible({} as Element, (passed) => seconds.push(passed));
    expect(frame).toBeNull();
    look(true);
    frame!(1000);
    frame!(1020);
    frame!(9000);
    expect(seconds).toEqual([1 / 60, 0.02, 0.05]);
    look(false);
    expect(frame).toBeNull();
    look(true);
    frame!(20_000);
    expect(seconds.at(-1)).toBe(1 / 60);
    vi.advanceTimersByTime(REST_AFTER_MS);
    expect(frame).toBeNull();
    inputs.dispatchEvent(new Event('pointermove'));
    expect(frame).not.toBeNull();
    stop();
    expect(frame).toBeNull();
  });

  it('knows who wants less motion', () => {
    vi.stubGlobal('matchMedia', (query: string) => ({ matches: query.includes('reduce') }));
    expect(wantsLessMotion()).toBe(true);
  });
});

