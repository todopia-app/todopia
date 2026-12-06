// The landing's loops (`video[data-loop]`, short muted clips of the demo) play only while near the screen, so a visit
// downloads the ones it reaches and no clip runs out of sight. The page shows each loop's still until this script
// marks the root `loops` (no script, no loops: the stills stand); with reduced motion the CSS keeps the stills and
// nothing plays. Independent of the other landing scripts.

const loops = [...document.querySelectorAll<HTMLVideoElement>("video[data-loop]")];
const still = window.matchMedia("(prefers-reduced-motion: reduce)");

if (loops.length && "IntersectionObserver" in window) {
  document.documentElement.classList.add("loops");
  const near = new Set<HTMLVideoElement>();

  const sync = (video: HTMLVideoElement) => {
    if (near.has(video) && !still.matches) video.play().catch(() => {});
    else video.pause();
  };

  const seen = new IntersectionObserver(
    (entries) => {
      for (const entry of entries) {
        const video = entry.target as HTMLVideoElement;
        if (entry.isIntersecting) near.add(video);
        else near.delete(video);
        sync(video);
      }
    },
    { rootMargin: "300px 0px" },
  );

  for (const video of loops) seen.observe(video);
  still.addEventListener("change", () => loops.forEach(sync));
}
