#!/usr/bin/env node
/**
 * Assembles platform/dist/ for Cloudflare Workers Static Assets:
 *   platform/dist/              <-- portal/
 *   platform/dist/api-testing/  <-- api-testing/course/ (excluding PLAN.md, README.md, tools/, .DS_Store)
 */
import { cpSync, existsSync, mkdirSync, readdirSync, rmSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const platformDir = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const repoRoot = resolve(platformDir, "..");
const distDir = join(platformDir, "dist");
const portalDir = join(repoRoot, "portal");
const apiTestingCourseDir = join(repoRoot, "api-testing", "course");

if (!existsSync(portalDir)) {
  throw new Error(`Missing portal directory: ${portalDir}`);
}
if (!existsSync(apiTestingCourseDir)) {
  throw new Error(`Missing api-testing/course directory: ${apiTestingCourseDir}`);
}

rmSync(distDir, { recursive: true, force: true });
mkdirSync(distDir, { recursive: true });

cpSync(portalDir, distDir, {
  recursive: true,
  filter: (src) => !src.endsWith("/.DS_Store") && !src.endsWith("\\.DS_Store"),
});

const courseTarget = join(distDir, "api-testing");
const EXCLUDE_ROOT = new Set(["PLAN.md", "README.md", "tools"]);
cpSync(apiTestingCourseDir, courseTarget, {
  recursive: true,
  filter: (src) => {
    const rel = src.slice(apiTestingCourseDir.length).replace(/^[/\\]+/, "");
    if (!rel) return true;
    const first = rel.split(/[/\\]/)[0];
    if (EXCLUDE_ROOT.has(first)) return false;
    if (rel.endsWith(".DS_Store")) return false;
    return true;
  },
});

function countFiles(dir) {
  let count = 0;
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) count += countFiles(full);
    else count++;
  }
  return count;
}

console.log(`Built platform/dist (${countFiles(distDir)} files): portal/ -> /, api-testing/course/ -> /api-testing/`);
