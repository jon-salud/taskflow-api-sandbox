(function () {
  "use strict";

  const THEME_KEY = "learn-portal.theme";
  const html = document.documentElement;
  const themeBtn = document.getElementById("theme-toggle");

  function syncThemeBtn() {
    if (!themeBtn) return;
    const isDark = html.dataset.theme === "dark";
    themeBtn.setAttribute("aria-pressed", String(isDark));
    themeBtn.textContent = isDark ? "Light" : "Dark";
  }

  syncThemeBtn();
  themeBtn?.addEventListener("click", () => {
    const next = html.dataset.theme === "dark" ? "light" : "dark";
    if (next === "dark") html.dataset.theme = "dark";
    else delete html.dataset.theme;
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

  async function mountWidgets(siteKey) {
    if (!siteKey) return;
    turnstileState.siteKey = siteKey;
    try {
      const ts = await loadTurnstileScript();
      const slots = [
        { id: "turnstile-waitlist", action: "waitlist" },
        { id: "turnstile-workshop", action: "workshop" },
      ];
      for (const slot of slots) {
        const el = document.getElementById(slot.id);
        if (!el || turnstileState.widgets.has(slot.id)) continue;
        const widgetId = ts.render(el, {
          sitekey: siteKey,
          action: slot.action,
          theme: html.dataset.theme === "dark" ? "dark" : "light",
        });
        turnstileState.widgets.set(slot.id, widgetId);
      }
    } catch {
      /* Turnstile load failure is surfaced if user submits */
    }
  }

  if (isHosted) {
    fetch("/api/config")
      .then((r) => (r.ok ? r.json() : null))
      .then((cfg) => {
        if (cfg?.turnstileSiteKey) mountWidgets(cfg.turnstileSiteKey);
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
          role: String(fd.get("role") || ""),
          interests: fd.getAll("interests").map(String),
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
      setStatus(
        wlStatus,
        data.alreadySubscribed
          ? "You're already on the list — we updated your preferences."
          : "You're on the list! We'll email you when Course #2 launches.",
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
