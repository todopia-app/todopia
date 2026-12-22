// Many small mascots on one WebGL context (the landing's theme row): each draws in turn on the shared renderer, off the
// page, and is copied into its own 2D canvas, so a dozen of them cost one context and the page scrolls them like images.

import { WebGLRenderer } from "three";
import { createPace, takeTurns, type Waiting } from "./turns";
import type { MascotSeat } from "./types";

interface Seat extends MascotSeat, Waiting {}

export interface MascotStage {
  /** A place for one mascot (`MascotMountOptions.seat`); set `hovered` to draw it every frame. */
  seat(): MascotSeat & { hovered: boolean };
  dispose(): void;
}

/** Null without WebGL. `onLost`: the context is gone, the pictures stay but nothing moves again. */
export function createMascotStage(onLost?: () => void): MascotStage | null {
  let renderer: WebGLRenderer;
  try {
    renderer = new WebGLRenderer({ antialias: true, alpha: true, powerPreference: "low-power" });
  } catch {
    return null;
  }
  renderer.setPixelRatio(1);
  renderer.setSize(1, 1, false);
  renderer.setScissorTest(true);
  renderer.transmissionResolutionScale = 0.5; // the glass's background: not told apart at this size
  const gl = renderer.domElement;

  const waiting = new Map<Seat, FrameRequestCallback>();
  const pace = createPace();
  let raf = 0;
  let frame = 0;
  let last = 0;
  let lost = false;
  let disposed = false;

  const tick = (now: number) => {
    raf = 0;
    frame += 1;
    if (last) pace.frame(now - last);
    for (const seat of takeTurns([...waiting.keys()], pace.level)) {
      const callback = waiting.get(seat)!;
      waiting.delete(seat);
      seat.drawnAt = frame;
      callback(now);
    }
    schedule();
    last = raf ? now : 0;
  };
  const schedule = () => {
    if (raf || lost || waiting.size === 0) return;
    raf = requestAnimationFrame(tick);
  };

  gl.addEventListener("webglcontextlost", () => {
    lost = true;
    cancelAnimationFrame(raf);
    raf = 0;
    if (!disposed) onLost?.();
  });

  return {
    seat() {
      const seat: Seat = {
        renderer,
        hovered: false,
        drawnAt: 0,
        draw(scene, camera, canvas) {
          const { width, height } = canvas;
          if (lost || !width || !height) return;
          if (gl.width < width || gl.height < height) {
            renderer.setSize(Math.max(gl.width, width), Math.max(gl.height, height), false);
          }
          renderer.setViewport(0, 0, width, height);
          renderer.setScissor(0, 0, width, height);
          renderer.render(scene, camera);
          const ctx = canvas.getContext("2d");
          ctx?.clearRect(0, 0, width, height);
          ctx?.drawImage(gl, 0, gl.height - height, width, height, 0, 0, width, height);
        },
        request(callback) {
          waiting.set(seat, callback);
          schedule();
          return 1;
        },
        cancel() {
          waiting.delete(seat);
        },
      };
      return seat;
    },
    dispose() {
      disposed = lost = true;
      cancelAnimationFrame(raf);
      waiting.clear();
      renderer.dispose();
      renderer.forceContextLoss(); // given back now, not at some later collection: a browser keeps only so many contexts
    },
  };
}
