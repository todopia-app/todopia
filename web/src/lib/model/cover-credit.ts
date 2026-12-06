// The credit of an Unsplash cover (task cover spec A18, Unsplash's attribution guideline): the links
// "Photo by <name> on Unsplash" names, both with the UTM parameters. Pure. Split from `cover.ts`
// because only the lazy cover picker (its tiles and the editor strip's controls) reads it, so the
// shell, which has `cover.ts`, does not carry it.

/** Unsplash's attribution parameters on every link to it (their guidelines; A18). */
export const UTM = "utm_source=todopia&utm_medium=referral";

/** The photographer's profile and Unsplash's home, both with the UTM parameters (A18). */
export function unsplashCredit(cover: { authorName: string; authorUsername: string }): { name: string; profile: string; unsplash: string } {
  return {
    name: cover.authorName,
    profile: `https://unsplash.com/@${encodeURIComponent(cover.authorUsername)}?${UTM}`,
    unsplash: `https://unsplash.com/?${UTM}`,
  };
}
