// Covers inside books can be several megabytes; pages show them a few hundred pixels wide. This keeps a small copy
// next to each cover, made the first time it's asked for and again when the cover changes.
import fs from "fs";

const WIDTH = 480;
export const smallName = (cover: string) => `${cover}.small.webp`;

const making = new Map<string, Promise<string>>();

/** The small copy of `cover` (a full path), or the cover itself when it can't be shrunk. */
export async function smallCover(cover: string): Promise<string> {
  const small = smallName(cover);
  try {
    const [a, b] = await Promise.all([fs.promises.stat(cover), fs.promises.stat(small).catch(() => null)]);
    if (b && b.mtimeMs >= a.mtimeMs) return small;
  } catch { return cover; }
  let job = making.get(small);
  if (!job) {
    job = (async () => {
      const tmp = `${small}.${process.pid}.tmp`;
      try {
        // Loaded only here, so a server where sharp can't run still starts and just sends the full covers.
        const { default: sharp } = await import("sharp");
        await sharp(cover).rotate().resize({ width: WIDTH, withoutEnlargement: true }).webp({ quality: 80 }).toFile(tmp);
        await fs.promises.rename(tmp, small);
        return small;
      } catch (e) {
        console.warn("[cover] couldn't make a small copy:", (e as Error).message);
        await fs.promises.rm(tmp, { force: true });
        return cover;
      }
    })().finally(() => making.delete(small));
    making.set(small, job);
  }
  return job;
}
