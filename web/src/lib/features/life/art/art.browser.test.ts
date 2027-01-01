import { tick } from 'svelte';
import { describe, expect, it, vi } from 'vitest';
import { page } from 'vitest/browser';
import { newHabit } from '../../../life/domain/habits';
import type { FlowerId } from '../../../life/domain/types';
import { show } from '../../../../../test/life-harness';
import Paced from '../../../../../test/Paced.svelte';
import { THEMES } from '../../../ui/themes/catalog';
import { loadScene } from '../look.svelte';
import HabitForm from '../today/HabitForm.svelte';
import Habits from '../today/Habits.svelte';
import CoverArt from './CoverArt.svelte';
import HabitPlant from './HabitPlant.svelte';
import Lake from './Lake.svelte';
import MiniFlower from './MiniFlower.svelte';
import Photo from './Photo.svelte';
import { TRIP_PLACE_IDS } from '../../../life/domain/trip-places';
import TripScene from './TripScene.svelte';
import { weatherIn } from './weather';

const lake = () => document.querySelector<HTMLElement>('.lake')!;
const night = () => Number(lake().style.getPropertyValue('--n'));

describe('MiniFlower', () => {
  it.each<FlowerId>(['daisy', 'tulip', 'cosmos', 'pansy', 'bell', 'poppy', 'spire'])('draws a %s', async (type) => {
    const { screen } = await show(MiniFlower, { props: { type, color: '#d9776a' } });
    expect(screen.container.querySelector('.petals')!.childElementCount).toBeGreaterThan(0);
    expect(screen.container.querySelector('.flower.bloom')).not.toBeNull();
  });
  it('is a bud until everything is done, and opens when it is', async () => {
    const { screen } = await show(MiniFlower, { props: { type: 'daisy', color: '#d9776a', progress: 0.5 } });
    expect(screen.container.querySelector('.flower.bloom')).toBeNull();
  });
});

describe('a habit\'s plant', () => {
  const mini = (container: Element) => container.querySelector('.habit .mini')!;
  const habits = [newHabit(0, { id: 'a', name: 'Read', flower: 'tulip', val: 1 }), newHabit(1, { id: 'b', name: 'Swim', flower: 'bell' })];

  it('is the theme\'s own on the cards, open once the habit is done', async () => {
    const { screen, planner } = await show(Habits, { as: 'blank', state: { habits }, theme: 'dark' });
    await expect.poll(() => mini(screen.container).querySelector('.lantern.lit')).not.toBeNull();
    const cards = () => [...screen.container.querySelectorAll('.habit .mini')];
    expect(cards().map((card) => card.querySelectorAll('.lantern.lit').length)).toEqual([1, 0]);
    planner.setHabit('b', { val: 1 });
    await expect.poll(() => cards()[1]!.querySelector('.lantern.lit')).not.toBeNull();
  });
  it('is the flower of the lake in a theme without one', async () => {
    const { screen } = await show(Habits, { as: 'blank', state: { habits }, theme: 'light' });
    expect(mini(screen.container).querySelector('.flower.bloom .petals')).not.toBeNull();
    expect(mini(screen.container).querySelector('.lantern')).toBeNull();
  });
  it('is the theme\'s in every choice of the form', async () => {
    await show(HabitForm, { props: { habit: {}, onclose: () => {} }, as: 'blank', theme: 'dark' });
    await expect.poll(() => document.querySelectorAll('.modal .mini .lantern.lit').length).toBe(8);
  });
  it('keeps its place until the theme is here, then takes the same one', async () => {
    const { screen } = await show(HabitPlant, { props: { type: 'daisy', color: '#d9776a', size: 60 }, theme: 'halloween' });
    const box = () => { const { width, height } = screen.container.querySelector('.mini')!.getBoundingClientRect(); return [width, height]; };
    const before = box();
    await expect.poll(() => screen.container.querySelector('.pumpkin')).not.toBeNull();
    expect(box()).toEqual(before);
  });

  const own = THEMES.filter(({ id }) => id !== 'light').map(({ id }) => id);
  it.each(own)('%s draws all seven, open and shut, as quiet pictures', async (theme) => {
    const { Mini } = await loadScene(theme);
    expect(Mini, `${theme} has its own`).toBeDefined();
    for (const progress of [0, 0.5, 1]) {
      for (const type of ['daisy', 'tulip', 'cosmos', 'pansy', 'bell', 'poppy', 'spire'] as const) {
        const { screen } = await show(Mini!, { props: { type, color: '#d9776a', progress }, theme });
        const svg = screen.container.querySelector('svg.mini')!;
        expect(svg.getAttribute('aria-hidden')).toBe('true');
        expect(svg.querySelectorAll('path').length, `${type} at ${progress}`).toBeGreaterThan(0);
        expect(svg.querySelector('title, .spot, [tabindex]'), 'nothing to tap').toBeNull();
        expect(svg.getAnimations({ subtree: true }).filter((one) => one instanceof CSSAnimation), 'nothing moves by itself').toHaveLength(0);
        await screen.unmount();
      }
    }
  });
});

