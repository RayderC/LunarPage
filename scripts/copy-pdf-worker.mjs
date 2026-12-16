// PDF.js renders in a web worker loaded from /pdf.worker.min.mjs; copy it out of node_modules before a build.
import fs from "node:fs";
fs.copyFileSync(new URL("../node_modules/pdfjs-dist/build/pdf.worker.min.mjs", import.meta.url), new URL("../public/pdf.worker.min.mjs", import.meta.url));
