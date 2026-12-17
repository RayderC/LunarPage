// node --import ./tests/register.mjs scripts/try-part.mjs <folder of epubs>: renders every part of every book
// and reports problems (dangerous leftovers, empty parts, timing).
import fs from "node:fs";
import path from "node:path";
import { readEpub } from "../lib/epub.ts";
import { renderPart } from "../lib/epubPart.ts";

const files = [];
const walk = (d) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const f = path.join(d, e.name); if (e.isDirectory()) walk(f); else if (/\.epub$/i.test(e.name)) files.push(f); } };
walk(process.argv[2]);
let parts = 0, bad = 0, ms = 0;
for (const f of files) {
  const info = await readEpub(f);
  let css = 0, chars = 0;
  for (const p of info.spine) {
    const t = Date.now();
    const r = await renderPart(f, 1, p.href);
    ms += Date.now() - t; parts++;
    css += r.css.length; chars += r.text.length;
    if (/<script|\son\w+=|javascript:/i.test(r.html)) { bad++; console.log("UNSAFE", f, p.href); }
  }
  console.log(`${path.basename(f).slice(0, 50).padEnd(50)} parts ${String(info.spine.length).padStart(3)} text ${String(chars).padStart(8)} css ${css}`);
}
console.log({ books: files.length, parts, unsafe: bad, avgMs: +(ms / parts).toFixed(1) });
