Letters of our European languages beyond Latin-1, cut out of the `latin-ext` files of @fontsource-variable/fraunces and
figtree: half their size. To make them again (a new language, a new version), with fonttools and brotli:

    pyftsubset <package>/files/fraunces-latin-ext-opsz-normal.woff2 --unicodes=<the unicode-range in ../fonts.css> \
      --layout-features='*' --flavor=woff2 --output-file=fraunces-europe-opsz.woff2

Their names matter: the service worker fetches `figtree-europe` in advance and the others from their first use (`i18n/offline.ts`).

`kaisei-ja` and `gowun-ko`, each with a second file for the landing, are the headlines of Japanese and Korean, cut to the letters of our own texts
by `node scripts/letters.mjs <path of pyftsubset>`; `scripts/fonts.test.mjs` says when that is due. Why these two: `docs/i18n/ja.md` and `ko.md`.

`fraunces-europe-soft.woff2` is for the landing, whose headlines have soft corners. Licence: SIL OFL 1.1, beside this file.

Every rule in `../fonts.css` and in `landing.css` names its `unicode-range`, and none of a latin file promises loose accents (U+0300-036F): a
browser asks the last rule first, and `fraunces-latin` would draw `ś` as an `s` with an accent beside it. `scripts/fonts.test.mjs` holds the
letters of all thirty languages against the files; add a new language's letters there.
