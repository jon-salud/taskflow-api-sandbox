/* ==========================================================================
   Course search: quick-search overlay (/ or Ctrl/⌘+K, on every page) and the
   full search page (search.html). Uses MiniSearch over window.SEARCH_INDEX,
   which tools/build-search-index.mjs generates.

   Query syntax (combine freely):
     getByRole            free text (prefix and small typos allowed)
     api:toPass           only slides whose code uses that API
     type:example         overview | concept | example | check | hands-on | mistake | deeper | lab
     track:B   module:a3  tag:flaky   level:advanced
     "exact phrase"
   ========================================================================== */
(function () {
  "use strict";

  const IDX = window.SEARCH_INDEX;
  const CFG = window.COURSE_CONFIG ?? {};
  const TYPE_LABEL = {
    overview: "Overview",
    concept: "Concept",
    example: "Worked example",
    check: "Check",
    "hands-on": "Hands-on",
    mistake: "Common mistake",
    deeper: "Go deeper",
    lab: "Lab",
  };
  const FACETS = ["api", "type", "track", "module", "tag", "level"];

  /* ------------------------------------------------------------------ *
   * Engine
   * ------------------------------------------------------------------ */
  let ms = null;
  let apiSet = null; // lower-case API → canonical spelling
  let byId = null;
  function engine() {
    if (ms || !IDX || !window.MiniSearch) return ms;
    ms = new MiniSearch({
      idField: "id",
      fields: ["title", "kicker", "apisText", "terms", "text", "code", "notes"],
      storeFields: ["id"],
      // Keep camelCase identifiers whole (getByRole) but split on everything else
      tokenize: (s) => s.split(/[^\p{L}\p{N}_$@]+/u).filter(Boolean),
      processTerm: (t) => t.replace(/^@/, "").toLowerCase(),
      searchOptions: {
        boost: { title: 4, apisText: 5, terms: 3, kicker: 2, code: 1.5, text: 1, notes: 0.5 },
        prefix: (t) => t.length >= 3,
        fuzzy: (t) => (t.length >= 5 ? 0.2 : false),
        combineWith: "AND",
      },
      extractField: (doc, f) =>
        f === "apisText" ? doc.apis.join(" ") : f === "terms" ? doc.terms.join(" ") : doc[f] ?? "",
    });
    ms.addAll(IDX.docs);
    byId = new Map(IDX.docs.map((d) => [d.id, d]));
    apiSet = new Map();
    IDX.docs.forEach((d) => d.apis.forEach((a) => apiSet.set(a.replace(/^@/, "").toLowerCase(), a)));
    return ms;
  }

  /** Splits a query into facet filters, quoted phrases and free text. */
  function parse(q) {
    const filters = {};
    const phrases = [];
    let free = q.replace(/"([^"]+)"/g, (_, p) => {
      phrases.push(p.toLowerCase());
      return " ";
    });
    free = free.replace(new RegExp(`\\b(${FACETS.join("|")}):(\\S+)`, "gi"), (_, k, v) => {
      (filters[k.toLowerCase()] ??= []).push(v.toLowerCase());
      return " ";
    });
    return { filters, phrases, free: free.trim() };
  }

  function matchesFilters(d, f) {
    const any = (vals, pred) => !vals || vals.some(pred);
    return (
      any(f.api, (v) => d.apis.some((a) => a.replace(/^@/, "").toLowerCase() === v.replace(/^@/, ""))) &&
      any(f.type, (v) => d.types.includes(v)) &&
      any(f.track, (v) => d.track.toLowerCase() === v) &&
      any(f.module, (v) => d.module.toLowerCase() === v || d.mcode.toLowerCase() === v) &&
      any(f.tag, (v) => d.tags.includes(v)) &&
      any(f.level, (v) => d.level.toLowerCase() === v)
    );
  }

  /**
   * Returns ranked results: [{ doc, score, terms, taught }].
   * A free-text word that is a known API counts as an API match too, so "getByRole" ranks
   * slides that USE it above slides that merely mention the word.
   */
  function search(q, extra = {}) {
    if (!engine()) return [];
    const p = parse(q);
    const filters = { ...p.filters };
    for (const [k, v] of Object.entries(extra)) {
      if (v?.length) filters[k] = [...(filters[k] ?? []), ...v.map((x) => String(x).toLowerCase())];
    }
    const words = p.free.split(/\s+/).filter(Boolean);
    // A word counts as an API if it is one, if its last dotted part is one (test.step → step),
    // or if it's an unambiguous prefix/typo of one (getbyrol → getByRole)
    const apiWords = words.flatMap((w) => {
      const k = w.replace(/^@/, "").toLowerCase();
      const last = k.split(".").pop();
      if (apiSet.has(k)) return [k];
      if (apiSet.has(last)) return [last];
      if (k.length >= 5) {
        const near = [...apiSet.keys()].filter((a) => a.startsWith(k) || (a.length === k.length + 1 && a.startsWith(k.slice(0, -1))));
        if (near.length === 1) return near;
      }
      return [];
    });
    const hasText = words.length || p.phrases.length;

    let hits;
    if (hasText) {
      const text = [p.free, ...p.phrases].join(" ");
      hits = ms.search(text, { filter: (r) => matchesFilters(byId.get(r.id), filters) });
      if (!hits.length && words.length > 1) {
        hits = ms.search(text, { combineWith: "OR", filter: (r) => matchesFilters(byId.get(r.id), filters) });
      }
    } else if (Object.keys(filters).length) {
      hits = IDX.docs.filter((d) => matchesFilters(d, filters)).map((d) => ({ id: d.id, score: 1, terms: [] }));
    } else return [];

    const out = [];
    for (const h of hits) {
      const doc = byId.get(h.id);
      const hay = (doc.title + " " + doc.text + " " + doc.code + " " + doc.notes).toLowerCase();
      if (p.phrases.some((ph) => !hay.includes(ph))) continue;
      let score = h.score;
      const usesApi = apiWords.some((w) => doc.apis.some((a) => a.replace(/^@/, "").toLowerCase() === w));
      const taught = apiWords.some((w) => (doc.title + " " + doc.kicker).toLowerCase().includes(w));
      if (usesApi) score *= 2;
      if (taught) score *= 2.5;
      if (doc.types.includes("example") || doc.types.includes("concept")) score *= 1.15;
      out.push({ doc, score, terms: [...new Set([...(h.terms ?? []), ...words.map((w) => w.toLowerCase()), ...p.phrases])], taught });
    }
    return out.sort((a, b) => b.score - a.score);
  }

  /* ------------------------------------------------------------------ *
   * Rendering helpers
   * ------------------------------------------------------------------ */
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
  const reEsc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

  /** Short snippet around the first hit, with <mark>. Terms are MiniSearch-processed (lower-case). */
  function snippet(doc, terms) {
    const fields = [doc.text, doc.code, doc.notes].filter(Boolean);
    const words = terms.filter((t) => t.length >= 2).sort((a, b) => b.length - a.length);
    const re = words.length ? new RegExp(words.map(reEsc).join("|"), "i") : null;
    let src = fields[0] ?? "";
    let at = -1;
    if (re) {
      for (const f of fields) {
        const m = f.match(re);
        if (m) {
          src = f;
          at = m.index;
          break;
        }
      }
    }
    const start = Math.max(0, at - 60);
    let s = src.slice(start, start + 170);
    if (start > 0) s = "…" + s.replace(/^\S*\s/, "");
    if (start + 170 < src.length) s = s.replace(/\s\S*$/, "") + "…";
    if (!re) return esc(s);
    const g = new RegExp(words.map(reEsc).join("|"), "gi");
    let out = "", last = 0;
    s.replace(g, (m, at) => {
      out += esc(s.slice(last, at)) + `<mark>${esc(m)}</mark>`;
      last = at + m.length;
    });
    return out + esc(s.slice(last));
  }

  /** Link to a result, relative to the current page. Decks open in browse mode and highlight the term. */
  function href(doc, root, terms, q = "") {
    if (doc.types.includes("lab")) return root + doc.path;
    const hl = terms.filter((t) => t.length >= 3).slice(0, 3).join(" ");
    let qs = "?from=search";
    if (hl) qs += "&hl=" + encodeURIComponent(hl);
    if (q) qs += "&q=" + encodeURIComponent(q);
    return `${root}${doc.path}${qs}${doc.hash}`;
  }

  function badges(doc, taught) {
    const b = [];
    if (taught) b.push(`<span class="s-badge s-taught">Taught here</span>`);
    doc.types
      .filter((t) => t !== "concept" || doc.types.length === 1)
      .forEach((t) => b.push(`<span class="s-badge s-${esc(t)}">${esc(TYPE_LABEL[t] ?? t)}</span>`));
    return b.join("");
  }

  /** Results grouped by module, in ranking order of each module's best hit. */
  function renderResults(results, root, { limit = 40, asListbox = true, query = "" } = {}) {
    if (!results.length) return "";
    const groups = new Map();
    for (const r of results.slice(0, limit)) {
      const k = r.doc.module + "|" + (r.doc.types.includes("lab") ? "lab" : "deck");
      if (!groups.has(k)) groups.set(k, []);
      groups.get(k).push(r);
    }
    let i = 0;
    const pres = asListbox ? ' role="presentation"' : "";
    return [...groups.values()]
      .map((list) => {
        const d = list[0].doc;
        const head = d.types.includes("lab") ? `${esc(d.mcode)} · Lab brief` : `${esc(d.mcode)} · ${esc(d.moduleTitle)}`;
        const trackName = CFG.tracks?.[d.track]?.name ?? "";
        return `<li class="s-group"${pres}><div class="s-group-head"${pres}>${head}${trackName ? ` <span class="s-track">${esc(trackName)}</span>` : ""}</div><ul${pres}>${list
          .map(
            (r) => `<li${pres}><a${asListbox ? ` role="option" id="s-opt-${i++}"` : ""} class="s-hit" href="${esc(href(r.doc, root, r.terms, query))}">
              <span class="s-title">${esc(r.doc.title || "Untitled slide")}${r.doc.slide ? `<span class="s-slide">slide ${esc(r.doc.slide)}</span>` : ""}</span>
              <span class="s-snippet">${snippet(r.doc, r.terms)}</span>
              <span class="s-badges">${badges(r.doc, r.taught)}</span></a></li>`
          )
          .join("")}</ul></li>`;
      })
      .join("");
  }

  /** Most-used APIs, for suggestions and the API index. */
  function apiCounts() {
    const c = new Map();
    (IDX?.docs ?? []).forEach((d) => d.apis.forEach((a) => c.set(a, (c.get(a) ?? 0) + 1)));
    return [...c].sort((a, b) => b[1] - a[1]);
  }

  /* ------------------------------------------------------------------ *
   * Quick-search overlay
   * ------------------------------------------------------------------ */
  const root = () => document.querySelector("[data-root]")?.dataset.root ?? "";
  let overlay, input, list, status, lastFocus;
  let active = -1;

  function build() {
    overlay = document.createElement("div");
    overlay.className = "s-overlay";
    overlay.hidden = true;
    overlay.innerHTML = `
      <div class="s-dialog" role="dialog" aria-modal="true" aria-label="Search the course">
        <div class="s-bar">
          <span class="s-icon" aria-hidden="true">⌕</span>
          <input class="s-input" type="search" role="combobox" aria-expanded="false" aria-controls="s-list" aria-autocomplete="list"
                 placeholder="${esc(CFG.search?.placeholder ?? "Search slides, terms and labs…")}" autocomplete="off" spellcheck="false" />
          <kbd>Esc</kbd>
        </div>
        <div class="s-chips" role="group" aria-label="Filter by type"></div>
        <p class="s-status" role="status" aria-live="polite"></p>
        <ul class="s-list" id="s-list" role="listbox" aria-label="Results"></ul>
        <div class="s-foot"><a class="s-all" href="#">Open full search${IDX?.docs?.some((d) => d.apis.length) ? " and " + esc(CFG.search?.indexLabel ?? "API index") : ""} →</a><span>↑↓ to move · Enter to open</span></div>
      </div>`;
    document.body.appendChild(overlay);
    input = overlay.querySelector(".s-input");
    list = overlay.querySelector(".s-list");
    status = overlay.querySelector(".s-status");
    const chips = overlay.querySelector(".s-chips");
    chips.innerHTML = ["example", "check", "hands-on", "mistake", "deeper", "lab"]
      .map((t) => `<button type="button" class="s-chip" data-type="${t}" aria-pressed="false">${TYPE_LABEL[t]}</button>`)
      .join("");
    chips.addEventListener("click", (e) => {
      const b = e.target.closest(".s-chip");
      if (!b) return;
      b.setAttribute("aria-pressed", String(b.getAttribute("aria-pressed") !== "true"));
      run();
      input.focus();
    });
    overlay.addEventListener("mousedown", (e) => e.target === overlay && close());
    input.addEventListener("input", run);
    overlay.addEventListener("keydown", onKey, true);
  }

  function selectedTypes() {
    return [...overlay.querySelectorAll('.s-chip[aria-pressed="true"]')].map((b) => b.dataset.type);
  }

  function run() {
    const q = input.value;
    const types = selectedTypes();
    overlay.querySelector(".s-all").href = `${root()}search.html${q ? "?q=" + encodeURIComponent(q) : ""}`;
    if (!IDX) {
      status.textContent = "Search index not built yet: run tools/build-search-index.mjs.";
      list.innerHTML = "";
      input.setAttribute("aria-expanded", "false");
      return;
    }
    if (!q.trim() && !types.length) {
      // Suggest the most-used APIs; a course with no code suggests its most-used glossary terms instead
      let top = apiCounts().slice(0, 8).map(([a]) => a);
      if (!top.length) {
        const t = new Map();
        IDX.docs.forEach((d) => d.terms.forEach((x) => t.set(x, (t.get(x) ?? 0) + 1)));
        top = [...t].sort((a, b) => b[1] - a[1]).slice(0, 8).map(([x]) => x);
      }
      status.innerHTML = top.length ? `Try: ${top.map((a) => `<button type="button" class="s-try">${esc(a)}</button>`).join(" ")}` : "";
      status.querySelectorAll(".s-try").forEach((b) =>
        b.addEventListener("click", () => {
          input.value = b.textContent;
          run();
          input.focus();
        })
      );
      list.innerHTML = "";
      active = -1;
      input.setAttribute("aria-expanded", "false");
      return;
    }
    const res = search(q, { type: types });
    status.textContent = res.length ? `${res.length} result${res.length === 1 ? "" : "s"}` : "No results. Try fewer words, or remove a filter.";
    list.innerHTML = renderResults(res, root(), { limit: 30, query: q });
    input.setAttribute("aria-expanded", String(res.length > 0));
    setActive(res.length ? 0 : -1);
  }

  function options() {
    return [...list.querySelectorAll(".s-hit")];
  }
  function setActive(i) {
    const o = options();
    o.forEach((el) => el.setAttribute("aria-selected", "false"));
    active = o.length ? (i + o.length) % o.length : -1;
    if (active >= 0) {
      o[active].setAttribute("aria-selected", "true");
      o[active].scrollIntoView({ block: "nearest" });
      input.setAttribute("aria-activedescendant", o[active].id);
    } else input.removeAttribute("aria-activedescendant");
  }

  function onKey(e) {
    e.stopPropagation(); // keep Reveal from changing slides while the dialog is open
    if (e.key === "Escape") {
      e.preventDefault();
      close();
    } else if (e.key === "ArrowDown") {
      e.preventDefault();
      setActive(active + 1);
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setActive(active - 1);
    } else if (e.key === "Enter" && document.activeElement === input) {
      const o = options()[active];
      if (o) {
        e.preventDefault();
        close();
        location.href = o.href;
      }
    } else if (e.key === "Tab") {
      // keep focus inside the dialog
      const f = [...overlay.querySelectorAll("input, button, a[href]")].filter((x) => x.offsetParent);
      const i = f.indexOf(document.activeElement);
      if (e.shiftKey && i <= 0) {
        e.preventDefault();
        f[f.length - 1].focus();
      } else if (!e.shiftKey && i === f.length - 1) {
        e.preventDefault();
        f[0].focus();
      }
    }
  }

  function open(prefill) {
    if (!overlay) build();
    lastFocus = document.activeElement;
    overlay.hidden = false;
    document.documentElement.classList.add("s-open");
    if (typeof prefill === "string") input.value = prefill;
    run();
    input.focus();
    input.select();
  }
  function close() {
    if (!overlay || overlay.hidden) return;
    overlay.hidden = true;
    document.documentElement.classList.remove("s-open");
    lastFocus?.focus?.();
  }

  const typing = (el) => el && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName));
  document.addEventListener(
    "keydown",
    (e) => {
      if (overlay && !overlay.hidden) return;
      const k = e.key.toLowerCase();
      if ((k === "k" && (e.metaKey || e.ctrlKey)) || (e.key === "/" && !typing(e.target) && !e.metaKey && !e.ctrlKey && !e.altKey)) {
        if (document.body.dataset.searchPage === "true") return; // the search page has its own box
        e.preventDefault();
        e.stopImmediatePropagation();
        open();
      }
    },
    true
  );

  /* ------------------------------------------------------------------ *
   * In-deck: highlight the searched term(s) on each slide, "Back to results"
   * ------------------------------------------------------------------ */
  function highlightIn(el, terms) {
    if (!el || !terms.length || el.dataset.hlDone) return;
    el.dataset.hlDone = "1";
    const sorted = [...terms].sort((a, b) => b.length - a.length);
    const re = new RegExp(sorted.map(reEsc).join("|"), "gi");
    const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT, {
      acceptNode: (n) =>
        !n.nodeValue.trim() || n.parentElement.closest("script, style, mark, .mermaid, aside.notes, button, input, .s-overlay")
          ? NodeFilter.FILTER_REJECT
          : NodeFilter.FILTER_ACCEPT,
    });
    const nodes = [];
    while (walk.nextNode()) nodes.push(walk.currentNode);
    for (const n of nodes) {
      if (!re.test(n.nodeValue)) continue;
      re.lastIndex = 0;
      const frag = document.createDocumentFragment();
      let last = 0;
      n.nodeValue.replace(re, (m, at) => {
        frag.append(n.nodeValue.slice(last, at));
        const mk = document.createElement("mark");
        mk.className = "search-hit";
        mk.textContent = m;
        frag.append(mk);
        last = at + m.length;
      });
      frag.append(n.nodeValue.slice(last));
      n.replaceWith(frag);
    }
  }

  function initDeckFromSearch() {
    const params = new URLSearchParams(location.search);
    if (params.get("from") !== "search") return;
    const terms = (params.get("hl") ?? "").split(/\s+/).filter((t) => t.length >= 2);
    const back = document.createElement("a");
    back.className = "s-back";
    back.href = `${root()}search.html${params.get("q") ? "?q=" + encodeURIComponent(params.get("q")) : ""}`;
    back.textContent = "← Back to search";
    back.addEventListener("click", (e) => {
      if (document.referrer && history.length > 1) {
        e.preventDefault();
        history.back();
      }
    });
    // In the toolbar, next to the "Browsing" pill, so it never covers slide content
    const place = () => {
      const pill = document.querySelector(".pwt-toolbar .browse-pill");
      if (pill) {
        back.classList.add("in-toolbar");
        pill.after(back);
      } else document.body.appendChild(back);
    };
    if (!document.querySelector(".reveal")) return;
    const apply = () => window.pwtDeck && highlightIn(pwtDeck.getCurrentSlide(), terms);
    let tries = 0;
    const wait = setInterval(() => {
      if (window.pwtDeck?.isReady?.()) {
        clearInterval(wait);
        place();
        // Highlight after the code highlighter has run, then on every slide visited
        setTimeout(apply, 50);
        pwtDeck.on("slidechanged", () => setTimeout(apply, 50));
      } else if (++tries >= 200) {
        clearInterval(wait);
      }
    }, 50);
  }
  document.addEventListener("DOMContentLoaded", initDeckFromSearch);

  window.CourseSearch = { search, parse, renderResults, snippet, href, apiCounts, open, close, TYPE_LABEL, get index() { return IDX; } };
})();
