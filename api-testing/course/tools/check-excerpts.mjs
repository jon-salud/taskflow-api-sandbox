#!/usr/bin/env node
/**
 * Excerpt drift check.
 *
 * Every real excerpt in the decks is marked up like:
 *   <figure class="excerpt" data-source="src/auth/login.ts:21-22@763714386b"> … <code><script type="text/template">…
 *
 * For each excerpt this script:
 *   1. Checks the excerpt still matches the file AT THE PINNED COMMIT. That catches copy mistakes.
 *   2. Checks the same lines against the CURRENT main branch (or --ref). That catches drift: the code moved
 *      or changed since the slide was written.
 *
 * Matching is per line, ignoring leading/trailing whitespace. Excerpts marked "(simplified)" in their
 * figcaption (or with data-simplified) only need every excerpt line to appear somewhere in the file,
 * since they leave lines out.
 *
 * Usage:
 *   node tools/check-excerpts.mjs --repo <path-to-source-repo> [--ref origin/main]
 * Exit code 1 if any excerpt is broken at its pinned commit. Drift is reported as a warning.
 */
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative, resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const courseRoot = resolve(here, "..");
const args = process.argv.slice(2);
const opt = (name, dflt) => {
  const i = args.indexOf(name);
  return i >= 0 && i + 1 < args.length ? args[i + 1] : dflt;
};
const rawRepo = opt("--repo", null);
if (!rawRepo) {
  console.error("Missing required --repo <path-to-source-repo>.");
  process.exit(2);
}
const repo = resolve(rawRepo);
if (!existsSync(repo)) {
  console.error(`Source repo does not exist: ${repo}`);
  process.exit(2);
}
try {
  execFileSync("git", ["-C", repo, "rev-parse", "--git-dir"], { stdio: "ignore" });
} catch {
  console.error(`Not a git repository: ${repo}`);
  process.exit(2);
}
const ref = opt("--ref", "HEAD");
try {
  execFileSync("git", ["-C", repo, "rev-parse", "--verify", ref], { stdio: "ignore" });
} catch {
  console.error(`Git ref not found in ${repo}: ${ref}`);
  process.exit(2);
}

function htmlFiles(dir) {
  return readdirSync(dir).flatMap((f) => {
    const p = join(dir, f);
    if (f === "assets" || f === "node_modules" || f.startsWith(".")) return [];
    return statSync(p).isDirectory() ? htmlFiles(p) : f.endsWith(".html") ? [p] : [];
  });
}

const decode = (s) =>
  s.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, "&");

function excerpts(file) {
  const html = readFileSync(file, "utf8");
  const out = [];
  const re = /<figure\b[^>]*class="[^"]*\bexcerpt\b[^"]*"[^>]*>([\s\S]*?)<\/figure>/g;
  for (let m; (m = re.exec(html)); ) {
    const tag = m[0].slice(0, m[0].indexOf(">") + 1);
    const src = tag.match(/data-source="([^"]+)"/)?.[1];
    if (!src) continue;
    const body = m[1];
    const tpl = body.match(/<script type="text\/template">([\s\S]*?)<\/script>/)?.[1];
    const code = tpl ?? decode(body.match(/<code[^>]*>([\s\S]*?)<\/code>/)?.[1] ?? "");
    const simplified = /data-simplified/.test(tag) || /simplified/i.test(body.match(/<figcaption>([\s\S]*?)<\/figcaption>/)?.[1] ?? "");
    const line = html.slice(0, m.index).split("\n").length;
    out.push({ file, line, src, code, simplified });
  }
  return out;
}

function parseSource(src) {
  const m = src.match(/^(.+?):(\d+)(?:-(\d+))?@([0-9a-f]{7,40})$/);
  if (!m) return null;
  return { path: m[1], from: +m[2], to: +(m[3] ?? m[2]), commit: m[4] };
}

const cache = new Map();
function fileAt(commit, path) {
  const k = commit + ":" + path;
  if (!cache.has(k)) {
    try {
      cache.set(k, execFileSync("git", ["-C", repo, "show", k], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).split("\n"));
    } catch {
      cache.set(k, null);
    }
  }
  return cache.get(k);
}

