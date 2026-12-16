export async function register() {
  // Only in the Node.js server (not the edge runtime or the build).
  if (process.env.NEXT_RUNTIME !== "nodejs") return;

  const { ensureDefaultLibrary, scanAll } = await import("./lib/library");
  const { startWorker } = await import("./lib/downloads");
  const { ensureVapidKeys } = await import("./lib/webpush");

  try { ensureDefaultLibrary(); } catch (e) { console.error("[startup] library:", e); }
  try { ensureVapidKeys(); } catch (e) { console.warn("[startup] vapid:", e); }
  startWorker();

  // Scan the library folders soon after start, then every 30 minutes, so books copied in by hand show up.
  const scan = () => scanAll().catch((e) => console.warn("[scan] failed:", e));
  setTimeout(scan, 5_000).unref();
  setInterval(scan, 30 * 60 * 1000).unref();

  // The nightly backup, the daily update check and cleanup, each hour.
  const { nightlyBackup } = await import("./lib/backupCore");
  const { backupConfig } = await import("./lib/backup");
  const { checkForUpdate } = await import("./lib/updateCore");
  const { uploadStage, purgeWork } = await import("./lib/ingest");
  const jobs = async () => {
    await nightlyBackup(backupConfig).catch((e) => console.error("[backup] nightly copy failed", e));
    await checkForUpdate("rayderc/lunarpage");
    try { uploadStage().purgeStale(); purgeWork(); } catch (e) { console.warn("[upload] cleanup:", e); }
  };
  setTimeout(jobs, 60_000).unref();
  setInterval(jobs, 60 * 60 * 1000).unref();
}
