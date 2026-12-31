(() => {
  const defaults = { font: "wenkai", size: "normal", width: "normal", spacing: "normal", memory: true };
  const base = new URL(document.querySelector(".site-brand")?.href || "/", location.href);
  const prefix = "mon:" + base.pathname;
  let current, dispose, preferences;

  function read(key, fallback) {
    try { return JSON.parse(localStorage.getItem(prefix + key)) ?? fallback; }
    catch { return fallback; }
  }
  function save(key, value) {
    try { localStorage.setItem(prefix + key, JSON.stringify(value)); return true; }
    catch { return false; }
  }
  function settings() {
    const saved = read("settings", {});
    const result = { ...defaults };
    for (const [key, choices] of Object.entries({
      font: ["wenkai", "song", "sans"], size: ["small", "normal", "large"],
      width: ["narrow", "normal", "wide"], spacing: ["tight", "normal", "loose"],
      memory: [true, false],
    })) {
      if (choices.includes(saved[key])) result[key] = saved[key];
    }
    return result;
  }
  function isLocalArticle(path) {
    if (typeof path !== "string" || !path.startsWith(base.pathname)) return false;
    try {
      const url = new URL(path, base);
      return url.origin === base.origin && url.pathname === path && !url.search && !url.hash;
    } catch { return false; }
  }
  function historyRows() {
    const rows = read("reading", []);
    return Array.isArray(rows) ? rows.filter(row =>
      isLocalArticle(row?.path)
      && typeof row.title === "string" && Number.isFinite(row.progress)
      && row.progress >= 0 && row.progress <= 1
    ).slice(0,12) : [];
  }

  function renderHistory(container) {
    const rows = preferences.memory ? historyRows() : [];
    container.hidden = !rows.length;
    container.replaceChildren();
    if (!rows.length) return;
    const details = document.createElement("details");
    const summary = document.createElement("summary");
    const last = rows.find(row => row.progress > 0 && row.progress < 1);
    summary.textContent = last ? "记录 (" + rows.length + ")" : "最近读过 · " + rows.length;
    function link(row) {
      const a = document.createElement("a");
      const resume = row.progress > 0 && row.progress < 1;
      const url = new URL(row.path, base);
      if (resume) url.searchParams.set("resume", "1");
      a.href = url.href;
      const title = document.createElement("span");
      title.textContent = row.title;
      const label = document.createElement("small");
      label.textContent = resume ? "继续 " + Math.round(row.progress * 100) + "%" :
        (row.progress === 1 ? "已读完" : "开始阅读");
      a.append(title, label);
      return a;
    }
    container.classList.toggle("has-resume", Boolean(last));
    if (last) container.append(link(last));
    details.append(summary, ...rows.map(link));
    const clear = document.createElement("button");
    clear.type = "button";
    clear.textContent = "清空本机记录";
    clear.addEventListener("click", () => {
      if (save("reading", [])) renderHistory(container);
    });
    details.append(clear);
    container.append(details);
  }

  function articleSettings(article) {
    const body = article.querySelector("[data-post-body]");
    const dialog = article.querySelector("#reader-options");
    const open = article.querySelector("[data-reader-open]");
    const leave = article.querySelector("[data-leave-focus]");
    const memory = dialog.querySelector("[data-memory]");
    const status = dialog.querySelector("[data-reader-status]");
    const prompt = article.querySelector("[data-resume-prompt]");
    const path = location.pathname;
    const title = article.querySelector(".post-header-title").textContent.trim();
    const tracked = article.hasAttribute("data-reading-article");
    const abort = new AbortController();
    const options = { signal: abort.signal };
    const frame = article.closest(".md-content__inner");
    let suspended = false;
    let lastPosition = null;
    let timeout;
    let ready = false;

    function apply() {
      dialog.querySelectorAll("[data-option]").forEach(group => {
        const key = group.dataset.option;
        const value = preferences[key];
        frame.dataset[key] = value;
        group.querySelectorAll("[data-value]").forEach(btn =>
          btn.setAttribute("aria-pressed", String(btn.dataset.value === value)));
      });
      memory.checked = preferences.memory;
      if (!preferences.memory) prompt.hidden = true;
    }
    function change(next) {
      preferences = { ...preferences, ...next };
      apply();
      const stored = save("settings", preferences);
      if (!stored) status.textContent = "浏览器未允许本地存储，本次设置只在本页生效。";
      return stored;
    }
    function focusMode(enabled) {
      document.body.classList.toggle("garden-focus-mode", enabled);
      leave.hidden = !enabled;
      if (enabled) leave.focus({ preventScroll: true });
    }
    apply();
    open.hidden = false;
    open.addEventListener("click", () => {
      dialog.returnValue = "";
      dialog.showModal();
    });
    dialog.addEventListener("close", () => {
      if (dialog.returnValue === "focus" && article.isConnected) focusMode(true);
    });
    dialog.addEventListener("click", event => {
      const button = event.target.closest("[data-value]");
      if (button) change({ [button.parentElement.dataset.option]: button.dataset.value });
      if (event.target === dialog) dialog.close();
    });
    leave.addEventListener("click", () => focusMode(false));
    document.addEventListener("keydown", event => {
      if (event.key === "Escape" && !leave.hidden && !dialog.open) focusMode(false);
    }, options);
    // The search overlay lives inside the header hidden by focus mode.
    document.querySelector("#__search")?.addEventListener("change", event => {
      if (event.target.checked && !leave.hidden) focusMode(false);
    }, options);
    dialog.querySelector("[data-reader-reset]").addEventListener("click", () =>
      change({ ...defaults, memory: preferences.memory }));
    memory.addEventListener("change", () => {
      const stored = change({memory: memory.checked});
      suspended = !memory.checked;
      lastPosition = null;
      if (!stored) return;
      if (memory.checked) status.textContent = "将记录之后的阅读位置。";
      else status.textContent = "已暂停记录，可随时清空已有记录。";
    });
    dialog.querySelector("[data-clear-history]").addEventListener("click", () => {
      suspended = true;
      lastPosition = null;
      prompt.hidden = true;
      status.textContent = save("reading", []) ? "记录已清空，本页不再记录。" : "浏览器未允许清空记录。";
    });

    // Persist a relative position within a paragraph as well as a page fraction.
    // A change of viewport or type size should keep the same paragraph in view.
    const headerHeight = () => leave.hidden ? document.querySelector(".site-header")?.offsetHeight || 0 : 0;
    function record(row) {
      if (!tracked || suspended || !preferences.memory || !row) return;
      const rows = historyRows().filter(item => item.path !== path);
      save("reading", [{ title, path, ...row }, ...rows].slice(0,12));
    }
    function flush() {
      clearTimeout(timeout);
      if (lastPosition) record(lastPosition);
      lastPosition = null;
    }
    function capture() {
      // Instant navigation changes the URL before replacing the outgoing article.
      // Ignore that transition's scroll reset, keeping the actual reading line.
      if (!tracked || suspended || !ready || !preferences.memory || !prompt.hidden ||
          !body.isConnected || location.pathname !== path) return;
      const box = body.getBoundingClientRect();
      const top = headerHeight() + 16;
      if (box.height <= 0 || box.top > top) return;
      if (box.bottom <= innerHeight + 8) lastPosition = {progress: 1};
      else {
        const progress = Math.min(.99, Math.max(.01, (top - box.top) / box.height));
        const blocks = body.children;
        let index = 0;
        // Find the last block whose start is above the reading line.
        let hi = blocks.length;
        while (index + 1 < hi) {
          const mid = (index + hi) >> 1;
          if (blocks[mid].getBoundingClientRect().top <= top) index = mid;
          else hi = mid;
        }
        const block = blocks[index]?.getBoundingClientRect();
        const fraction = block?.height ? Math.max(0,(top - block.top) / block.height) : 0;
        lastPosition = { progress, index, fraction, count: blocks.length };
      }
      clearTimeout(timeout);
      timeout = setTimeout(flush, 300);
    }
    const previous = tracked && preferences.memory && historyRows().find(row => row.path === path);
    function resume() {
      prompt.hidden = true;
      const block = previous.count === body.children.length
        && Number.isInteger(previous.index) && previous.index >= 0
        && Number.isFinite(previous.fraction) && previous.fraction >= 0
        && body.children[previous.index];
      const box = (block || body).getBoundingClientRect();
      const amount = block ? previous.fraction : previous.progress;
      window.scrollBy({top: box.top + box.height * amount - headerHeight() - 16, behavior: "instant"});
    }
    const url = new URL(location.href);
    const automatic = url.searchParams.get("resume") === "1";
    if (automatic) {
      url.searchParams.delete("resume");
      try { history.replaceState(history.state, "", url); } catch { /* Optional URL cleanup. */ }
    }
    if (previous && previous.progress > 0 && previous.progress < 1 && !url.hash) {
      if (automatic) {
        document.fonts.ready.then(() => requestAnimationFrame(() => {
          if (body.isConnected && location.pathname === path && preferences.memory
              && !suspended && innerHeight > 0) resume();
        }));
      } else {
        prompt.hidden = false;
        const jump = prompt.querySelector("[data-resume]");
        jump.textContent = "继续上次阅读 · " + Math.round(previous.progress * 100) + "%";
        jump.addEventListener("click", resume);
        prompt.querySelector("[data-start-over]").addEventListener("click", () => {
          prompt.hidden = true;
          record({progress: 0});
        });
      }
    }
    if (!previous) record({ progress: 0 });
    requestAnimationFrame(() => {
      ready = true;
      // The first TOC jump can finish before the new article gets a scroll event.
      if (url.hash) capture();
    });
    window.addEventListener("scroll", () => {
      if (!prompt.hidden && body.getBoundingClientRect().top < -80) prompt.hidden = true;
      capture();
    }, { ...options, passive: true });
    window.addEventListener("pagehide", flush, options);
    document.addEventListener("visibilitychange", () => { if (document.hidden) flush(); }, options);
    window.addEventListener("storage", event => {
      if (event.key === prefix + "settings" || event.key === null) {
        const wasEnabled = preferences.memory;
        preferences = settings();
        if (!preferences.memory) lastPosition = null;
        if (!wasEnabled && preferences.memory) suspended = false;
        apply();
      }
      if (event.key === null || (event.key === prefix + "reading" && !historyRows().length)) {
        lastPosition = null;
        prompt.hidden = true;
        suspended = true;
      }
    }, options);
    return () => {
      abort.abort();
      flush();
      focusMode(false);
      if (dialog.open) dialog.close();
    };
  }

  function initialize() {
    const next = document.querySelector(".post-page, [data-reading-history]");
    if (current === next) return;
    dispose?.();
    dispose = null;
    current = next;
    if (!next) return;
    preferences = settings();
    if (next.hasAttribute("data-reading-history")) renderHistory(next);
    else dispose = articleSettings(next);
  }
  initialize();
  window.addEventListener("storage", event => {
    if (!current?.hasAttribute("data-reading-history")) return;
    if (event.key === prefix + "reading" || event.key === prefix + "settings" || event.key === null) {
      preferences = settings();
      renderHistory(current);
    }
  });
  if (typeof document$ !== "undefined") document$.subscribe(initialize);
})();
