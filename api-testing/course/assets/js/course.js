/* ==========================================================================
   Course runtime (topic-neutral: everything course-specific lives in course.config.js).
   Classic script (no ES modules), so the course also works when opened
   straight from disk (file://). Load it BEFORE Alpine so the components
   register on `alpine:init`.
   ========================================================================== */
(function () {
  "use strict";

  const esc = (s) =>
    String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

  /* ------------------------------------------------------------------ *
   * Course catalogue: the single source for the course map, the toolbar
   * progress dots and the certificate.
   * ------------------------------------------------------------------ */
  const CFG = window.COURSE_CONFIG;
  if (!CFG) throw new Error("course.config.js must be loaded before course.js");
  /*
   * Topic-neutral defaults. A course overrides any of these in course.config.js, so the same
   * runtime serves code courses (web, mobile, API) and courses with no code at all (soft skills).
   */
  CFG.decoder = CFG.decoder === undefined ? null : CFG.decoder; // { toggle, title, hint } or null (no syntax-decoder toggle)
  CFG.tabGroups = {
    os: { label: "Operating system", options: [{ id: "mac", label: "macOS" }, { id: "win", label: "Windows" }] },
    ...(CFG.tabGroups ?? {}),
  };
  CFG.evidence = {
    label: "Capstone link",
    hint: "a link to your reviewed capstone",
    placeholder: "https://…",
    type: "url", // "url" (must be http/https) or "text" (e.g. a reference number or a short description)
    reviewerLabel: "Reviewed by",
    reviewerHint: "the person who reviewed your capstone",
    footLabel: "Capstone",
    ...(CFG.evidence ?? {}),
  };
  CFG.search = { placeholder: "Search slides, terms and labs…", apiIgnore: [], indexLabel: "API index", indexNoun: "API", ...(CFG.search ?? {}) };
  const MODULES = CFG.modules;
  const TRACKS = CFG.tracks;
  /** Modules that exist as built decks. The course map shows the rest as "coming soon". */
  const BUILT = new Set(CFG.built);

  /* ------------------------------------------------------------------ *
   * Storage
   * ------------------------------------------------------------------ */
  const KEY = CFG.storageKey;
  const empty = () => ({ prefs: {}, modules: {} });
  function load() {
    try {
      return Object.assign(empty(), JSON.parse(localStorage.getItem(KEY) || "{}"));
    } catch {
      return empty();
    }
  }
  let state = load();
  function save() {
    try {
      localStorage.setItem(KEY, JSON.stringify(state));
    } catch {
      /* private mode or storage full: the course still works, it just won't remember progress */
    }
  }
  function mod(id) {
    state.modules[id] ??= { checks: {}, visited: 0, total: 0 };
    return state.modules[id];
  }

  /* ------------------------------------------------------------------ *
   * Preferences: mode, theme, OS, TS notes
   * ------------------------------------------------------------------ */
  const html = document.documentElement;
  const params = new URLSearchParams(location.search);
  /** Refresher visit from search: no check guard, and the "Continue" position is left alone. */
  const BROWSE = params.get("from") === "search";
  if (params.has("mode")) state.prefs.mode = params.get("mode") === "self" ? "self" : "present";
  state.prefs.mode ??= "self";
  state.prefs.theme ??= "dark";
  state.prefs.os ??= /Win/i.test(navigator.userAgentData?.platform ?? navigator.platform) ? "win" : "mac";
  state.prefs.tabs ??= {}; // remembered choice per tab group, e.g. { platform: "ios", client: "curl" }
  state.prefs.ts ??= true;
  save();

  function applyPrefs() {
    html.classList.toggle("mode-self", state.prefs.mode === "self");
    html.classList.toggle("no-ts", !state.prefs.ts);
    html.dataset.theme = state.prefs.theme;
    html.dataset.os = state.prefs.os;
    document.querySelectorAll("[data-pref]").forEach((b) => {
      const [k, v] = b.dataset.pref.split(":");
      b.setAttribute("aria-pressed", String(v ? state.prefs[k] === v : !!state.prefs[k]));
    });
    if (CFG.decoder?.title) html.style.setProperty("--decoder-title", JSON.stringify(CFG.decoder.title));
    document.querySelectorAll(".os-tabs, .tabset").forEach(applyTabs);
  }

  /*
   * Tab sets. Every box of one group follows one remembered choice across the whole course.
   *   OS (built in):  <div class="os-tabs"> [role=tab][data-os=mac|win] + [data-os-panel=…]
   *   Any group:      <div class="tabset" data-group="platform"> [role=tab][data-tab=android|ios] + [data-tab-panel=…]
   * Define the group's options in course.config.js tabGroups. If a box lacks the remembered option,
   * it shows its first tab (e.g. an iOS-only step on a Windows machine).
   */
  const tabInfo = (box) =>
    box.classList.contains("os-tabs")
      ? { group: "os", key: "os", panel: "osPanel" }
      : { group: box.dataset.group ?? "tabs", key: "tab", panel: "tabPanel" };
  const tabChoice = (group) => (group === "os" ? state.prefs.os : state.prefs.tabs?.[group]);
  // A box's own tabs and panels only: a box may contain another box (OS tabs inside a runner tab).
  const ownTabs = (box) => [...box.querySelectorAll('[role="tab"]')].filter((t) => t.closest(".os-tabs, .tabset") === box);
  function applyTabs(box) {
    const { group, key, panel } = tabInfo(box);
    const tabs = ownTabs(box);
    if (!tabs.length) return;
    const want = tabChoice(group);
    const cur = tabs.some((t) => t.dataset[key] === want) ? want : tabs[0].dataset[key];
    tabs.forEach((t) => {
      const on = t.dataset[key] === cur;
      t.setAttribute("aria-selected", String(on));
      t.tabIndex = on ? 0 : -1;
    });
    box.querySelectorAll(`[data-${key}-panel]`).forEach((p) => {
      if (p.parentElement.closest(".os-tabs, .tabset") === box) p.hidden = p.dataset[panel] !== cur;
    });
  }
  applyPrefs();
  document.addEventListener("DOMContentLoaded", () => {
    applyPrefs();
    document.querySelectorAll(".check textarea, .check input").forEach((el) => {
      el.setAttribute("data-clarity-mask", "true");
    });
    if (document.body?.getAttribute("x-data")?.includes("courseMap")) {
      sendTelemetry({
        session_id: getTelemetrySessionId(),
        event_type: "course_map_view",
        course: CFG.courseSlug || "api-testing",
        module: "index",
      });
    }
  });

  function setPref(k, v) {
    state.prefs[k] = v;
    save();
    applyPrefs();
    window.dispatchEvent(new CustomEvent("pwt:prefs"));
  }

  /* ------------------------------------------------------------------ *
   * Toast (polite live region for screen readers)
   * ------------------------------------------------------------------ */
  let toastEl, toastTimer;
  function toast(msg) {
    if (!toastEl) {
      toastEl = document.createElement("div");
      toastEl.className = "pwt-toast";
      toastEl.setAttribute("role", "status");
      document.body.appendChild(toastEl);
    }
    toastEl.textContent = msg;
    toastEl.classList.add("show");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toastEl.classList.remove("show"), 2800);
  }

  /* ------------------------------------------------------------------ *
   * Progress helpers
   * ------------------------------------------------------------------ */
  function moduleStatus(id) {
    const m = state.modules[id];
    if (!m) return "todo";
    if (m.completed) return "done";
    return m.visited > 0 ? "started" : "todo";
  }
  function trackSummary(track) {
    const list = MODULES.filter((m) => m.track === track && !m.optional);
    const done = list.filter((m) => moduleStatus(m.id) === "done").length;
    let checks = 0, firstTry = 0;
    MODULES.filter((m) => m.track === track).forEach((m) => {
      Object.values(state.modules[m.id]?.checks ?? {}).forEach((c) => {
        if (c.passed) {
          checks++;
          if (c.attempts === 1) firstTry++;
        }
      });
    });
    return { total: list.length, done, checks, firstTry, complete: list.length > 0 && done === list.length };
  }
  function totalCompletedModules() {
    return MODULES.filter((m) => BUILT.has(m.id) && moduleStatus(m.id) === "done").length;
  }

  /* ------------------------------------------------------------------ *
   * Cross-course non-PII alert & track-rating flags (zero email in storage)
   * ------------------------------------------------------------------ */
  const ALERTS_KEY = "learn-jonsalud.alerts.v1";
  function readAlertsState() {
    try {
      const raw = JSON.parse(localStorage.getItem(ALERTS_KEY) || "{}");
      return {
        subscribed: !!raw.subscribed,
        dismissed: !!raw.dismissed,
        ratedTracks: raw.ratedTracks && typeof raw.ratedTracks === "object" ? raw.ratedTracks : {},
      };
    } catch {
      return { subscribed: false, dismissed: false, ratedTracks: {} };
    }
  }
  function writeAlertsState(next) {
    try {
      localStorage.setItem(ALERTS_KEY, JSON.stringify(next));
    } catch {}
    window.dispatchEvent(new CustomEvent("pwt-alerts"));
  }
  const trackRatingKey = (track) => `${CFG.courseSlug || "api-testing"}:${track}`;
  const isTrackRated = (track) => Boolean(readAlertsState().ratedTracks[trackRatingKey(track)]);
  function markTrackRated(track) {
    const s = readAlertsState();
    s.ratedTracks[trackRatingKey(track)] = true;
    writeAlertsState(s);
  }
  function markSubscribed() {
    const s = readAlertsState();
    s.subscribed = true;
    writeAlertsState(s);
  }
  function dismissAlertsNudge() {
    const s = readAlertsState();
    s.dismissed = true;
    writeAlertsState(s);
  }

  /* ------------------------------------------------------------------ *
   * Toolbar (injected into <header class="pwt-toolbar" data-module="a3">)
   * ------------------------------------------------------------------ */
  function renderToolbar() {
    const bar = document.querySelector(".pwt-toolbar[data-module]");
    if (!bar) return;
    const m = MODULES.find((x) => x.id === bar.dataset.module);
    if (!m) {
      console.warn(`PWT: unknown module "${bar.dataset.module}"`);
      return;
    }
    const existingBack = bar.querySelector(".s-back.in-toolbar");
    const root = bar.dataset.root || "../";
    const siblings = MODULES.filter((x) => x.track === m.track);
    const dots = siblings
      .map((s) => {
        const cls = [moduleStatus(s.id) === "done" ? "done" : "", s.id === m.id ? "current" : ""].join(" ");
        return `<span class="${cls}" title="${esc(s.code)} ${esc(s.title)}"></span>`;
      })
      .join("");
    bar.innerHTML = `
      <a href="${esc(root)}index.html" aria-label="Course map"><img class="logo" src="${esc(root)}assets/img/logo.svg" alt=""></a>
      <div class="crumb">
        <a href="${esc(root)}index.html">${esc(CFG.title)} / ${esc(TRACKS[m.track]?.name ?? "")}</a>
        <strong>${esc(m.code)} · ${esc(m.title)}</strong>
      </div>
      <div class="track-dots" role="img" aria-label="${siblings.filter((s) => moduleStatus(s.id) === "done").length} of ${siblings.length} modules in this track complete">${dots}</div>
      <span class="pill" id="pwt-slide-pos" aria-live="off"></span>
      ${BROWSE ? '<span class="pill browse-pill" title="Opened from search: checks are optional and your Continue position is unchanged">Browsing</span>' : ""}
      <div class="spacer"></div>
      ${window.CourseSearch ? '<button class="search-btn" type="button" title="Search the course" aria-label="Search the course (shortcut /)">Search <kbd>/</kbd></button>' : ""}
      <button class="feedback-btn" type="button" title="Report a confusing slide or bug" aria-label="Send slide feedback">Feedback</button>
      <div class="toggles" role="group" aria-label="Display options">
        <button class="toggle" type="button" data-pref="mode:self" title="Self-paced: show explanations under each slide. Shortcut: M">Self-paced</button>
        ${CFG.decoder ? `<button class="toggle" type="button" data-pref="ts" title="Show the ${esc(CFG.decoder.title.replace(/^\S+\s/, ""))} notes">${esc(CFG.decoder.toggle)}</button>` : ""}
        <button class="toggle" type="button" data-pref="theme:dark" title="Dark theme">Dark</button>
      </div>`;
    if (existingBack) bar.querySelector(".browse-pill")?.after(existingBack);
    bar.querySelector(".search-btn")?.addEventListener("click", () => window.CourseSearch.open());
    bar.querySelector(".feedback-btn")?.addEventListener("click", () => openFeedbackDrawer());
    bar.querySelectorAll("[data-pref]").forEach((b) =>
      b.addEventListener("click", () => {
        const [k, v] = b.dataset.pref.split(":");
        if (k === "mode") setPref("mode", state.prefs.mode === "self" ? "present" : "self");
        else if (k === "theme") setPref("theme", state.prefs.theme === "dark" ? "light" : "dark");
        else setPref(k, !state.prefs[k]);
      })
    );
    applyPrefs();
  }

  /* ------------------------------------------------------------------ *
   * Self-paced mode: copy each slide's speaker notes into an
   * "Explain more" panel. One source, two modes.
   * ------------------------------------------------------------------ */
  // One shared panel, a child of .slides (scaled with the slides, but not inside any slide), so it
  // never scrolls with a slide's content. Slides reserve room for it at the bottom (theme.css).
  let explainEl;
  function buildExplainPanels() {
    const slides = document.querySelector(".reveal .slides");
    if (!slides) return;
    explainEl = document.createElement("details");
    explainEl.className = "explain";
    explainEl.innerHTML = `<summary>Explain more</summary><div class="body"></div>`;
    slides.appendChild(explainEl);
  }
  /* Slides scroll with no visible scrollbar (a native one looks wrong inside a scaled slide, and shows for
   * a few px of overflow). When there's real content below, a small "More below" cue appears instead. */
  let cueEl;
  function updateScrollCue() {
    const slide = window.pwtDeck?.getCurrentSlide();
    if (!cueEl || !slide) return;
    cueEl.hidden = !(slide.scrollHeight - slide.clientHeight - slide.scrollTop > 8);
  }
  function buildScrollCue() {
    const slides = document.querySelector(".reveal .slides");
    if (!slides) return;
    cueEl = document.createElement("button");
    cueEl.className = "scroll-cue";
    cueEl.type = "button";
    cueEl.hidden = true;
    cueEl.textContent = "More below ▾";
    cueEl.addEventListener("click", () => {
      const s = window.pwtDeck?.getCurrentSlide();
      s?.scrollBy({ top: s.clientHeight * 0.6, behavior: "smooth" });
    });
    slides.appendChild(cueEl);
    document.addEventListener("scroll", updateScrollCue, true);
    window.addEventListener("resize", () => setTimeout(updateScrollCue, 100));
    window.addEventListener("pwt-check", () => setTimeout(updateScrollCue, 80));
    window.addEventListener("pwt:prefs", () => setTimeout(updateScrollCue, 80));
  }
  function showExplain(slide) {
    if (!explainEl) return;
    const notes = slide?.querySelector(":scope > aside.notes");
    explainEl.open = false;
    explainEl.hidden = !notes;
    explainEl.querySelector(".body").innerHTML = notes ? notes.innerHTML : "";
  }

  /* A slide whose content outgrows it scrolls (theme.css). After an answer, bring the new feedback into
   * view by scrolling the slide only: scrollIntoView would also scroll Reveal's overflow:hidden viewport. */
  function keepInView(el) {
    const slide = el?.closest(".reveal .slides section");
    if (!slide || slide.scrollHeight <= slide.clientHeight) return;
    const scale = slide.getBoundingClientRect().height / slide.offsetHeight || 1;
    const reserve = parseFloat(getComputedStyle(slide).paddingBottom) || 0;
    const below = (el.getBoundingClientRect().bottom - slide.getBoundingClientRect().bottom) / scale + reserve + 12;
    if (below > 0) slide.scrollTop += below;
  }
  window.addEventListener("pwt-check", (e) => {
    const box = e.detail?.checkId && document.querySelector(`[data-check="${e.detail.checkId}"]`);
    if (!box) return;
    // After Alpine has shown the feedback for this attempt
    setTimeout(() => {
      const shown = [...box.querySelectorAll(".feedback, .model-answer")].filter((f) => f.offsetParent);
      keepInView(shown.at(-1) ?? box);
    }, 30);
  });

  /* ------------------------------------------------------------------ *
   * OS tabs: every .os-tabs block follows one global choice.
   * ------------------------------------------------------------------ */
  function chooseTab(group, value) {
    if (group === "os") return setPref("os", value);
    state.prefs.tabs = { ...state.prefs.tabs, [group]: value };
    save();
    applyPrefs();
    window.dispatchEvent(new CustomEvent("pwt:prefs"));
  }
  function wireOsTabs() {
    document.querySelectorAll(".os-tabs, .tabset").forEach((box, boxIdx) => {
      const { group, key, panel } = tabInfo(box);
      // No tab buttons written? Build them from the panels, labelled from course.config.js tabGroups
      if (![...box.querySelectorAll('[role="tablist"]')].some((l) => l.closest(".os-tabs, .tabset") === box)) {
        const opts = CFG.tabGroups[group]?.options ?? [];
        const list = document.createElement("div");
        list.setAttribute("role", "tablist");
        list.setAttribute("aria-label", CFG.tabGroups[group]?.label ?? group);
        box.querySelectorAll(`:scope > [data-${key}-panel]`).forEach((p) => {
          const id = p.getAttribute(`data-${key}-panel`);
          const b = document.createElement("button");
          b.type = "button";
          b.setAttribute("role", "tab");
          b.setAttribute(`data-${key}`, id);
          b.textContent = p.dataset.label ?? opts.find((o) => o.id === id)?.label ?? id;
          list.append(b);
        });
        box.prepend(list);
      }
      const tabs = ownTabs(box);
      const panels = [...box.querySelectorAll(`[data-${key}-panel]`)].filter((p) => p.parentElement.closest(".os-tabs, .tabset") === box);
      tabs.forEach((t, i) => {
        if (t.tagName === "BUTTON" && !t.hasAttribute("type")) t.type = "button";
        const p = panels.find((x) => x.dataset[panel] === t.dataset[key]);
        if (p) {
          t.id ||= `pwt-tab-${boxIdx}-${i}`;
          p.id ||= `pwt-panel-${boxIdx}-${i}`;
          p.setAttribute("role", "tabpanel");
          t.setAttribute("aria-controls", p.id);
          p.setAttribute("aria-labelledby", t.id);
        }
        t.addEventListener("click", () => chooseTab(group, t.dataset[key]));
        t.addEventListener("keydown", (e) => {
          if (e.key !== "ArrowRight" && e.key !== "ArrowLeft") return;
          e.preventDefault();
          e.stopPropagation(); // don't let Reveal change slides
          const next = tabs[(i + (e.key === "ArrowRight" ? 1 : tabs.length - 1)) % tabs.length];
          chooseTab(group, next.dataset[key]);
          next.focus();
        });
      });
    });
    applyPrefs();
  }

  /* ------------------------------------------------------------------ *
   * Reveal integration
   * ------------------------------------------------------------------ */
  function startDeck(opts = {}) {
    const moduleId = document.querySelector(".pwt-toolbar[data-module]")?.dataset.module;
    renderToolbar();
    captureMermaidSources();
    if (window.mermaid) configureMermaid();
    buildExplainPanels();
    buildScrollCue();
    wireOsTabs();

    const deck = new Reveal({
      hash: true,
      history: false,
      controls: true,
      controlsTutorial: true,
      progress: true,
      slideNumber: false,
      center: false,
      transition: "fade",
      transitionSpeed: "fast",
      width: 1280,
      height: 720,
      margin: 0.06,
      // Present mode: press S for the speaker view. Reveal ignores keys typed into inputs.
      plugins: [RevealHighlight, RevealNotes, RevealZoom],
      ...opts,
    });

    deck.addKeyBinding({ keyCode: 77, key: "M", description: "Toggle self-paced / present mode" }, () =>
      setPref("mode", state.prefs.mode === "self" ? "present" : "self")
    );

    const posEl = () => document.getElementById("pwt-slide-pos");
    function updatePos() {
      const total = deck.getHorizontalSlides().length;
      const { h, v } = deck.getIndices();
      const el = posEl();
      if (el) el.textContent = `${String(h + 1).padStart(2, "0")} / ${String(total).padStart(2, "0")}${v ? ` · ↓${v}` : ""}`;
      if (!moduleId) return;
      const m = mod(moduleId);
      m.total = total;
      if (!BROWSE) m.visited = Math.max(m.visited, h + 1);
      if (!BROWSE) m.last = location.hash;
      save();
    }

    // Self-paced mode: you must pass a slide's checks before moving FORWARD.
    let guard = false;
    let activeSlide = null;
    function enterSlide(indices) {
      activeSlide = {
        h: indices?.h ?? 0,
        v: indices?.v ?? 0,
        enteredAt: Date.now(),
        flushed: false,
      };
    }
    function flushSlideDwell() {
      if (!activeSlide || activeSlide.flushed || !moduleId) return;
      activeSlide.flushed = true;
      const dwellMs = Math.min(3_600_000, Math.max(0, Date.now() - activeSlide.enteredAt));
      sendTelemetry({
        session_id: getTelemetrySessionId(),
        event_type: "slide_view",
        course: CFG.courseSlug || "api-testing",
        module: moduleId,
        h: activeSlide.h,
        v: activeSlide.v,
        mode: state.prefs.mode,
        dwell_ms: dwellMs,
      });
    }

    deck.on("ready", (e) => showExplain(e.currentSlide));
    deck.on("slidechanged", (e) => showExplain(e.currentSlide));
    deck.on("ready", () => setTimeout(updateScrollCue, 300));
    deck.on("slidechanged", () => setTimeout(updateScrollCue, 300)); // after Mermaid / fonts settle
    deck.on("slidechanged", (e) => {
      if (guard) {
        guard = false;
        updatePos();
        return;
      }
      const prev = e.previousSlide;
      const movedForward = e.indexh > deck.getIndices(prev).h;
      if (state.prefs.mode === "self" && !BROWSE && prev && movedForward) {
        const open = [...prev.querySelectorAll(".check[data-check]")].filter(
          (c) => !mod(moduleId).checks[c.dataset.check]?.passed
        );
        // Checks can sit on the parent's vertical stack; only guard the slide itself.
        if (open.length) {
          guard = true;
          const { h, v } = deck.getIndices(prev);
          deck.slide(h, v);
          toast("Answer the check on this slide to continue (switch to Present mode to skip).");
          return;
        }
      }
      updatePos();
      flushSlideDwell();
      enterSlide(deck.getIndices());
    });
    deck.on("ready", () => {
      updatePos();
      renderMermaid(deck.getCurrentSlide());
      enterSlide(deck.getIndices());
    });
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "hidden") {
        flushSlideDwell();
        flushTelemetry();
      } else if (document.visibilityState === "visible" && activeSlide?.flushed) enterSlide(deck.getIndices());
    });
    window.addEventListener("pagehide", () => {
      flushSlideDwell();
      flushTelemetry();
    });
    deck.on("slidechanged", () => renderMermaid(deck.getCurrentSlide()));
    window.addEventListener("pwt:prefs", () => renderMermaid(deck.getCurrentSlide()));

    if (moduleId) {
      window.addEventListener("pwt-check", (e) => {
        if (e.detail?.checkId) {
          sendTelemetry({
            session_id: getTelemetrySessionId(),
            event_type: "check_attempt",
            course: CFG.courseSlug || "api-testing",
            module: moduleId,
            check_id: String(e.detail.checkId),
            passed: !!e.detail.passed,
            attempt: Number(e.detail.attempt) || 1,
          });
        }
        if (e.detail?.completed) {
          sendTelemetry({
            session_id: getTelemetrySessionId(),
            event_type: "module_complete",
            course: CFG.courseSlug || "api-testing",
            module: String(e.detail.completed),
          });
        }
      });
    }

    deck.initialize();
    window.pwtDeck = deck;
    return deck;
  }

  function markModuleComplete(id) {
    const m = mod(id);
    if (!m.completed) {
      m.completed = new Date().toISOString();
      save();
      renderToolbar();
      window.dispatchEvent(new CustomEvent("pwt-check", { detail: { completed: id } })); // completion panels refresh
    }
  }

  /* ------------------------------------------------------------------ *
   * Mermaid: themed from CSS variables, re-rendered on theme change.
   * ------------------------------------------------------------------ */
  let mermaidTheme = null;
  function configureMermaid() {
    const css = getComputedStyle(html);
    const v = (n) => css.getPropertyValue(n).trim();
    mermaid.initialize({
      startOnLoad: false,
      theme: "base",
      fontFamily: v("--font"),
      themeVariables: {
        fontSize: "18px",
        primaryColor: v("--surface"),
        primaryBorderColor: v("--brand"),
        primaryTextColor: v("--heading"),
        lineColor: v("--text-muted"),
        secondaryColor: v("--info-bg"),
        tertiaryColor: v("--surface-2"),
        background: v("--bg"),
        mainBkg: v("--surface"),
        nodeBorder: v("--brand"),
        clusterBkg: v("--surface-2"),
        edgeLabelBackground: v("--bg"),
        textColor: v("--text"),
        noteBkgColor: v("--info-bg"),
        noteBorderColor: v("--brand"),
        noteTextColor: v("--heading"),
        actorBkg: v("--surface"),
        actorTextColor: v("--heading"),
        signalTextColor: v("--text"),
      },
    });
    mermaidTheme = state.prefs.theme;
  }
  /**
   * Capture every diagram's source ONCE, before anything renders, so a re-render can never read back
   * Mermaid's own SVG output. innerHTML (not textContent) keeps <br/> in labels; a textarea decodes
   * entities such as &gt;.
   */
  function captureMermaidSources() {
    document.querySelectorAll(".mermaid").forEach((el) => {
      if (el.dataset.src !== undefined) return;
      const t = document.createElement("textarea");
      t.innerHTML = el.innerHTML.replace(/<br\s*\/?>/gi, "#br#");
      el.dataset.src = t.value.replace(/#br#/g, "<br/>");
    });
  }
  /**
   * Render diagrams in the given slide only (slides that aren't shown measure 0 px).
   * Renders are queued one at a time: overlapping mermaid.run() calls on fast navigation corrupt each other.
   */
  let mermaidQueue = Promise.resolve();
  function renderMermaid(slide) {
    if (!window.mermaid || !slide) return;
    mermaidQueue = mermaidQueue.then(async () => {
      if (mermaidTheme !== state.prefs.theme) configureMermaid();
      const todo = [...slide.querySelectorAll(".mermaid")].filter((el) => el.dataset.theme !== mermaidTheme);
      if (!todo.length) return;
      todo.forEach((el) => {
        el.removeAttribute("data-processed");
        el.textContent = el.dataset.src;
        el.dataset.theme = mermaidTheme;
      });
      try {
        await mermaid.run({ nodes: todo });
      } catch (err) {
        console.warn("Mermaid:", err);
      }
    });
  }

  /* ------------------------------------------------------------------ *
   * Alpine components
   * ------------------------------------------------------------------ */
  function recordCheck(moduleId, checkId, correct) {
    const m = mod(moduleId);
    const c = (m.checks[checkId] ??= { attempts: 0, passed: false });
    if (c.passed) return c;
    c.attempts++;
    if (correct) c.passed = true;
    save();
    window.dispatchEvent(new CustomEvent("pwt-check", { detail: { checkId, passed: c.passed, attempt: c.attempts } }));
    return c;
  }
  const currentModule = () => document.querySelector(".pwt-toolbar[data-module]")?.dataset.module ?? "misc";
  const currentModuleCode = () => MODULES.find((m) => m.id === currentModule())?.code ?? "This module";

  document.addEventListener("alpine:init", () => {
    /**
     * Multiple-choice check.
     *   <div class="check" data-check="a3-q1" x-data="quiz(2)">
     *     <button @click="pick(0)" :class="cls(0)">…</button>
     *     <p class="feedback" x-show="picked === 0" :class="fbCls">…why…</p>
     */
    Alpine.data("quiz", (correct) => ({
      picked: null,
      passed: false,
      init() {
        const c = mod(currentModule()).checks[this.$root.dataset.check];
        if (c?.passed) {
          this.passed = true;
          this.picked = correct;
          this.$root.classList.add("passed");
        }
      },
      pick(i) {
        if (this.passed) return;
        this.picked = i;
        const c = recordCheck(currentModule(), this.$root.dataset.check, i === correct);
        if (c.passed) {
          this.passed = true;
          this.$root.classList.add("passed");
        }
      },
      cls(i) {
        if (this.picked !== i) return "";
        return i === correct ? "right" : "wrong";
      },
      get fbCls() {
        return this.picked === correct ? "right" : "wrong";
      },
      get badge() {
        return this.passed ? "✓ Passed" : "Check";
      },
    }));

    /**
     * Fill-in-the-blank. `answers` is a list of accepted strings.
     * Matching ignores surrounding whitespace and the quote style.
     */
    Alpine.data("blank", (answers) => ({
      value: "",
      result: null,
      passed: false,
      init() {
        if (mod(currentModule()).checks[this.$root.dataset.check]?.passed) {
          this.passed = true;
          this.result = "right";
          this.value = answers[0];
          this.$root.classList.add("passed");
        }
      },
      norm: (s) => s.trim().replace(/['"`]/g, '"').replace(/\s+/g, " "),
      submit() {
        if (this.passed) return;
        const ok = answers.some((a) => this.norm(a) === this.norm(this.value));
        this.result = ok ? "right" : "wrong";
        const c = recordCheck(currentModule(), this.$root.dataset.check, ok);
        if (c.passed) {
          this.passed = true;
          this.$root.classList.add("passed");
        }
      },
      get badge() {
        return this.passed ? "✓ Passed" : "Check";
      },
    }));

    /**
     * Parsons problem: put the lines in order. Drag (native HTML5), or use the ↑/↓ buttons (keyboard, touch).
     *   x-data="parsons(['line 1','line 2', …])"   (lines in the CORRECT order; they are shuffled)
     */
    Alpine.data("parsons", (lines) => ({
      // Accept the id of a <script type="application/json"> holding the lines (avoids quote escaping in attributes)
      _lines: typeof lines === "string" ? JSON.parse(document.getElementById(lines).textContent) : lines,
      items: [],
      checked: false,
      passed: false,
      init() {
        const solved = mod(currentModule()).checks[this.$root.dataset.check]?.passed;
        const ordered = this._lines.map((t, i) => ({ id: i, t }));
        this.items = solved ? ordered : shuffle(ordered);
        if (solved) {
          this.passed = this.checked = true;
          this.$root.classList.add("passed");
        }
      },
      dragFrom: null,
      dragStart(i, e) {
        if (this.passed) return;
        this.dragFrom = i;
        e.dataTransfer.effectAllowed = "move";
        e.dataTransfer.setData("text/plain", String(i)); // Firefox needs data to start a drag
      },
      dragOver(i) {
        if (this.passed || this.dragFrom === null || this.dragFrom === i) return;
        const [it] = this.items.splice(this.dragFrom, 1);
        this.items.splice(i, 0, it);
        this.dragFrom = i;
        this.checked = false;
      },
      dragEnd() {
        this.dragFrom = null;
      },
      move(i, d) {
        if (this.passed) return;
        const j = i + d;
        if (j < 0 || j >= this.items.length) return;
        [this.items[i], this.items[j]] = [this.items[j], this.items[i]];
        this.checked = false;
        this.$nextTick(() => this.$root.querySelectorAll(".parsons li")[j]?.querySelector(`.mv[data-d="${d}"]`)?.focus());
      },
      inPlace(i) {
        return this.items[i].id === i;
      },
      check() {
        this.checked = true;
        const ok = this.items.every((x, i) => x.id === i);
        const c = recordCheck(currentModule(), this.$root.dataset.check, ok);
        if (c.passed) {
          this.passed = true;
          this.$root.classList.add("passed");
        }
      },
      get correctCount() {
        return this.items.filter((x, i) => x.id === i).length;
      },
      get badge() {
        return this.passed ? "✓ Passed" : "Check";
      },
    }));

    /**
     * Reflection: a free-text answer in the learner's own words. Passes at `min` words, then reveals a
     * model answer to compare with (put it in an element with x-show="passed"). The text is kept
     * only in this browser. Use it where there's no single right answer: soft skills, "explain it
     * back", "write the bug report", "what would you say to…".
     *   <div class="check" data-check="m1-own-words" x-data="reflect(25)">
     *     <textarea x-model="text" aria-label="…"></textarea> <button class="btn" @click="submit()">Save</button>
     */
    Alpine.data("reflect", (min = 20) => ({
      text: "",
      passed: false,
      tried: false,
      min,
      init() {
        const m = mod(currentModule());
        this.text = m.notes?.[this.$root.dataset.check] ?? "";
        if (m.checks[this.$root.dataset.check]?.passed) {
          this.passed = true;
          this.$root.classList.add("passed");
        }
      },
      get words() {
        return this.text.trim().split(/\s+/).filter(Boolean).length;
      },
      submit() {
        this.tried = true;
        const m = mod(currentModule());
        m.notes = { ...m.notes, [this.$root.dataset.check]: this.text };
        save();
        if (this.passed) return toast("Saved.");
        const c = recordCheck(currentModule(), this.$root.dataset.check, this.words >= min);
        if (c.passed) {
          this.passed = true;
          this.$root.classList.add("passed");
        }
      },
      get badge() {
        return this.passed ? "✓ Done" : "Your words";
      },
    }));

    /**
     * Self-check list: the learner ticks each item when it's true ("my test failed with my message",
     * "I asked an open question"). Passes when every item is ticked. Use it as the milestone of a
     * hands-on step, a setup verification, or an observer checklist in a role-play.
     *   <div class="check" data-check="a0-verify" x-data="selfcheck()">
     *     <label><input type="checkbox" @change="tick()"> Node prints v20 or later</label> …
     * selfcheck({ completesModule: true }) also marks the module complete when every box is ticked.
     * Put it on a setup module's final verification slide: it's the milestone of the full path AND
     * the skip for anyone who is already set up.
     */
    Alpine.data("selfcheck", (opts = {}) => ({
      passed: false,
      remaining: 0,
      init() {
        const solved = !!mod(currentModule()).checks[this.$root.dataset.check]?.passed;
        if (solved) {
          this.passed = true;
          this.$root.classList.add("passed");
        }
        this.$nextTick(() => {
          if (solved) this.boxes().forEach((b) => (b.checked = true));
          this.sync();
        });
      },
      boxes() {
        return [...this.$root.querySelectorAll('input[type="checkbox"]')];
      },
      sync() {
        this.remaining = this.boxes().filter((b) => !b.checked).length;
      },
      get left() {
        return this.remaining;
      },
      tick() {
        this.sync();
        if (this.passed || this.remaining > 0) return;
        recordCheck(currentModule(), this.$root.dataset.check, true);
        this.passed = true;
        this.$root.classList.add("passed");
        if (opts.completesModule) {
          markModuleComplete(currentModule());
          toast(`${currentModuleCode()} complete.`);
        }
      },
      get badge() {
        return this.passed ? "✓ Done" : "Checklist";
      },
    }));

    /**
     * Skip quiz for a primer or setup module: answer every question right and the module is marked
     * complete. It's deliberately NOT a tracked .check, so learners who do the full module never
     * have to answer it. Use plain .check boxes (no data-check) inside it.
     *   <div x-data="skipQuiz([1, 0, 2])"> … <button @click="pick(q, i)" :class="cls(q, i)"> …
     *     <p x-show="passed">…</p> <p x-show="answered && !passed" x-text="missed(['topic a', …])"></p>
     */
    Alpine.data("skipQuiz", (answers) => ({
      picked: answers.map(() => null),
      answers,
      get answered() {
        return this.picked.every((p) => p !== null);
      },
      get score() {
        return this.picked.filter((p, i) => p === answers[i]).length;
      },
      get passed() {
        return this.answered && this.score === answers.length;
      },
      pick(q, i) {
        this.picked[q] = i;
        if (this.passed) {
          markModuleComplete(currentModule());
          toast(`${currentModuleCode()} marked complete.`);
        }
      },
      cls(q, i) {
        if (this.picked[q] !== i) return "";
        return i === answers[q] ? "right" : "wrong";
      },
      /** "3 / 5. Worth doing the module: the slides on X, Y cover what you missed." */
      missed(topics) {
        const gaps = topics.filter((t, i) => this.picked[i] !== answers[i]);
        return `${this.score} / ${answers.length}. Worth doing the module: the slides on ${gaps.join(", ")} cover what you missed.`;
      },
    }));

    /** Module completion summary on the last slide. */
    Alpine.data("completion", () => ({
      done: false,
      checks: 0,
      firstTry: 0,
      rateTick: 0,
      courseFeedbackEnabled: false,
      configChecked: false,
      init() {
        this.refresh();
        window.addEventListener("pwt-alerts", () => this.rateTick++);
        window.addEventListener("pwt:prefs", () => this.rateTick++);
      },
      refresh() {
        const m = mod(currentModule());
        const all = [...document.querySelectorAll(".check[data-check]")].map((c) => c.dataset.check);
        const rec = all.map((id) => m.checks[id]).filter(Boolean);
        this.checks = rec.filter((c) => c.passed).length;
        this.firstTry = rec.filter((c) => c.passed && c.attempts === 1).length;
        this.total = all.length;
        this.done = !!m.completed;
        this.checkRatingFeature();
      },
      checkRatingFeature() {
        if (!isHostedRuntime() || this.configChecked) return;
        const m = MODULES.find((x) => x.id === currentModule());
        if (!m || !trackSummary(m.track).complete || isTrackRated(m.track)) return;
        this.configChecked = true;
        getPlatformConfig().then((cfg) => {
          this.courseFeedbackEnabled = Boolean(cfg?.features?.courseFeedback);
          this.rateTick++;
        });
      },
      get canRateTrack() {
        this.rateTick;
        if (!this.courseFeedbackEnabled || !isHostedRuntime() || state.prefs.mode !== "self" || BROWSE) return false;
        const m = MODULES.find((x) => x.id === currentModule());
        if (!m) return false;
        return trackSummary(m.track).complete && !isTrackRated(m.track);
      },
      openRating() {
        const m = MODULES.find((x) => x.id === currentModule());
        if (m) openRatingDrawer(m.track);
      },
      finish() {
        this.refresh();
        if (this.checks < this.total) {
          toast(`${this.total - this.checks} check(s) still open. You can go back and finish them.`);
          return;
        }
        markModuleComplete(currentModule());
        this.done = true;
        this.checkRatingFeature();
      },
    }));
  });

  function shuffle(a) {
    const r = a.slice();
    do {
      for (let i = r.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [r[i], r[j]] = [r[j], r[i]];
      }
    } while (r.length > 1 && r.every((x, i) => x.id === i));
    return r;
  }

  /* ------------------------------------------------------------------ *
   * Certificate ID: short, stable hash (FNV-1a) of name + track + date.
   * It's a reference number, not a security feature.
   * ------------------------------------------------------------------ */
  function certificateId(name, track, isoDate) {
    let h = 0x811c9dc5;
    for (const ch of `${name.trim().toLowerCase()}|${track}|${isoDate.slice(0, 10)}`) {
      h ^= ch.codePointAt(0);
      h = Math.imul(h, 0x01000193) >>> 0;
    }
    const alphabet = "23456789ABCDEFGHJKMNPQRSTUVWXYZ"; // no 0/O, 1/I/L
    let s = "";
    for (let i = 0; i < 4; i++) {
      s += alphabet[h % alphabet.length];
      h = Math.floor(h / alphabet.length);
    }
    return `${CFG.certPrefix}-${TRACKS[track].short}-${isoDate.slice(0, 4)}-${s}`;
  }

  /* ------------------------------------------------------------------ *
   * First-party cookie-free telemetry + collapsed .pwt-toolbar feedback
   * ------------------------------------------------------------------ */
  const isHostedRuntime = () =>
    location.protocol === "https:" || location.hostname === "127.0.0.1" || location.hostname === "localhost";

  function getTelemetrySessionId() {
    try {
      let sid = sessionStorage.getItem("pwt-sid");
      if (!sid) {
        sid =
          typeof crypto?.randomUUID === "function"
            ? crypto.randomUUID()
            : `s_${Math.random().toString(36).slice(2)}${Date.now().toString(36)}`;
        sessionStorage.setItem("pwt-sid", sid);
      }
      return sid;
    } catch {
      return `s_${Math.random().toString(36).slice(2)}${Date.now().toString(36)}`;
    }
  }

  // Events are queued and sent as one beacon per batch so a learner paging
  // through slides costs one Worker request per ~10 events, not one per slide.
  const TELEMETRY_BATCH_MAX = 20; // server-side cap per request
  const TELEMETRY_FLUSH_AT = 10;
  const TELEMETRY_FLUSH_MS = 15_000;
  const telemetryQueue = [];
  let telemetryTimer = null;

  function flushTelemetry() {
    if (telemetryTimer) {
      clearTimeout(telemetryTimer);
      telemetryTimer = null;
    }
    if (!telemetryQueue.length || typeof navigator.sendBeacon !== "function") return;
    const now = Date.now();
    while (telemetryQueue.length) {
      const events = telemetryQueue.splice(0, TELEMETRY_BATCH_MAX).map(({ queuedAt, ...ev }) => ({
        ...ev,
        age_ms: Math.min(600_000, Math.max(0, now - queuedAt)),
      }));
      try {
        navigator.sendBeacon("/api/telemetry", new Blob([JSON.stringify({ events })], { type: "application/json" }));
      } catch {}
    }
  }

  function sendTelemetry(payload) {
    if (!isHostedRuntime() || typeof navigator.sendBeacon !== "function") return;
    telemetryQueue.push({ ...payload, queuedAt: Date.now() });
    if (telemetryQueue.length >= TELEMETRY_FLUSH_AT) flushTelemetry();
    else if (!telemetryTimer) telemetryTimer = setTimeout(flushTelemetry, TELEMETRY_FLUSH_MS);
  }

  // Leaving or hiding the page always flushes. Deck pages enqueue the final
  // slide dwell in their own listeners, which call flushTelemetry() afterwards.
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") flushTelemetry();
  });
  window.addEventListener("pagehide", flushTelemetry);

  let platformConfigPromise = null;
  function getPlatformConfig() {
    if (!isHostedRuntime()) return Promise.resolve(null);
    if (!platformConfigPromise) {
      platformConfigPromise = fetch("/api/config")
        .then((r) => (r.ok ? r.json() : null))
        .catch(() => null);
    }
    return platformConfigPromise;
  }

  let turnstileApiPromise = null;
  function loadTurnstileApi() {
    if (window.turnstile) return Promise.resolve(window.turnstile);
    if (!turnstileApiPromise) {
      turnstileApiPromise = new Promise((resolve, reject) => {
        const s = document.createElement("script");
        s.src = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
        s.async = true;
        s.defer = true;
        s.onload = () => resolve(window.turnstile);
        s.onerror = () => reject(new Error("Turnstile failed to load."));
        document.head.appendChild(s);
      });
    }
    return turnstileApiPromise;
  }

  async function mountTurnstileIn(slotEl, action) {
    if (!slotEl || !isHostedRuntime()) return { siteKey: "", widgetId: null };
    const cfg = await getPlatformConfig();
    const siteKey = cfg?.turnstileSiteKey || "";
    if (!siteKey) return { siteKey: "", widgetId: null };
    if (slotEl.dataset.widgetId !== undefined) {
      return { siteKey, widgetId: slotEl.dataset.widgetId };
    }
    try {
      const ts = await loadTurnstileApi();
      if (slotEl.dataset.widgetId !== undefined) {
        return { siteKey, widgetId: slotEl.dataset.widgetId };
      }
      const widgetId = ts.render(slotEl, {
        sitekey: siteKey,
        action,
        theme: state.prefs.theme === "dark" ? "dark" : "light",
      });
      slotEl.dataset.widgetId = String(widgetId);
      return { siteKey, widgetId };
    } catch {
      return { siteKey, widgetId: null };
    }
  }

  function getWidgetToken(slotEl) {
    const id = slotEl?.dataset?.widgetId;
    if (id === undefined || !window.turnstile) return "";
    return window.turnstile.getResponse(id) || "";
  }

  function resetWidget(slotEl) {
    const id = slotEl?.dataset?.widgetId;
    if (id !== undefined && window.turnstile) window.turnstile.reset(id);
  }

  let fbBackdrop, fbDrawer, fbTurnstileSiteKey = "";
  function getFeedbackContext() {
    const modId = currentModule();
    const indices = window.pwtDeck?.getIndices?.() ?? { h: 0, v: 0 };
    const langChoice = state.prefs.tabs?.lang || "";
    return {
      course: CFG.courseSlug || "api-testing",
      module: modId,
      code: currentModuleCode(),
      h: indices.h ?? 0,
      v: indices.v ?? 0,
      mode: state.prefs.mode || "self",
      os: state.prefs.os || "mac",
      lang: langChoice,
      pageUrl: location.pathname + location.hash,
    };
  }

  async function ensureFeedbackTurnstile() {
    const slot = fbDrawer?.querySelector("#pwt-fb-turnstile");
    const res = await mountTurnstileIn(slot, "feedback");
    if (res.siteKey) fbTurnstileSiteKey = res.siteKey;
  }

  function closeFeedbackDrawer() {
    if (fbBackdrop) fbBackdrop.hidden = true;
    if (fbDrawer) fbDrawer.hidden = true;
    document.querySelector(".pwt-toolbar .feedback-btn")?.focus();
  }

  function openFeedbackDrawer() {
    if (!fbDrawer) {
      fbBackdrop = document.createElement("div");
      fbBackdrop.className = "pwt-fb-backdrop";
      fbBackdrop.hidden = true;
      fbBackdrop.addEventListener("click", closeFeedbackDrawer);

      fbDrawer = document.createElement("aside");
      fbDrawer.className = "pwt-fb-drawer";
      fbDrawer.setAttribute("role", "dialog");
      fbDrawer.setAttribute("aria-modal", "true");
      fbDrawer.setAttribute("aria-labelledby", "pwt-fb-title");
      fbDrawer.hidden = true;
      fbDrawer.innerHTML = `
        <div class="pwt-fb-head">
          <h2 id="pwt-fb-title">Slide feedback</h2>
          <button type="button" class="pwt-fb-close" aria-label="Close feedback drawer">×</button>
        </div>
        <p class="pwt-fb-ctx" id="pwt-fb-ctx"></p>
        <form id="pwt-fb-form" novalidate>
          <fieldset class="pwt-fb-tags">
            <legend>What kind of feedback?</legend>
            <label><input type="radio" name="tag" value="confusing" checked /> <span>Confusing slide</span></label>
            <label><input type="radio" name="tag" value="bug" /> <span>Broken command / bug</span></label>
            <label><input type="radio" name="tag" value="suggestion" /> <span>Suggestion</span></label>
          </fieldset>
          <label class="pwt-fb-label" for="pwt-fb-note">Details <span class="muted">(optional)</span></label>
          <textarea id="pwt-fb-note" name="note" maxlength="1000" data-clarity-mask="true"
            placeholder="What tripped you up or failed? Include command/OS details if helpful."></textarea>
          <div class="hp-field" aria-hidden="true">
            <label for="pwt-fb-hp">Company website</label>
            <input id="pwt-fb-hp" name="company_website" type="text" tabindex="-1" autocomplete="off" />
          </div>
          <div id="pwt-fb-turnstile" class="pwt-fb-turnstile"></div>
          <div class="pwt-fb-actions">
            <button class="btn" type="submit" id="pwt-fb-submit">Send feedback</button>
          </div>
          <p class="pwt-fb-status" id="pwt-fb-status" role="status" aria-live="polite"></p>
        </form>
      `;

      fbDrawer.addEventListener("keydown", (e) => {
        if (e.key === "Escape") {
          e.preventDefault();
          closeFeedbackDrawer();
          return;
        }
        e.stopPropagation();
      });
      document.addEventListener("keydown", (e) => {
        if (e.key === "Escape" && fbDrawer && !fbDrawer.hidden) {
          e.preventDefault();
          e.stopPropagation();
          closeFeedbackDrawer();
        }
      }, true);
      fbDrawer.querySelector(".pwt-fb-close").addEventListener("click", closeFeedbackDrawer);

      const form = fbDrawer.querySelector("#pwt-fb-form");
      const statusEl = fbDrawer.querySelector("#pwt-fb-status");
      const submitBtn = fbDrawer.querySelector("#pwt-fb-submit");

      form.addEventListener("submit", async (e) => {
        e.preventDefault();
        const ctx = getFeedbackContext();
        const fd = new FormData(form);
        const tag = String(fd.get("tag") || "confusing");
        const note = String(fd.get("note") || "").trim();
        const hp = String(fd.get("company_website") || "");

        if (!isHostedRuntime()) {
          const baseRepo = (CFG.feedbackFallbackRepo || "https://github.com/jon-salud/taskflow-api-sandbox").replace(/\/$/, "");
          const title = encodeURIComponent(`[${ctx.code} Slide ${ctx.h + 1}${ctx.v ? "." + ctx.v : ""}] ${tag}`);
          const body = encodeURIComponent(
            `Context: ${ctx.course} · ${ctx.code} · slide ${ctx.h + 1}${ctx.v ? "." + ctx.v : ""} · ${ctx.mode} · ${ctx.os}${ctx.lang ? " · " + ctx.lang : ""}\nTag: ${tag}\n\n${note || "(no additional notes)"}`
          );
          const issueUrl = `${baseRepo}/issues/new?title=${title}&body=${body}`;
          window.open(issueUrl, "_blank", "noopener,noreferrer");
          statusEl.className = "pwt-fb-status ok";
          statusEl.innerHTML = `Offline mode: <a href="${esc(issueUrl)}" target="_blank" rel="noopener noreferrer">open pre-filled GitHub issue ↗</a>`;
          return;
        }

        const slotEl = fbDrawer.querySelector("#pwt-fb-turnstile");
        const token = getWidgetToken(slotEl);
        if (fbTurnstileSiteKey && !token) {
          statusEl.className = "pwt-fb-status err";
          statusEl.textContent = "Please complete the verification check first.";
          return;
        }

        submitBtn.disabled = true;
        statusEl.className = "pwt-fb-status";
        statusEl.textContent = "Sending…";

        try {
          const res = await fetch("/api/feedback", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              course: ctx.course,
              module: ctx.module,
              slide_h: ctx.h,
              slide_v: ctx.v,
              tag,
              note,
              mode: ctx.mode,
              os: ctx.os,
              lang: ctx.lang,
              page_url: ctx.pageUrl,
              company_website: hp,
              turnstileToken: token,
            }),
          });
          const json = await res.json().catch(() => ({}));
          if (!res.ok) {
            statusEl.className = "pwt-fb-status err";
            statusEl.textContent = json.error || "Could not submit feedback. Please retry.";
            resetWidget(slotEl);
            return;
          }
          statusEl.className = "pwt-fb-status ok";
          statusEl.textContent = "Thanks — feedback recorded for this slide.";
          form.querySelector("#pwt-fb-note").value = "";
          resetWidget(slotEl);
        } catch {
          statusEl.className = "pwt-fb-status err";
          statusEl.textContent = "Network error. Your note is still here — please retry.";
        } finally {
          submitBtn.disabled = false;
        }
      });

      document.body.append(fbBackdrop, fbDrawer);
    }

    const ctx = getFeedbackContext();
    const ctxEl = fbDrawer.querySelector("#pwt-fb-ctx");
    ctxEl.textContent = `${ctx.code} · Slide ${ctx.h + 1}${ctx.v ? "." + ctx.v : ""} · ${ctx.mode} · ${ctx.os}${ctx.lang ? " · " + ctx.lang : ""}`;
    const statusEl = fbDrawer.querySelector("#pwt-fb-status");
    statusEl.textContent = "";
    statusEl.className = "pwt-fb-status";
    fbDrawer.querySelector("#pwt-fb-submit").textContent = isHostedRuntime() ? "Send feedback" : "Open GitHub issue ↗";

    fbBackdrop.hidden = false;
    fbDrawer.hidden = false;
    ensureFeedbackTurnstile();
    fbDrawer.querySelector("#pwt-fb-note").focus();
  }

  /* ------------------------------------------------------------------ *
   * End-of-track Rating & Feedback drawer (course map & capstone)
   * ------------------------------------------------------------------ */
  let rateBackdrop, rateDrawer, rateTrack = "", rateValue = 0, rateSiteKey = "";
  function closeRatingDrawer() {
    if (rateBackdrop) rateBackdrop.hidden = true;
    if (rateDrawer) rateDrawer.hidden = true;
  }

  async function openRatingDrawer(track) {
    rateTrack = track;
    rateValue = 0;
    const cfg = await getPlatformConfig();
    if (cfg?.features?.courseFeedback === false) {
      toast("Track rating is currently disabled.");
      return;
    }

    if (!rateDrawer) {
      rateBackdrop = document.createElement("div");
      rateBackdrop.className = "pwt-fb-backdrop";
      rateBackdrop.hidden = true;
      rateBackdrop.addEventListener("click", closeRatingDrawer);

      rateDrawer = document.createElement("aside");
      rateDrawer.className = "pwt-fb-drawer";
      rateDrawer.setAttribute("role", "dialog");
      rateDrawer.setAttribute("aria-modal", "true");
      rateDrawer.setAttribute("aria-labelledby", "pwt-rate-title");
      rateDrawer.hidden = true;
      rateDrawer.innerHTML = `
        <div class="pwt-fb-head">
          <h2 id="pwt-rate-title">Rate this track</h2>
          <button type="button" class="pwt-fb-close" aria-label="Close rating drawer">×</button>
        </div>
        <p class="pwt-fb-ctx" id="pwt-rate-ctx"></p>
        <form id="pwt-rate-form" novalidate>
          <span class="pwt-fb-label">How useful was this track?</span>
          <div class="pwt-rating-row" role="radiogroup" aria-label="Track rating">
            ${[1, 2, 3, 4, 5].map((n) => `<button type="button" class="pwt-rate-btn" data-rating="${n}" role="radio" aria-checked="false">${n}</button>`).join("")}
          </div>
          <label class="pwt-fb-label" for="pwt-rate-note">Feedback &amp; future topics <span class="muted">(optional)</span></label>
          <textarea id="pwt-rate-note" name="feedback" maxlength="1500" data-clarity-mask="true"
            placeholder="What clicked? Any features or future trainings you want to see?"></textarea>
          <div id="pwt-rate-email-wrap" class="pwt-rate-email-wrap"></div>
          <div class="hp-field" aria-hidden="true">
            <label for="pwt-rate-hp">Company website</label>
            <input id="pwt-rate-hp" name="company_website" type="text" tabindex="-1" autocomplete="off" />
          </div>
          <div id="pwt-rate-turnstile" class="pwt-fb-turnstile"></div>
          <div class="pwt-fb-actions">
            <button class="btn" type="submit" id="pwt-rate-submit">Submit rating</button>
          </div>
          <p class="pwt-fb-status" id="pwt-rate-status" role="status" aria-live="polite"></p>
        </form>
      `;

      rateDrawer.addEventListener("keydown", (e) => {
        if (e.key === "Escape") {
          e.preventDefault();
          closeRatingDrawer();
          return;
        }
        e.stopPropagation();
      });
      document.addEventListener("keydown", (e) => {
        if (e.key === "Escape" && rateDrawer && !rateDrawer.hidden) {
          e.preventDefault();
          e.stopPropagation();
          closeRatingDrawer();
        }
      }, true);
      rateDrawer.querySelector(".pwt-fb-close").addEventListener("click", closeRatingDrawer);

      rateDrawer.querySelectorAll(".pwt-rate-btn").forEach((btn) => {
        btn.addEventListener("click", () => {
          rateValue = Number(btn.dataset.rating);
          rateDrawer.querySelectorAll(".pwt-rate-btn").forEach((b) => {
            const on = Number(b.dataset.rating) === rateValue;
            b.classList.toggle("active", on);
            b.setAttribute("aria-checked", String(on));
          });
        });
      });

      const form = rateDrawer.querySelector("#pwt-rate-form");
      const slotEl = rateDrawer.querySelector("#pwt-rate-turnstile");
      const mountRate = async () => {
        const res = await mountTurnstileIn(slotEl, "course_feedback");
        if (res.siteKey) rateSiteKey = res.siteKey;
      };
      form.addEventListener("focusin", mountRate, { once: true });
      form.addEventListener("click", mountRate, { once: true });

      form.addEventListener("submit", async (e) => {
        e.preventDefault();
        const statusEl = rateDrawer.querySelector("#pwt-rate-status");
        const submitBtn = rateDrawer.querySelector("#pwt-rate-submit");
        if (!rateValue) {
          statusEl.className = "pwt-fb-status err";
          statusEl.textContent = "Please select a rating (1–5) first.";
          return;
        }

        await mountRate();
        const token = getWidgetToken(slotEl);
        if (rateSiteKey && !token) {
          statusEl.className = "pwt-fb-status err";
          statusEl.textContent = "Please complete the verification check first.";
          return;
        }

        const fd = new FormData(form);
        const feedback = String(fd.get("feedback") || "").trim();
        const notifyEmail = String(fd.get("notify_email") || "").trim();
        const hp = String(fd.get("company_website") || "");

        submitBtn.disabled = true;
        statusEl.className = "pwt-fb-status";
        statusEl.textContent = "Sending…";

        try {
          const res = await fetch("/api/course-feedback", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              course: CFG.courseSlug || "api-testing",
              track: rateTrack,
              rating: rateValue,
              feedback,
              notify_email: notifyEmail,
              company_website: hp,
              turnstileToken: token,
            }),
          });
          const json = await res.json().catch(() => ({}));
          if (!res.ok) {
            statusEl.className = "pwt-fb-status err";
            statusEl.textContent = json.error || "Could not submit rating. Please retry.";
            resetWidget(slotEl);
            return;
          }
          markTrackRated(rateTrack);
          if (json.subscribed) markSubscribed();
          statusEl.className = "pwt-fb-status ok";
          statusEl.textContent = json.subscribed
            ? "✓ Thanks — feedback recorded and course alerts enabled."
            : "✓ Thanks — your track feedback was recorded.";
          resetWidget(slotEl);
        } catch {
          statusEl.className = "pwt-fb-status err";
          statusEl.textContent = "Network error. Please retry.";
        } finally {
          submitBtn.disabled = false;
        }
      });

      document.body.append(rateBackdrop, rateDrawer);
    }

    const alerts = readAlertsState();
    const canWaitlist = cfg?.features?.waitlistForm !== false;
    rateDrawer.querySelector("#pwt-rate-ctx").textContent = `${CFG.title} // Track ${track} · ${TRACKS[track]?.name ?? ""}`;
    rateDrawer.querySelectorAll(".pwt-rate-btn").forEach((b) => {
      b.classList.remove("active");
      b.setAttribute("aria-checked", "false");
    });
    rateDrawer.querySelector("#pwt-rate-note").value = "";
    const statusEl = rateDrawer.querySelector("#pwt-rate-status");
    statusEl.textContent = "";
    statusEl.className = "pwt-fb-status";

    const emailWrap = rateDrawer.querySelector("#pwt-rate-email-wrap");
    if (alerts.subscribed) {
      emailWrap.innerHTML = `<p class="pwt-rate-subnote">✓ Already subscribed to new-course alerts.</p>`;
    } else if (canWaitlist) {
      emailWrap.innerHTML = `
        <label class="pwt-fb-label" for="pwt-rate-email">Get notified about new trainings <span class="muted">(optional)</span></label>
        <input id="pwt-rate-email" name="notify_email" type="email" maxlength="254" autocomplete="email"
          placeholder="you@company.com" data-clarity-mask="true" />`;
    } else {
      emailWrap.innerHTML = "";
    }

    rateBackdrop.hidden = false;
    rateDrawer.hidden = false;
    rateDrawer.querySelector(".pwt-rate-btn")?.focus();
  }

  window.PWT = {
    CFG,
    BROWSE,
    MODULES,
    TRACKS,
    BUILT,
    get state() {
      return state;
    },
    save,
    applyPrefs,
    setPref,
    moduleStatus,
    trackSummary,
    totalCompletedModules,
    startDeck,
    markModuleComplete,
    certificateId,
    toast,
    isHostedRuntime,
    getPlatformConfig,
    mountTurnstileIn,
    getWidgetToken,
    resetWidget,
    readAlertsState,
    markSubscribed,
    dismissAlertsNudge,
    isTrackRated,
    markTrackRated,
    openRatingDrawer,
    resetProgress() {
      const prefs = state.prefs;
      state = empty();
      state.prefs = prefs;
      save();
    },
  };
})();
