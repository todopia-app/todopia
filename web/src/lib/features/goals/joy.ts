import type { MascotHandle, MascotLighting } from "../../mascot/index";

// The celebration's mascot: the app's 3D one, out of its bar. Mounting it (a WebGL context, its shaders) is one long task, so
// it is made ready beside the screen while the number is typed, and moved onto the card when the milestone is passed. The
// engine is the top bar's lazy chunk. Without a GPU, or if anything fails, there is none and the card keeps its picture.

/** The canvas: the mascot is drawn for `FIT` px of it, the rest is the air it leaps into. */
const WIDTH = 320;
const HEIGHT = 230;
const FIT = 168;

export interface Joy {
  readonly element: HTMLElement;
  celebrate(): void;
  dispose(): void;
}

export function prepareJoy(theme: string, lighting: MascotLighting, ready: (joy: Joy) => void): () => void {
  let gone = false;
  let handle: MascotHandle | null = null;
  const element = document.createElement("div");
  element.dataset.joy = "";
  Object.assign(element.style, { position: "fixed", left: "-9999px", top: "0", width: `${WIDTH}px`, height: `${HEIGHT}px`, pointerEvents: "none" });
  const dispose = () => {
    gone = true;
    handle?.dispose();
    handle = null;
    element.remove();
  };
  void import("../../mascot/index").then(
    (m) => {
      if (gone || m.isSoftwareWebGL()) return;
      document.body.append(element);
      handle = m.mountMascot3D(
        element,
        theme,
        () => {
          if (gone || !handle) return;
          ready({
            element,
            celebrate: () => {
              Object.assign(element.style, { position: "", left: "", top: "" });
              handle?.celebrate();
            },
            dispose,
          });
        },
        { lighting, fitHeight: FIT, powerPreference: "low-power" },
      );
      if (!handle) return element.remove();
      handle.setMusicAllowed(false);
      // The canvas fills its box from the start: a size it takes later would stretch the mascot.
      const canvas = element.querySelector("canvas");
      if (canvas) Object.assign(canvas.style, { display: "block", width: "100%", height: "100%" });
      handle.setFitHeight(FIT);
    },
    () => {}, // offline before the chunk was there: the card keeps its picture
  );
  return dispose;
}