describe('Lake', () => {
  const habits = [newHabit(0, { id: 'a', name: 'Read', val: 1 }), newHabit(1, { id: 'b', name: 'Swim' })];

  it('grows a flower for every habit and tells which one was tapped', async () => {
    const onflower = vi.fn();
    await show(Lake, { props: { habits, time: 12, onflower } });
    expect(lake().querySelectorAll('.flower')).toHaveLength(2);
    expect(lake().querySelectorAll('.flower.bloom')).toHaveLength(1);
    lake().querySelector('[data-habit="b"]')!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    expect(onflower).toHaveBeenCalledWith(habits[1]);
  });
  it('is a quiet shore without habits', async () => {
    await show(Lake, { props: { habits: [], time: 12 } });
    expect(lake().querySelector('.flower')).toBeNull();
  });
  it('lights the stars and the fireflies only at night', async () => {
    await show(Lake, { props: { habits, time: 23 } });
    expect(lake().querySelectorAll('.tw').length).toBeGreaterThan(50);
    expect(lake().querySelectorAll('.ff')).toHaveLength(7);
    const { screen } = await show(Lake, { props: { habits, time: 12 } });
    expect(screen.container.querySelectorAll('.tw, .ff')).toHaveLength(0);
  });
  it('lets the day come up at the start', async () => {
    await show(Lake, { props: { habits, time: 12, sunrise: true } });
    expect(night()).toBeGreaterThan(0.1);
    await expect.poll(night, { timeout: 5000 }).toBe(0);
  });
  it('takes its time to another hour, and is there at once for somebody in a hurry', async () => {
    for (const isHurried of [false, true]) {
      const { screen } = await show(Paced, { props: { habits, time: 12, isHurried } });
      await expect.poll(night).toBe(0);
      await screen.rerender({ given: { habits, time: 23, isHurried } });
      await tick();
      if (isHurried) expect(night()).toBeGreaterThan(0.9);
      else expect(night()).toBeLessThan(0.5);
      await screen.unmount();
    }
  });
  it('rests off screen', async () => {
    await show(Lake, { props: { habits, time: 12 } });
    const scene = lake().querySelector('svg')!;
    await expect.poll(() => scene.hasAttribute('data-resting')).toBe(false);
    lake().style.top = '4000px';
    await expect.poll(() => scene.hasAttribute('data-resting')).toBe(true);
    expect(getComputedStyle(scene.querySelector('.cloud')!).animationPlayState).toBe('paused');
  });
});

describe('the weather over a scene', () => {
  it('the window of Espresso is dry until it rains outside', async () => {
    const { default: Espresso } = await import('../scenes/espresso/Espresso.svelte');
    const { screen } = await show(Espresso, { props: { habits, time: 21 } });
    const runs = () => screen.container.querySelectorAll('.runs').length;
    expect(runs()).toBe(0);
    await screen.rerender({ given: { habits, time: 21, weather: weatherIn('rain') } });
    await expect.poll(runs).toBeGreaterThan(0);
  });
  const habits = [newHabit(0, { id: 'a', name: 'Read', val: 1 })];
  it.each(THEMES.map(({ id }) => id))('%s has snow while it snows, and clears', async (theme) => {
    const { default: Scene } = await loadScene(theme);
    const at = (sky: 'snow' | 'clear') => ({ habits, time: 12, weather: weatherIn(sky) });
    const { screen } = await show(Scene, { props: at('snow'), theme });
    expect(screen.container.querySelector('.falling')).not.toBeNull();
    for (const shape of screen.container.querySelectorAll('[fill^="url("]')) {
      const id = /^url\("?#([^")]+)/.exec(shape.getAttribute('fill')!)![1]!;
      expect(document.getElementById(id), `${theme} paints with ${id}`).not.toBeNull();
    }
    await screen.rerender({ given: at('clear') });
    await expect.poll(() => screen.container.querySelector('.falling'), { timeout: 5000 }).toBeNull();
  });
});

describe('other pictures', () => {
  it.each(['waves', 'sun', 'arch', 'hill', 'dot'])('CoverArt draws %s', async (art) => {
    const { screen } = await show(CoverArt, { props: { art, color: '#2f689c' } });
    expect(screen.container.querySelector('.covart')!.childElementCount).toBeGreaterThan(0);
  });
  it('every pinboard picture can be on one page twice without sharing gradients', async () => {
    for (const art of ['sea', 'peaks', 'town', 'cabin', 'plant', 'race', 'desk', 'unknown']) await show(Photo, { props: { art } });
    const ids = [...document.querySelectorAll('[id]')].map(({ id }) => id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const shape of document.querySelectorAll('[fill^="url("]')) {
      const id = shape.getAttribute('fill')!.slice(5, -1);
      expect(document.getElementById(id), id).not.toBeNull();
    }
  });
  it.each(TRIP_PLACE_IDS)('TripScene draws %s', async (place) => {
    const { screen } = await show(TripScene, { props: { place, plane: true } });
    expect(screen.container.querySelectorAll('svg *').length).toBeGreaterThan(5);
  });
  it('a plane flies to places, not to parties', async () => {
    const trip = await show(TripScene, { props: { place: 'paris', plane: true } });
    expect(trip.screen.container.querySelector('.plane')).not.toBeNull();
    const party = await show(TripScene, { props: { place: 'birthday', plane: true } });
    expect(party.screen.container.querySelector('.plane')).toBeNull();
  });
  it('pictures say nothing to a screen reader', async () => {
    await show(TripScene, { props: { place: 'japan' } });
    await expect.element(page.getByRole('img')).not.toBeInTheDocument();
  });
});