const norm = (l) => l.trim();
const meaningful = (code) =>
  code
    .split("\n")
    .map(norm)
    .filter((l) => l && !/^\/\/\s*…/.test(l) && l !== "…" && !/^\/\/ …other/.test(l));

/** Every excerpt line must appear, in order, within the cited range (or anywhere, for simplified). */
function matches(lines, ex, from, to) {
  const want = meaningful(ex.code);
  if (!want.length) return ["(empty excerpt after stripping elisions)"];
  // Allow excerpts to end mid-block (e.g. a closing brace beyond the range): search 3 lines past the end.
  const hay = (ex.simplified ? lines : lines.slice(from - 1, to + 3)).map(norm);
  let pos = 0;
  const missing = [];
  for (const w of want) {
    const i = hay.findIndex((h, j) => j >= pos && (h === w || h.startsWith(w) || (w.length > 12 && h.includes(w))));
    if (i < 0) missing.push(w);
    else pos = i + 1;
  }
  return missing;
}

/**
 * Fallback for excerpts reflowed to fit a slide ("wrapped" in the caption): ignore all whitespace, split the
 * excerpt at lines containing "…" (elided code), and require each remaining chunk to appear in order.
 */
function matchesIgnoringLayout(lines, ex, from, to) {
  const squash = (t) => t.replace(/[\s,]+/g, ""); // commas too: reflowing moves trailing commas
  const hay = squash((ex.simplified ? lines : lines.slice(from - 1, to + 3)).join("\n"));
  const chunks = [];
  let cur = [];
  for (const rawLine of ex.code.split("\n")) {
    // Simplified excerpts leave lines out, so every line is its own chunk.
    // "…" or /* note */ stands for code that was left out; strip inline /* note */ comments instead of dropping code on the same line.
    const parts = rawLine.split(/\/\*.*?\*\//g);
    const hasNote = parts.length > 1;
    const l = parts.join(" ").trim();
    const elided = rawLine.includes("…") || (hasNote && !l);
    if (elided || hasNote || ex.simplified) {
      if (cur.length) chunks.push(cur.join("\n"));
      cur = [];
      if (!rawLine.includes("…")) {
        for (const p of parts) {
          const t = p.trim();
          if (t) chunks.push(t);
        }
      }
    } else cur.push(l);
  }
  if (cur.length) chunks.push(cur.join("\n"));
  const squashedChunks = chunks.map(squash).filter(Boolean);
  if (!squashedChunks.length) return ["(empty excerpt after stripping elisions)"];
  let pos = 0;
  const missing = [];
  for (const c of squashedChunks) {
    const i = hay.indexOf(c, pos);
    if (i < 0) missing.push(c.slice(0, 80));
    else pos = i + c.length;
  }
  return missing;
}
const check = (lines, ex, from, to) => {
  const m = matches(lines, ex, from, to);
  return m.length ? matchesIgnoringLayout(lines, ex, from, to) : m;
};

let broken = 0, drift = 0, ok = 0;
for (const f of htmlFiles(courseRoot)) {
  for (const ex of excerpts(f)) {
    const where = `${relative(courseRoot, ex.file)}:${ex.line}`;
    const s = parseSource(ex.src);
    if (!s) {
      console.log(`✗ ${where}  bad data-source "${ex.src}" (expected path:from-to@commit)`);
      broken++;
      continue;
    }
    const pinned = fileAt(s.commit, s.path);
    if (!pinned) {
      console.log(`✗ ${where}  ${s.path} not found at ${s.commit}`);
      broken++;
      continue;
    }
    const miss = check(pinned, ex, s.from, s.to);
    if (miss.length) {
      console.log(`✗ ${where}  ${s.path}:${s.from}-${s.to}@${s.commit} doesn't contain:\n    ${miss.slice(0, 3).join("\n    ")}`);
      broken++;
      continue;
    }
    const now = fileAt(ref, s.path);
    const missNow = now ? check(now, ex, s.from, s.to) : ["(file no longer exists)"];
    if (missNow.length) {
      console.log(`⚠ ${where}  drifted at ${ref}: ${s.path}:${s.from}-${s.to}\n    ${missNow.slice(0, 2).join("\n    ")}`);
      drift++;
    } else ok++;
  }
}
console.log(`\n${ok} ok · ${drift} drifted (update the slide) · ${broken} broken (fix the slide)`);
process.exit(broken ? 1 : 0);
