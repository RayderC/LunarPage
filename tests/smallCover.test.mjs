import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import sharp from "sharp";
import { smallCover, smallName } from "../lib/smallCover.ts";
import { sendFile } from "../lib/sendFile.ts";
import { png, tmpDir } from "./helpers.mjs";

test("a big cover gets one small copy, remade when the cover changes", async () => {
  const f = path.join(tmpDir(), "7.png");
  fs.writeFileSync(f, png(1200, 1800));
  const [a, b] = await Promise.all([smallCover(f), smallCover(f)]);
  assert.equal(a, smallName(f));
  assert.equal(b, a);
  const m = await sharp(fs.readFileSync(a)).metadata();
  assert.deepEqual([m.format, m.width, m.height], ["webp", 480, 720]);
  fs.writeFileSync(f, png(600, 600));
  fs.utimesSync(f, new Date(), new Date(Date.now() + 5000));
  await smallCover(f);
  assert.equal((await sharp(fs.readFileSync(a)).metadata()).height, 480);
  assert.deepEqual(fs.readdirSync(path.dirname(f)).sort(), ["7.png", "7.png.small.webp"]);
});

test("a cover that can't be read is sent as it is", async () => {
  const f = path.join(tmpDir(), "8.jpg");
  fs.writeFileSync(f, "not a picture");
  assert.equal(await smallCover(f), f);
  assert.deepEqual(fs.readdirSync(path.dirname(f)), ["8.jpg"]);
});

test("an unchanged file answers 304, a range request still gets its bytes", async () => {
  const f = path.join(tmpDir(), "9.png");
  fs.writeFileSync(f, png());
  const ask = (headers) => sendFile(f, new Request("http://x/", { headers }));
  const first = ask({});
  assert.equal(first.status, 200);
  await first.arrayBuffer();
  const since = first.headers.get("last-modified");
  assert.equal(ask({ "if-modified-since": since }).status, 304);
  const old = ask({ "if-modified-since": new Date(0).toUTCString() });
  assert.equal(old.status, 200);
  await old.arrayBuffer();
  const part = ask({ "if-modified-since": since, range: "bytes=0-3" });
  assert.equal(part.status, 206);
  assert.equal((await part.arrayBuffer()).byteLength, 4);
});
