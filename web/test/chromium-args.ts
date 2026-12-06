/**
 * Chromium's launch arguments for every test browser (`vitest.config.ts`, `playwright.config.ts`).
 *
 * On Linux, Chromium takes the `pointer` / `hover` media features from the input devices it finds. A CI runner
 * (GitHub Actions, ADR 0066) has none, so it reports `pointer: none` and `hover: none`, and every desktop rule (a row's
 * hover reveal, `(hover: hover) and (pointer: fine)`) is off. The tests assume the desktop they run on, with a mouse, as
 * Chromium on macOS reports. The touch specs emulate their own device (`hasTouch`), which overrides these.
 */
export const CHROMIUM_ARGS: string[] =
  process.platform === "linux"
    ? ["--blink-settings=primaryPointerType=4,availablePointerTypes=4,primaryHoverType=2,availableHoverTypes=2"]
    : [];
