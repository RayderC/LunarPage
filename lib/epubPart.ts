// One part (chapter file) of an EPUB, made ready to show inside the app's own page, the way dedicated readers do it:
//  - the HTML is re-written from a parsed tree, keeping only harmless elements and attributes (no scripts, no
//    event handlers, no frames, forms or javascript: links), with picture addresses pointed at /api/read/…/res;
//  - links inside the book become data-lp-href (the reader follows them itself);
//  - the book's stylesheets are scoped to the reading area (.lp-book), so they can't restyle the app, and its
//    fonts are returned separately (@font-face only works at the page level).
// `text` is the part's text exactly as the reader sees it, so search results and highlights line up.
import fs from "fs";
import * as cheerio from "cheerio";
import { readText } from "./zip";
import { resolveHref } from "./epub";

export interface EpubPart {
  html: string;
  css: string;
  fonts: string;
  body: { class: string; style: string; lang: string; dir: string };
  text: string;
}

interface N { type: string; name?: string; attribs?: Record<string, string>; children?: N[]; data?: string }

const VOID = new Set(["area", "br", "col", "hr", "img", "source", "track", "wbr"]);
// Never shown: anything that runs code, loads other pages, takes input, or only belongs in <head>.
const DROP = new Set([
  "script", "noscript", "iframe", "frame", "frameset", "object", "embed", "applet", "form", "input", "button",
  "textarea", "select", "option", "base", "meta", "link", "title", "head", "style", "template", "portal", "dialog",
  "animate", "set", "animatemotion", "animatetransform", "handler", "listener", "foreignobject", "math:annotation-xml",
]);
const URL_ATTRS = new Set(["src", "href", "xlink:href", "poster"]);
const BAD_URL = /^\s*(javascript|vbscript|data\s*:\s*text\/html|file):/i;

const escText = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const escAttr = (s: string) => s.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");

export const resUrl = (bookId: number, p: string) => `/api/read/${bookId}/res/${p.split("/").map(encodeURIComponent).join("/")}`;

