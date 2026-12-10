#!/usr/bin/env node
/**
 * Builds the search index: assets/js/search-index.js (window.SEARCH_INDEX = {...}).
 *
 * Why a generated file? The course runs from file://, where a page can't fetch other local files, so the browser
 * can't crawl the decks itself. A <script> tag can load a generated file, so the index is built ahead of time.
 *
 *   PW_FROM=<folder with playwright in node_modules> node tools/build-search-index.mjs   # build
 *   node tools/build-search-index.mjs --check                                            # exit 1 if stale (no browser)
 *
 * One entry per slide (go-deeper slides included), plus one per "## " section of each labs/*.md file.
 * Each deck is opened in a headless browser so the slide numbers match Reveal's own (#/h/v) exactly.
 * Rebuild after changing any deck, lab or course.config.js. The audit fails while the index is stale.
 */
import { createRequire } from "node:module";
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync, readdirSync, existsSync } from "node:fs";
import { join, resolve, dirname, relative } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import vm from "node:vm";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const OUT = join(root, "assets/js/search-index.js");
const sandbox = { window: {} };
vm.runInNewContext(readFileSync(join(root, "assets/js/course.config.js"), "utf8"), sandbox);
const CFG = sandbox.window.COURSE_CONFIG;
const built = CFG.modules.filter((m) => CFG.built.includes(m.id));
const labs = existsSync(join(root, "labs")) ? readdirSync(join(root, "labs")).filter((f) => f.endsWith(".md")).sort() : [];

/** Hash of everything the index is built from: config, built decks, labs. */
function sourceHash() {
  const h = createHash("sha256");
  for (const p of ["assets/js/course.config.js", ...built.map((m) => m.href), ...labs.map((f) => "labs/" + f)]) {
    h.update(p + "\0" + (existsSync(join(root, p)) ? readFileSync(join(root, p)) : "") + "\0");
  }
  return h.digest("hex").slice(0, 16);
}

if (process.argv.includes("--check")) {
  const cur = existsSync(OUT) ? readFileSync(OUT, "utf8").match(/"hash":\s*"([0-9a-f]+)"/)?.[1] : null;
  const want = sourceHash();
  if (cur === want) {
    console.log("search index is up to date");
    process.exit(0);
  }
  console.log(cur ? "search index is STALE: rebuild with tools/build-search-index.mjs" : "search index is missing");
  process.exit(1);
}

function loadPlaywright() {
  for (const base of [process.env.PW_FROM, process.cwd(), root].filter(Boolean)) {
    const req = createRequire(join(resolve(base), "package.json"));
    for (const name of ["playwright", "@playwright/test"]) {
      try {
        return req(name);
      } catch {}
    }
  }
  console.error("Playwright not found. Set PW_FROM to a folder whose node_modules contains playwright.");
  process.exit(2);
}

/** Identifiers too generic to be worth an API entry. Extend per course with search.apiIgnore in course.config.js. */
const IGNORE = new Set(
  [
    "then", "catch", "finally", "push", "pop", "map", "forEach", "reduce", "some", "every", "log", "warn", "error", "slice",
    "splice", "join", "split", "replace", "trim", "toString", "toLowerCase", "toUpperCase", "includes", "indexOf", "keys",
    "values", "entries", "from", "parse", "stringify", "resolve", "reject", "require", "call", "apply", "bind", "add", "get",
    "set", "has", "delete", "assign", "test", "exec", "match", "startsWith", "endsWith", "padStart", "now", "max", "min",
    "floor", "round", "random", "Number", "String", "Boolean", "Array", "Object", "Promise", "Date", "Error", "RegExp",
    "if", "for", "while", "switch", "return", "function", "constructor", "super", "async", "await", "new", "typeof",
    "length", "name", "value", "type", "id", "key",
    ...(CFG.search?.apiIgnore ?? []),
  ].map((s) => s.toLowerCase())
);

