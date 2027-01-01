// Every emoji and the words it is found by, in the languages of the life pages:
//   src/lib/life/emoji/all.json            the emoji by groups, in Unicode's order
//   src/lib/life/words/<language>/emoji.json   the groups' names, and a line for each emoji: its name, a tab, other words
// The sources are data of Unicode (CLDR annotations, licence Unicode-3.0) and unicode-emoji-json (MIT). They are no
// dependency: fetch them once into a directory and run this again when a new Unicode comes.
//   for p in cldr-annotations-full cldr-annotations-derived-full cldr-misc-full unicode-emoji-json; do npm pack $p; … tar xzf …; done
//   node scripts/emoji-words.mjs <directory>
import { readdirSync, readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";

/** What phones of the last years can draw; a newer one is an empty box on somebody's other device. */
const NEWEST = 15.1;
/** Where our language has another name in CLDR. */
const CLDR = { nb: "no", sr: "sr-Latn" };

const LABELS = {
  smileys_emotion: "smiley",
  people_body: "person",
  animals_nature: "animals_nature",
  food_drink: "food_drink",
  travel_places: "travel_places",
  activities: "activities",
  objects: "objects",
  symbols: "symbols",
  flags: "flags",
};

const from = process.argv[2];
if (!from) throw new Error("usage: node scripts/emoji-words.mjs <directory with the packages>");
const read = (...path) => JSON.parse(readFileSync(join(from, ...path), "utf8"));
const bare = (emoji) => emoji.replaceAll("\ufe0f", "");

const groups = read("unicode-emoji-json", "data-by-group.json").map(({ slug, emojis }) => ({
  id: slug,
  emoji: emojis.filter((one) => Number(one.emoji_version) <= NEWEST).map((one) => one.emoji),
}));
mkdirSync("src/lib/life/emoji", { recursive: true });
writeFileSync("src/lib/life/emoji/all.json", `${JSON.stringify(groups.map(({ id, emoji }) => ({ id, emoji: emoji.join(" ") })), null, 1)}\n`);

function wordsOf(name) {
  const own = read("cldr-annotations-full", "annotations", name, "annotations.json").annotations.annotations;
  const derived = read("cldr-annotations-derived-full", "annotationsDerived", name, "annotations.json").annotationsDerived.annotations;
  return new Map([...Object.entries(derived), ...Object.entries(own)].map(([emoji, words]) => [bare(emoji), words]));
}
/** A few languages have no names of flags: their countries have. */
function flagOf(emoji, regions) {
  const letters = [...emoji].map((one) => one.codePointAt(0) - 0x1f1e6);
  if (letters.length !== 2 || letters.some((one) => one < 0 || one > 25)) return undefined;
  return { tts: [regions.of(String.fromCharCode(...letters.map((one) => one + 65)))] };
}
const english = wordsOf("en");

const all = groups.flatMap(({ emoji }) => emoji);
for (const language of readdirSync("src/lib/life/words", { withFileTypes: true }).filter((one) => one.isDirectory()).map((one) => one.name)) {
  const name = CLDR[language] ?? language;
  const said = wordsOf(name);
  const regions = new Intl.DisplayNames([language], { type: "region" });
  let missing = 0;
  const lines = all.map((emoji) => {
    const words = said.get(bare(emoji)) ?? flagOf(emoji, regions) ?? english.get(bare(emoji));
    if (!words?.tts) missing += 1;
    const title = words?.tts?.[0] ?? "";
    const known = new Set(title.toLowerCase().split(/[\s:,]+/));
    const others = new Set((words?.default ?? []).flatMap((word) => word.toLowerCase().split(/\s+/)).filter((word) => !known.has(word)));
    return [title, [...others].join(" ")].join("\t").trimEnd();
  });
  const labels = read("cldr-misc-full", "main", name, "characterLabels.json").main[name].characterLabels;
  const names = groups.map(({ id }) => labels[LABELS[id]] ?? "");
  writeFileSync(join("src/lib/life/words", language, "emoji.json"), `${JSON.stringify({ groups: names, emoji: lines.join("\n") }, null, 1)}\n`);
  console.log(language, `${all.length} emoji, ${missing} without words`);
}
