import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { dragFrom, type Drag } from './pointer';

const element = new EventTarget();
const press = (patch: object = {}) =>
  ({ button: 0, pointerId: 1, pointerType: 'mouse', clientX: 100, clientY: 100, currentTarget: element, ...patch }) as unknown as PointerEvent;
const send = (type: string, props: object = {}, target: EventTarget = window) => {
  const event = Object.assign(new Event(type, { cancelable: true }), { pointerId: 1, ...props });
  target.dispatchEvent(event);
  return event;
};
const spies = () => ({ onstart: vi.fn(), onmove: vi.fn(), ondrop: vi.fn(), oncancel: vi.fn() });
const dragging = (down: PointerEvent, start: Drag['start'] = 'hold') => {
  const spy = spies();
  dragFrom(down, { start, ...spy });
  return spy;
};

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('window', new EventTarget());
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('a mouse', () => {
  it('drags as soon as it moves, and the click that follows is swallowed', () => {
    const drag = dragging(press());
    send('pointermove', { clientX: 102, clientY: 100 });
    expect(drag.onstart).not.toHaveBeenCalled();
    send('pointermove', { clientX: 130, clientY: 90 });
    expect(drag.onmove).toHaveBeenLastCalledWith(30, -10, expect.anything());
    send('pointerup');
    expect(drag.ondrop).toHaveBeenCalledOnce();
    expect(send('click').defaultPrevented).toBe(true);
    expect(send('click').defaultPrevented).toBe(false);
  });

  it('that only clicks is left alone', () => {
    const drag = dragging(press());
    send('pointerup');
    send('pointermove', { clientX: 200, clientY: 200 });
    for (const spy of Object.values(drag)) expect(spy).not.toHaveBeenCalled();
    expect(send('click').defaultPrevented).toBe(false);
  });

  it('drags only with its main button', () => {
    const drag = dragging(press({ button: 2 }));
    send('pointermove', { clientX: 200, clientY: 200 });
    expect(drag.onstart).not.toHaveBeenCalled();
  });

  it('lets a later click through when the drag sent none', () => {
    dragging(press(), 'now');
    send('pointerup');
    vi.advanceTimersByTime(60);
    expect(send('click').defaultPrevented).toBe(false);
  });

  it('lets the click of a new press through, however soon it comes after a drag that sent none', () => {
    dragging(press(), 'now');
    send('pointerup');
    send('pointerdown');
    expect(send('click').defaultPrevented).toBe(false);
  });
});

describe('a finger', () => {
  const finger = { pointerType: 'touch' };

  it('scrolls when it moves at once', () => {
    const drag = dragging(press(finger));
    send('pointermove', { clientX: 100, clientY: 120 });
    expect(send('touchmove', {}, element).defaultPrevented).toBe(false);
    vi.advanceTimersByTime(1000);
    expect(drag.onstart).not.toHaveBeenCalled();
  });

  it('drags after a short hold and then stops the page from scrolling', () => {
    const drag = dragging(press(finger));
    send('pointermove', { clientX: 103, clientY: 100 });
    vi.advanceTimersByTime(260);
    expect(drag.onstart).toHaveBeenCalledOnce();
    expect(send('touchmove', {}, element).defaultPrevented).toBe(true);
    expect(send('contextmenu', {}, element).defaultPrevented).toBe(true);
    send('pointermove', { clientX: 100, clientY: 300, pointerId: 2 });
    send('pointerup', { pointerId: 2 });
    expect(drag.onmove).not.toHaveBeenCalled();
    send('pointermove', { clientX: 100, clientY: 160 });
    expect(drag.onmove).toHaveBeenCalledWith(0, 60, expect.anything());
  });

  it('drags a handle without waiting', () => {
    expect(dragging(press(finger), 'now').onstart).toHaveBeenCalledOnce();
  });
});

describe('taking a drag back', () => {
  it.each([
    ['Escape', () => send('keydown', { key: 'Escape' })],
    ['the browser', () => send('pointercancel')]
  ])('by %s', (_who, cancel) => {
    const drag = dragging(press(), 'now');
    send('keydown', { key: 'a' });
    expect(drag.oncancel).not.toHaveBeenCalled();
    cancel();
    send('pointerup');
    expect(drag.oncancel).toHaveBeenCalledOnce();
    expect(drag.ondrop).not.toHaveBeenCalled();
  });
});
