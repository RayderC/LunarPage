// Dev helper: prints what LunarPage reads from each EPUB in a folder. node --import ./tests/register.mjs scripts/try-epub.mjs <dir>
import fs from "node:fs";
import path from "node:path";
import { readEpub, countWords } from "../lib/epub.ts";
const dir = process.argv[2];
const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)]);
for (const f of walk(dir).filter((f) => f.endsWith(".epub"))) {
  try {
    const t = Date.now();
    const i = await readEpub(f);
    const w = await countWords(f, i.spine);
    console.log(JSON.stringify({ f: path.basename(f), title: i.title, author: i.author, series: i.series, idx: i.seriesIndex, isbn: i.isbn, cover: i.coverHref, parts: i.spine.length, toc: i.toc.length, toc0: i.toc[0]?.title + "@" + i.toc[0]?.part, tags: i.tags.slice(0, 3), desc: i.description.slice(0, 50), pub: i.published, words: w, ms: Date.now() - t }));
  } catch (e) { console.log(path.basename(f), "ERROR", e.message); }
}
