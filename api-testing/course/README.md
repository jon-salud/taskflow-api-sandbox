# Course (built with the training-course-builder framework)

A static HTML course. There's no build step and no server, and it works offline.

- **Self-paced:** open `index.html`. **Presenting:** open a deck with `?mode=present` (press `S` for speaker view, `M` to switch modes).
- **What the course is** (title, tracks, modules, which are built, certificate skills) lives in `assets/js/course.config.js`.
- **New module:** copy `track-a/a1-example.html`, set `data-module`, add the module to `modules` and, once verified, to `built`.
- **Check excerpts (repo-anchored courses only):** `node tools/check-excerpts.mjs --repo <source-repo> [--ref origin/main]`.
- **Audit:** `PW_FROM=<folder with playwright> node <kit-folder>/scripts/audit.mjs .`

Component markup and learning-design rules: see the skill's `references/` folder.