/** Runs inside each deck page: extracts one record per leaf slide. */
function extract({ ignore }) {
  const ignoreSet = new Set(ignore);
  const clean = (s) => s.replace(/\s+/g, " ").trim();
  const ident = /^[A-Za-z$][\w$]*$/;
  const keep = (id) => id.length >= 3 && !id.startsWith("_") && !ignoreSet.has(id.toLowerCase());

  function apisFrom(code, inline) {
    const out = new Set();
    // Local variable names aren't APIs (function/class declarations are kept: they're what a slide teaches)
    const declared = new Set([...code.matchAll(/\b(?:let|const|var)\s+([A-Za-z$][\w$]*)/g)].map((m) => m[1]));
    for (const m of code.matchAll(/\.([A-Za-z$][\w$]*)\s*\(/g)) out.add(m[1]); // .method(
    for (const m of code.matchAll(/(?:^|[^\w$.])([A-Za-z$][\w$]*)\s*\(/g)) out.add(m[1]); // call(   e.g. expect( test.describe(
    for (const m of code.matchAll(/(?:^|[\s{,])([a-z][\w$]*[A-Z][\w$]*)\s*:/g)) out.add(m[1]); // configKey:
    for (const m of (code + " " + inline.join(" ")).matchAll(/(^|\s|["'`(])(@[A-Z][\w-]*)/g)) out.add(m[2]); // @Tags
    for (const t of inline) {
      const s = t.replace(/\(.*$/, "").replace(/^\./, "").trim(); // `getByRole()` / `.toPass` / `storageState`
      if (ident.test(s) && /[a-z][A-Z]/.test(s)) out.add(s);
      for (const m of t.matchAll(/\.([A-Za-z$][\w$]*)\s*\(/g)) out.add(m[1]);
    }
    return [...out].filter((a) => (a.startsWith("@") || keep(a)) && !declared.has(a));
  }

  const records = [];
  const horizontals = [...document.querySelectorAll(".reveal .slides > section")];
  horizontals.forEach((hs, h) => {
    const verticals = [...hs.querySelectorAll(":scope > section")];
    (verticals.length ? verticals : [hs]).forEach((s, v) => {
      const notes = clean(s.querySelector(":scope > aside.notes")?.textContent ?? "");
      const codeEls = [...s.querySelectorAll("pre code")];
      const code = codeEls.map((c) => c.textContent).join("\n");
      const inline = [...s.querySelectorAll(":not(pre) > code")].map((c) => c.textContent);
      const body = s.cloneNode(true);
      body.querySelectorAll("aside.notes, details.explain, pre, script, style, .feedback, .badge, .mermaid, .complete-panel, .options").forEach((e) => e.remove());
      // Separate table cells, list items and blocks, so "getByRole" + "1,250" doesn't read as "getByRole1,250"
      body.querySelectorAll("td, th, li, p, div, h1, h2, h3, dt, dd, figcaption, br").forEach((e) => e.after(" "));
      const title = clean(s.querySelector("h1, h2")?.textContent ?? s.querySelector(".q")?.textContent ?? "");
      const kicker = clean(s.querySelector(".kicker")?.textContent ?? "");
      const types = new Set();
      if (s.classList.contains("title-slide")) types.add("overview");
      if (s.querySelector(".check[data-check]")) types.add("check");
      if (v > 0 || /go deeper/i.test(kicker)) types.add("deeper");
      if (s.querySelector(".callout.try") || /hands-on|try it/i.test(kicker)) types.add("hands-on");
      if (s.querySelector("figure.excerpt")) types.add("example");
      if (s.querySelector(".bad-code, .callout.warn")) types.add("mistake");
      if (!types.size) types.add("concept");
      const tagged = [s.dataset.tags, s.parentElement?.closest("section")?.dataset.tags].filter(Boolean).join(",");
      records.push({
        h,
        v,
        title: title || kicker,
        kicker,
        text: clean(body.textContent).slice(0, 2500),
        code: clean(code).slice(0, 2500),
        notes: notes.slice(0, 2000),
        apis: apisFrom(code, inline),
        terms: [...s.querySelectorAll("dfn, .ts-decoder dt")].map((d) => clean(d.textContent)).filter(Boolean),
        types: [...types],
        tags: tagged.split(",").map((t) => t.trim().toLowerCase()).filter(Boolean),
        level: s.dataset.level ?? s.parentElement?.closest("section")?.dataset.level ?? "",
      });
    });
  });
  return records;
}

const { chromium } = loadPlaywright();
const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 } });
const docs = [];
for (const m of built) {
  const p = await ctx.newPage();
  const errs = [];
  p.on("pageerror", (e) => errs.push(e.message));
  await p.goto(pathToFileURL(join(root, m.href)).href + "?mode=present");
  await p.waitForFunction(() => window.pwtDeck?.isReady?.(), null, { timeout: 15000 });
  const recs = await p.evaluate(extract, { ignore: [...IGNORE] });
  if (errs.length) console.warn(`  ! ${m.href}: ${errs[0]}`);
  for (const r of recs) {
    docs.push({
      id: `${m.id}:${r.h}.${r.v}`,
      module: m.id,
      mcode: m.code,
      moduleTitle: m.title,
      track: m.track,
      path: m.href,
      hash: r.v ? `#/${r.h}/${r.v}` : `#/${r.h}`,
      slide: `${r.h + 1}${r.v ? "." + r.v : ""}`,
      ...r,
    });
  }
  console.log(`  ${m.href}: ${recs.length} slides`);
  await p.close();
}
await browser.close();

// Labs: one record per "## " section
for (const f of labs) {
  // Lab files are named <module-id>-<slug>.md so they group under their module. HTML comments are authoring notes, not content.
  const md = readFileSync(join(root, "labs", f), "utf8").replace(/<!--[\s\S]*?-->/g, "");
  const byIdLen = [...CFG.modules].sort((a, b) => b.id.length - a.id.length);
  const m =
    byIdLen.find((x) => f.startsWith(x.id + "-") || f === x.id + ".md") ??
    byIdLen.find((x) => f.startsWith(x.id));
  const parts = md.split(/^## /m);
  const docTitle = (parts[0].match(/^# (.+)$/m)?.[1] ?? f).trim();
  parts.forEach((part, i) => {
    const heading = i === 0 ? docTitle : part.split("\n")[0].trim();
    const body = (i === 0 ? part.replace(/^# .+$/m, "") : part.split("\n").slice(1).join("\n"));
    const code = [...body.matchAll(/```[\w-]*\n([\s\S]*?)```/g)].map((x) => x[1]).join("\n");
    const text = body.replace(/```[\s\S]*?```/g, " ").replace(/<[^>]+>/g, " ").replace(/[#*_>|`-]+/g, " ").replace(/\s+/g, " ").trim();
    if (!text && !code) return;
    const inline = [...body.replace(/```[\s\S]*?```/g, "").matchAll(/`([^`]+)`/g)].map((x) => x[1]);
    const apis = new Set();
    for (const x of code.matchAll(/\.([A-Za-z$][\w$]*)\s*\(/g)) apis.add(x[1]);
    for (const t of inline) {
      const s = t.replace(/\(.*$/, "").replace(/^\./, "").trim();
      if (/^[A-Za-z$][\w$]*$/.test(s) && /[a-z][A-Z]/.test(s)) apis.add(s);
    }
    docs.push({
      id: `lab:${f}:${i}`,
      module: m?.id ?? "",
      mcode: m?.code ?? "Lab",
      moduleTitle: m ? m.title : docTitle,
      track: m?.track ?? "",
      path: "labs/" + f,
      hash: "",
      slide: "",
      h: 0,
      v: 0,
      title: i === 0 ? docTitle : `${docTitle} · ${heading}`,
      kicker: "Lab brief",
      text: text.slice(0, 2500),
      code: code.replace(/\s+/g, " ").slice(0, 2500),
      notes: "",
      apis: [...apis].filter((a) => a.length >= 3 && !a.startsWith("_") && !IGNORE.has(a.toLowerCase())),
      terms: [],
      types: ["lab"],
      tags: [],
      level: "",
    });
  });
}

const index = { version: 1, hash: sourceHash(), builtAt: new Date().toISOString(), count: docs.length, docs };
writeFileSync(OUT, "/* Generated by tools/build-search-index.mjs. Do not edit; rebuild instead. */\nwindow.SEARCH_INDEX = " + JSON.stringify(index) + ";\n");
const apiCount = new Set(docs.flatMap((d) => d.apis)).size;
console.log(`\n${docs.length} entries (${apiCount} distinct APIs) → ${relative(root, OUT)} (${Math.round(readFileSync(OUT).length / 1024)} KB)`);