/** Keeps an inline style from pinning things over the app. */
const cleanStyle = (s: string) => s.replace(/position\s*:\s*(fixed|sticky)/gi, "position:static").replace(/expression\s*\(|behavior\s*:|-moz-binding/gi, "");

// ---- CSS ----------------------------------------------------------------------------------------------------
function matching(s: string, open: number): [string, number] {
  let depth = 0, q = "";
  for (let j = open; j < s.length; j++) {
    const c = s[j];
    if (q) { if (c === "\\") j++; else if (c === q) q = ""; continue; }
    if (c === '"' || c === "'") q = c;
    else if (c === "{") depth++;
    else if (c === "}" && --depth === 0) return [s.slice(open + 1, j), j + 1];
  }
  return [s.slice(open + 1), s.length];
}

function splitSelectors(head: string): string[] {
  const out: string[] = [];
  let depth = 0, cur = "";
  for (const c of head) {
    if (c === "(" || c === "[") depth++;
    else if (c === ")" || c === "]") depth--;
    if (c === "," && depth === 0) { out.push(cur); cur = ""; } else cur += c;
  }
  out.push(cur);
  return out.map((s) => s.trim()).filter(Boolean);
}

/** html/body selectors become the reading area; everything else is looked for inside it. */
export function scopeSelector(sel: string): string {
  let s = sel.trim().replace(/^(?::root|html)(?![\w-])/i, "").trim().replace(/^>\s*/, "");
  if (/^body(?![\w-])/i.test(s)) s = ".lp-body" + s.slice(4);
  return s ? `.lp-book ${s}` : ".lp-book";
}

export function scopeCss(src: string, fixUrl: (u: string) => string): { css: string; fonts: string[] } {
  const fonts: string[] = [];
  const urls = (s: string) => s.replace(/url\(\s*(['"]?)([^'")]*)\1\s*\)/gi, (_m, _q, u: string) => `url("${fixUrl(u.trim())}")`);
  const decls = (s: string) => cleanStyle(urls(s));
  const walk = (s: string): string => {
    let out = "", i = 0;
    while (i < s.length) {
      const open = s.indexOf("{", i);
      const semi = s.indexOf(";", i);
      if (semi >= 0 && (open < 0 || semi < open)) {
        // A statement (@import, @charset, @namespace) or stray text: dropped.
        i = semi + 1;
        continue;
      }
      if (open < 0) break;
      const head = s.slice(i, open).trim();
      const [inner, end] = matching(s, open);
      i = end;
      if (head.startsWith("@")) {
        const name = head.slice(1).split(/[\s({]/)[0].toLowerCase();
        if (name === "font-face") fonts.push(`@font-face{${urls(inner)}}`);
        else if (["media", "supports", "layer", "container"].includes(name)) out += `${head}{${walk(inner)}}`;
        else if (name.endsWith("keyframes")) out += `${head}{${inner}}`;
        continue; // @page and the rest
      }
      const sels = splitSelectors(head).map(scopeSelector);
      if (sels.length) out += `${sels.join(",")}{${decls(inner)}}\n`;
    }
    return out;
  };
  return { css: walk(src.replace(/\/\*[\s\S]*?\*\//g, "")), fonts };
}

// ---- HTML ---------------------------------------------------------------------------------------------------
/** XHTML writes empty elements as <a id="x"/>, which an HTML parser reads as an open tag. */
function expandSelfClosing(src: string): string {
  return src.replace(/<([a-zA-Z][\w:.-]*)((?:\s+[^\s"'>/=]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s"'>]+))?)*)\s*\/>/g, (_m, tag: string, attrs: string) =>
    VOID.has(tag.toLowerCase()) || ["image", "path", "circle", "rect", "line", "polyline", "polygon", "ellipse", "use", "stop"].includes(tag.toLowerCase())
      ? `<${tag}${attrs}/>` : `<${tag}${attrs}></${tag}>`);
}

export async function renderPart(file: string, bookId: number, href: string): Promise<EpubPart> {
  const src = await readText(file, href);
  if (src == null) throw new Error("That part of the book is missing");
  const $ = cheerio.load(expandSelfClosing(src.replace(/<\?xml[^>]*\?>/, "").replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")));
  const res = (p: string) => resUrl(bookId, p);

  // Styles, in document order: linked sheets and <style> blocks.
  const cssParts: string[] = [];
  const fontParts: string[] = [];
  for (const el of $("link, style").toArray()) {
    const e = el as unknown as N;
    let text: string | null = null, base = href;
    if (e.name === "link") {
      if (!/\bstylesheet\b/i.test(e.attribs?.rel ?? "") || !e.attribs?.href || /^[a-z]+:/i.test(e.attribs.href)) continue;
      base = resolveHref(href, e.attribs.href);
      text = await readText(file, base).catch(() => null);
    } else {
      text = $(el).text();
    }
    if (!text) continue;
    const scoped = scopeCss(text, (u) => (/^data:(image|font|application\/(font|x-font))/i.test(u) ? u : /^[a-z]+:|^\/\//i.test(u) || !u ? "data:," : res(resolveHref(base, u))));
    cssParts.push(scoped.css);
    fontParts.push(...scoped.fonts);
  }

  const texts: string[] = [];
  const ser = (n: N): string => {
    if (n.type === "text") { texts.push(n.data ?? ""); return escText(n.data ?? ""); }
    if (n.type !== "tag" && n.type !== "script" && n.type !== "style") return ""; // comments, directives
    const name = (n.name ?? "").toLowerCase();
    if (DROP.has(name)) return "";
    let attrs = "";
    let link: string | null = null;
    for (const [k0, v] of Object.entries(n.attribs ?? {})) {
      const k = k0.toLowerCase();
      if (k.startsWith("on") || k === "srcset" || k === "formaction" || k === "autofocus" || k === "autoplay" || k === "contenteditable") continue;
      if (!/^[a-z_:][\w:.-]*$/.test(k)) continue;
      if (URL_ATTRS.has(k)) {
        if (BAD_URL.test(v)) continue;
        if (name === "a" && (k === "href" || k === "xlink:href")) {
          if (/^(https?|mailto):/i.test(v)) { attrs += ` data-lp-ext="${escAttr(v)}"`; continue; }
          if (/^[a-z]+:/i.test(v)) continue;
          const [p, hash] = v.split("#");
          link = (p ? resolveHref(href, p) : href) + (hash ? `#${hash}` : "");
          continue;
        }
        if (/^data:image\//i.test(v)) { attrs += ` ${k}="${escAttr(v)}"`; continue; }
        if (/^[a-z]+:|^\/\//i.test(v)) continue; // nothing loads from other sites
        attrs += ` ${k === "xlink:href" && name === "image" ? "href" : k}="${escAttr(res(resolveHref(href, v)))}"`;
        continue;
      }
      if (k === "style") { attrs += ` style="${escAttr(cleanStyle(v))}"`; continue; }
      attrs += ` ${k}="${escAttr(v)}"`;
    }
    if (link != null) attrs += ` data-lp-href="${escAttr(link)}" href="#"`;
    if (name === "video" || name === "audio") attrs += " controls";
    if (VOID.has(name)) return `<${name}${attrs}>`;
    return `<${name}${attrs}>${(n.children ?? []).map(ser).join("")}</${name}>`;
  };

  const body = $("body").first();
  const bodyNode = (body.length ? body[0] : $.root()[0]) as unknown as N;
  const html = (bodyNode.children ?? []).map(ser).join("");
  const htmlEl = $("html").first();
  return {
    html,
    css: cssParts.join("\n"),
    fonts: fontParts.join("\n"),
    body: {
      class: body.attr("class") ?? "",
      style: cleanStyle(body.attr("style") ?? ""),
      lang: body.attr("lang") ?? htmlEl.attr("lang") ?? htmlEl.attr("xml:lang") ?? "",
      dir: body.attr("dir") ?? htmlEl.attr("dir") ?? "",
    },
    text: texts.join(""),
  };
}

const cache = new Map<string, EpubPart>();
/** renderPart, remembered per file version (a few hundred parts at most). */
export async function cachedPart(file: string, bookId: number, href: string): Promise<EpubPart> {
  const key = `${file}|${fs.statSync(file).mtimeMs}|${href}`;
  const hit = cache.get(key);
  if (hit) { cache.delete(key); cache.set(key, hit); return hit; }
  const p = await renderPart(file, bookId, href);
  cache.set(key, p);
  if (cache.size > 300) cache.delete(cache.keys().next().value!);
  return p;
}
