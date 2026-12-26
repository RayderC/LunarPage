import type { NextConfig } from "next";
import path from "path";

const isDev = process.env.NODE_ENV !== "production";

const securityHeaders = [
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "X-Frame-Options", value: "SAMEORIGIN" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
  {
    key: "Content-Security-Policy",
    value: [
      "default-src 'self'",
      // Next.js requires unsafe-inline for its hydration scripts and styles.
      // wasm-unsafe-eval: PDF.js decodes some image formats in WebAssembly.
      `script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval'${isDev ? " 'unsafe-eval'" : ""}`,
      "style-src 'self' 'unsafe-inline'",
      // Covers come from /api/cover; search results' covers through /api/proxy-img.
      "img-src 'self' data: blob:",
      // SSE progress stream + API calls are same-origin; ws/wss for Next.js HMR in dev.
      `connect-src 'self'${isDev ? " wss: ws:" : ""}`,
      "font-src 'self' data:",
      // The reader shows book pages in a frame from this site.
      "frame-src 'self'",
      "worker-src 'self' blob:",
      "frame-ancestors 'none'",
      "base-uri 'self'",
      "form-action 'self'",
    ].join("; "),
  },
];

const nextConfig: NextConfig = {
  output: "standalone",
  poweredByHeader: false,
  serverExternalPackages: ["better-sqlite3", "yauzl", "undici", "sharp"],
  // sharp loads its image library from disk at run time, which the file tracer can't see.
  outputFileTracingIncludes: { "/api/cover/*": ["./node_modules/@img/**/*"] },
  // Fix Turbopack workspace root detection when next is not at the filesystem root.
  turbopack: {
    root: path.resolve(__dirname),
  },
  async headers() {
    return [
      {
        // Book pages (/api/read/<id>/res/…) send their own, stricter headers that allow framing by the app.
        source: "/((?!api/read/[^/]+/res/).*)",
        headers: securityHeaders,
      },
    ];
  },
};

export default nextConfig;
