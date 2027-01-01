// Where the page leads. One place for each address.

/** Every golden button, without a script: the price. With one it opens the purchase over the page (`buy/`). */
export const BUY = "#price";
/** The planner of somebody who has it and is signed in. */
export const OPEN = "/app/";
/** For somebody who has the planner already. */
export const SIGN_IN = "/app/signin";
/** This site's own pages (`web/chill/<page>/`); its host answers them before todopia's of the same name. */
export const LEGAL = { privacy: "/privacy", terms: "/terms", refunds: "/refund" } as const;
/** Who sells on this site and takes the payment (todopia.app has another); the legal pages name it, too, and `chill.test.ts` compares. */
export const SELLER = "Dodo Payments";
export const SUPPORT = "support@chillplanner.com";
export const ORIGIN = "https://chillplanner.com";
