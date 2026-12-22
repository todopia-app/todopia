// 0.4 s of sums (seconds on a slow machine) away from the page, whose form must answer.
import { computeRipples } from "./ripples";

const data = computeRipples();
(self as unknown as Worker).postMessage(data, [...data.move, ...data.slope, ...data.heights].map((a) => a.buffer));
