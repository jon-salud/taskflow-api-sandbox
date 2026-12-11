(function () {
  "use strict";

  const THEME_KEY = "learn-portal.theme";
  const html = document.documentElement;
  const themeBtn = document.getElementById("theme-toggle");

  function syncThemeBtn() {
    if (!themeBtn) return;
    const isDark = html.dataset.theme !== "light";
    themeBtn.setAttribute("aria-pressed", String(isDark));
    themeBtn.textContent = isDark ? "Light" : "Dark";
  }

  syncThemeBtn();
  themeBtn?.addEventListener("click", () => {
    const next = html.dataset.theme === "light" ? "dark" : "light";
    html.dataset.theme = next;
    try {
      localStorage.setItem(THEME_KEY, next);
    } catch {}
    syncThemeBtn();
  });

  const isHosted = location.protocol === "http:" || location.protocol === "https:";
  const turnstileState = {
    siteKey: "",
    scriptPromise: null,
    widgets: new Map(),
  };

  function loadTurnstileScript() {
    if (turnstileState.scriptPromise) return turnstileState.scriptPromise;
    turnstileState.scriptPromise = new Promise((resolve, reject) => {
      if (window.turnstile) return resolve(window.turnstile);
      const s = document.createElement("script");
      s.src = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
      s.async = true;
      s.defer = true;
      s.onload = () => resolve(window.turnstile);
      s.onerror = () => reject(new Error("Could not load verification widget."));
      document.head.appendChild(s);
    });
    return turnstileState.scriptPromise;
  }

  const ALERTS_KEY = "learn-jonsalud.alerts.v1";

  function readAlerts() {
    try {
      const raw = JSON.parse(localStorage.getItem(ALERTS_KEY) || "{}");
      return { subscribed: !!raw.subscribed, dismissed: !!raw.dismissed, ratedTracks: raw.ratedTracks || {} };
    } catch {
      return { subscribed: false, dismissed: false, ratedTracks: {} };
    }
  }

  function markSubscribed() {
    const cur = readAlerts();
    cur.subscribed = true;
    try {
      localStorage.setItem(ALERTS_KEY, JSON.stringify(cur));
    } catch {}
  }

  const DEFAULT_FEATURES = {
    waitlistForm: true,
    workshopForm: false,
  };
  let activeFeatures = { ...DEFAULT_FEATURES };

  function applyFeatures(raw) {
    activeFeatures = {
      waitlistForm: typeof raw?.waitlistForm === "boolean" ? raw.waitlistForm : DEFAULT_FEATURES.waitlistForm,
      workshopForm: typeof raw?.workshopForm === "boolean" ? raw.workshopForm : DEFAULT_FEATURES.workshopForm,
    };

    document.querySelectorAll("[data-feature]").forEach((el) => {
      const key = el.dataset.feature;
      el.hidden = !activeFeatures[key];
    });

    document.querySelectorAll("[data-feature-fallback]").forEach((el) => {
      const key = el.dataset.featureFallback;
      if (key === "workshopForm") {
        el.hidden = !(!activeFeatures.workshopForm && activeFeatures.waitlistForm);
      } else {
        el.hidden = !!activeFeatures[key];
      }
    });

    const formsSection = document.getElementById("forms-section");
    if (formsSection) formsSection.hidden = !activeFeatures.workshopForm;
  }

  applyFeatures(DEFAULT_FEATURES);

  async function ensureWidget(slotId, action) {
    if (!turnstileState.siteKey) return;
    if (turnstileState.widgets.has(slotId)) return;
    const el = document.getElementById(slotId);
    if (!el) return;
    try {
      const ts = await loadTurnstileScript();
      if (turnstileState.widgets.has(slotId)) return;
      const widgetId = ts.render(el, {
        sitekey: turnstileState.siteKey,
        action,
        theme: html.dataset.theme === "light" ? "light" : "dark",
      });
      turnstileState.widgets.set(slotId, widgetId);
    } catch {
      /* Turnstile load failure is surfaced if user submits */
    }
  }

  if (isHosted) {
    fetch("/api/config")
      .then((r) => (r.ok ? r.json() : null))
      .then((cfg) => {
        if (cfg?.features) applyFeatures(cfg.features);
        if (cfg?.turnstileSiteKey) turnstileState.siteKey = cfg.turnstileSiteKey;
      })
      .catch(() => {});
  }

  function getTurnstileToken(slotId) {
    if (!turnstileState.siteKey) return "";
    const widgetId = turnstileState.widgets.get(slotId);
    if (widgetId === undefined || !window.turnstile) return "";
    return window.turnstile.getResponse(widgetId) || "";
  }

  function resetTurnstile(slotId) {
    const widgetId = turnstileState.widgets.get(slotId);
    if (widgetId !== undefined && window.turnstile) {
      window.turnstile.reset(widgetId);
    }
  }

  function setStatus(el, msg, kind) {
    if (!el) return;
    el.textContent = msg;
    el.className = "form-status" + (kind ? " " + kind : "");
  }

  const waitlistForm = document.getElementById("waitlist-form");
  const wlStatus = document.getElementById("wl-status");
  if (readAlerts().subscribed) {
    setStatus(wlStatus, "✓ You're on the new-course alert list.", "ok");
  }
  const mountWl = () => ensureWidget("turnstile-waitlist", "waitlist");
  waitlistForm?.addEventListener("focusin", mountWl, { once: true });
  waitlistForm?.addEventListener("click", mountWl, { once: true });

  waitlistForm?.addEventListener("submit", async (e) => {
    e.preventDefault();
    if (!isHosted) {
      setStatus(wlStatus, "Forms require the hosted site (learn.jonsalud.net).", "err");
      return;
    }

    const fd = new FormData(waitlistForm);
    const email = String(fd.get("email") || "").trim();
    if (!email || !email.includes("@")) {
      setStatus(wlStatus, "Please enter a valid email address.", "err");
      return;
    }

    await mountWl();
    const token = getTurnstileToken("turnstile-waitlist");
    if (turnstileState.siteKey && !token) {
      setStatus(wlStatus, "Please complete the verification check first.", "err");
      return;
    }

    const btn = waitlistForm.querySelector("[data-submit]");
    if (btn) btn.disabled = true;
    setStatus(wlStatus, "Submitting…", "");

    try {
      const res = await fetch("/api/waitlist", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          email,
          source: "portal",
          company_website: String(fd.get("company_website") || ""),
          turnstileToken: token,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setStatus(wlStatus, data.error || "Could not save your signup. Please try again.", "err");
        resetTurnstile("turnstile-waitlist");
        return;
      }
      markSubscribed();
      setStatus(
        wlStatus,
        data.alreadySubscribed
          ? "✓ You're already on the alert list."
          : "✓ You're on the list — we'll email you when Course #2 drops.",
        "ok"
      );
      waitlistForm.reset();
      resetTurnstile("turnstile-waitlist");
    } catch {
      setStatus(wlStatus, "Network error. Your input is preserved — please retry.", "err");
    } finally {
      if (btn) btn.disabled = false;
    }
  });

  const workshopForm = document.getElementById("workshop-form");
  const wsStatus = document.getElementById("ws-status");
  const mountWs = () => ensureWidget("turnstile-workshop", "workshop");
  workshopForm?.addEventListener("focusin", mountWs, { once: true });
  workshopForm?.addEventListener("click", mountWs, { once: true });

  workshopForm?.addEventListener("submit", async (e) => {
    e.preventDefault();
    if (!isHosted) {
      setStatus(wsStatus, "Forms require the hosted site (learn.jonsalud.net).", "err");
      return;
    }

    const fd = new FormData(workshopForm);
    const name = String(fd.get("name") || "").trim();
    const email = String(fd.get("email") || "").trim();
    const message = String(fd.get("message") || "").trim();
    if (!name || !email || !email.includes("@") || !message) {
      setStatus(wsStatus, "Please fill in your name, work email, and workshop goals.", "err");
      return;
    }

    await mountWs();
    const token = getTurnstileToken("turnstile-workshop");
    if (turnstileState.siteKey && !token) {
      setStatus(wsStatus, "Please complete the verification check first.", "err");
      return;
    }

    const btn = workshopForm.querySelector("[data-submit]");
    if (btn) btn.disabled = true;
    setStatus(wsStatus, "Sending inquiry…", "");

    try {
      const res = await fetch("/api/workshop", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name,
          email,
          team_size: String(fd.get("team_size") || ""),
          message,
          company_website: String(fd.get("company_website") || ""),
          turnstileToken: token,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setStatus(wsStatus, data.error || "Could not send inquiry. Please try again.", "err");
        resetTurnstile("turnstile-workshop");
        return;
      }
      setStatus(wsStatus, "Thanks! Your workshop inquiry has been recorded.", "ok");
      workshopForm.reset();
      resetTurnstile("turnstile-workshop");
    } catch {
      setStatus(wsStatus, "Network error. Your message is preserved — please retry.", "err");
    } finally {
      if (btn) btn.disabled = false;
    }
  });
})();
