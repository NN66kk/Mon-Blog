const CODE_LANGUAGE_LABELS = {
  ansi: "ANSI",
  bash: "BASH",
  c: "C",
  cpp: "C++",
  csharp: "C#",
  css: "CSS",
  dataview: "DATAVIEW",
  diff: "DIFF",
  gitignore: "GITIGNORE",
  html: "HTML",
  ini: "INI",
  java: "JAVA",
  javascript: "JS",
  js: "JS",
  json: "JSON",
  jsx: "JSX",
  markdown: "MD",
  md: "MD",
  powershell: "POWERSHELL",
  py: "PYTHON",
  python: "PYTHON",
  sh: "SHELL",
  shell: "SHELL",
  sql: "SQL",
  text: "TXT",
  toml: "TOML",
  ts: "TS",
  tsx: "TSX",
  typescript: "TS",
  xml: "XML",
  yaml: "YAML",
  yml: "YAML",
};

function getCodeLanguage(frame) {
  const code = frame.querySelector("code");
  const classes = [
    ...Array.from(frame.classList),
    ...(code ? Array.from(code.classList) : []),
  ];
  const languageClass = classes.find((name) => name.startsWith("language-"));

  return languageClass ? languageClass.slice("language-".length) : "text";
}

function enhanceCodeBlocks(root = document) {
  root.querySelectorAll(".md-typeset .highlight").forEach((frame) => {
    const language = getCodeLanguage(frame).toLowerCase();
    const label = CODE_LANGUAGE_LABELS[language]
      || language.replace(/[^a-z0-9+#.-]/gi, "").toUpperCase()
      || "CODE";
    const pre = frame.querySelector("pre");
    const shell = frame.closest(".highlighttable") || frame;

    frame.dataset.codeEnhanced = "true";
    frame.dataset.codeLanguage = language;
    frame.dataset.codeLabel = label;
    shell.dataset.codeEnhanced = "true";
    shell.dataset.codeLanguage = language;
    shell.dataset.codeLabel = label;

    if (pre) {
      pre.setAttribute("aria-label", `${label} 代码`);

      const code = pre.querySelector("code");
      const scroller = code || pre;
      function measure() {
        const overflows = scroller.scrollWidth > scroller.clientWidth + 1;
        if (overflows) scroller.tabIndex = 0;
        else scroller.removeAttribute("tabindex");
        if (overflows) shell.dataset.codeScrollable = "true";
        else delete shell.dataset.codeScrollable;
      }

      // A separate line-number column must stay aligned with its source.
      if (code && shell === frame && !frame.querySelector(".code-wrap")) {
        const button = document.createElement("button");
        button.type = "button";
        button.className = "code-wrap";
        button.setAttribute("aria-label", "自动换行");
        button.title = "切换代码自动换行";
        function setWrap(enabled) {
          frame.dataset.wrap = String(enabled);
          button.setAttribute("aria-pressed", String(enabled));
        }
        setWrap(window.matchMedia("(max-width: 660px)").matches);
        button.addEventListener("click", () => {
          setWrap(frame.dataset.wrap !== "true");
          measure();
        });
        frame.append(button);
      }
      window.requestAnimationFrame(measure);
    }
  });
}

function updatePostStats(root = document) {
  const body = root.querySelector("[data-post-body]");
  const stats = root.querySelector("[data-reading-stats]");

  if (!body || !stats || stats.dataset.readingStatsReady === "true") {
    return;
  }

  const text = body.textContent.replace(/\s+/g, " ").trim();
  const cjkCount = (text.match(/[\u3400-\u9fff]/g) || []).length;
  const latinCount = (
    text.replace(/[\u3400-\u9fff]/g, " ").match(/[a-z0-9][a-z0-9_+#.-]*/gi)
    || []
  ).length;
  const total = cjkCount + latinCount;
  const minutes = Math.max(1, Math.ceil(total / 500));
  const countTarget = stats.querySelector("[data-reading-count]");
  const minutesTarget = stats.querySelector("[data-reading-minutes]");

  if (countTarget) {
    countTarget.textContent = `${total.toLocaleString("zh-CN")} 字`;
  }

  if (minutesTarget) {
    minutesTarget.textContent = `${minutes} 分钟`;
  }

  stats.dataset.readingStatsReady = "true";
}

function updateReadingProgress(root = document) {
  const progress = root.querySelector("[data-reading-progress]");
  const article = root.querySelector(".post-page");

  if (!progress || !article) {
    return;
  }

  const articleTop = article.getBoundingClientRect().top + window.scrollY;
  const body = root.querySelector("[data-post-body]");
  const articleEnd = body ? body.getBoundingClientRect().bottom + window.scrollY
    : articleTop + article.offsetHeight;
  const available = Math.max(1, articleEnd - articleTop - window.innerHeight);
  const value = Math.min(1, Math.max(0, (window.scrollY - articleTop) / available));

  progress.style.setProperty("--reading-progress", String(value));
}

function updateHeaderState(root = document) {
  const header = root.querySelector(".site-header");

  if (header) {
    header.toggleAttribute("data-scrolled", window.scrollY > 12);
  }
}

const PAGE_LAYOUT_CLASSES = [
  "layout-home",
  "layout-archive",
  "layout-collection",
  "layout-article",
  "layout-about",
  "layout-redirect",
  "layout-page",
  "layout-topics",
  "layout-projects",
];

function syncPageLayout(root = document) {
  const marker = root.querySelector(".md-content [data-page-layout]");
  const content = root.querySelector(".md-content[data-page-type]");
  const layout = marker?.dataset.pageLayout || content?.dataset.pageType || "page";
  const collection = content?.dataset.pageCollection || "";

  document.body.classList.remove(...PAGE_LAYOUT_CLASSES);
  document.body.classList.add(`layout-${layout}`);
  document.documentElement.dataset.pageLayout = layout;

  root.querySelectorAll("[data-site-nav], [data-site-nav-collection]").forEach((link) => {
    const target = link.dataset.siteNav;
    const targetCollection = link.dataset.siteNavCollection;
    const active = Boolean(
      (target === "home" && layout === "home")
      || (target === "articles" && ["archive", "article", "collection"].includes(layout))
      || (target === "archive" && ["archive", "article"].includes(layout))
      || (target === "about" && layout === "about")
      || (target === "topics" && layout === "topics")
      || (target === "projects" && layout === "projects")
      || (targetCollection && layout === "collection" && targetCollection === collection)
    );

    link.classList.toggle("is-active", active);
    if (active) {
      link.setAttribute("aria-current", "page");
    } else {
      link.removeAttribute("aria-current");
    }
  });
}

function getFocusableElements(container) {
  return Array.from(container.querySelectorAll(
    'a[href], button:not([disabled]), input:not([disabled]), [tabindex]:not([tabindex="-1"])',
  )).filter((element) => !element.closest("[hidden]") && !element.hidden);
}

// Both sheets disappear at the desktop breakpoint. Also release the lock
// if Material already detached the article on a back/forward navigation.
function dismissMobilePanels(root = document) {
  for (const selector of ["[data-site-menu-panel]", "[data-article-toc]"]) {
    root.querySelector(selector + '[data-open="true"]')?.dispatchEvent(new Event("garden-dismiss"));
  }
  root.body.classList.remove("article-toc-open", "site-menu-open");
}

function initializeSiteMenu(root = document) {
  const button = root.querySelector("[data-site-menu-button]");
  const panel = root.querySelector("[data-site-menu-panel]");

  if (!button || !panel || panel.dataset.siteMenuBound === "true") {
    return;
  }

  let lastFocused = null;

  function closeMenu({ restoreFocus = true } = {}) {
    delete panel.dataset.open;
    panel.inert = true;
    button.setAttribute("aria-expanded", "false");
    button.setAttribute("aria-label", "打开站点导航");
    document.body.classList.remove("site-menu-open");

    if (restoreFocus && lastFocused instanceof HTMLElement) {
      lastFocused.focus({ preventScroll: true });
    }
    panel.setAttribute("aria-hidden", "true");
  }

  function openMenu() {
    lastFocused = button;
    panel.dataset.open = "true";
    panel.setAttribute("aria-hidden", "false");
    panel.inert = false;
    button.setAttribute("aria-expanded", "true");
    button.setAttribute("aria-label", "关闭站点导航");
    document.body.classList.add("site-menu-open");
    getFocusableElements(panel)[0]?.focus();
  }

  panel.addEventListener("garden-dismiss", () => closeMenu({ restoreFocus: false }));
  button.addEventListener("click", () => {
    if (panel.dataset.open === "true") {
      closeMenu();
    } else {
      openMenu();
    }
  });

  panel.querySelectorAll("[data-site-menu-close]").forEach((element) => {
    element.addEventListener("click", () => closeMenu());
  });

  panel.querySelectorAll("a[href]").forEach((link) => {
    link.addEventListener("click", () => closeMenu({ restoreFocus: false }));
  });

  panel.addEventListener("keydown", (event) => {
    if (event.key === "Escape") {
      event.preventDefault();
      closeMenu();
      return;
    }

    if (event.key !== "Tab") {
      return;
    }

    const focusable = getFocusableElements(panel);
    const first = focusable[0];
    const last = focusable[focusable.length - 1];

    if (!first || !last) {
      event.preventDefault();
    } else if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  });

  panel.dataset.siteMenuBound = "true";
  closeMenu({ restoreFocus: false });
}

let disposeSiteSearch = null;
const searchMetadataCache = new Map();

function searchMetadataKey(href, baseUrl) {
  try {
    const url = new URL(href, baseUrl);
    return `${url.origin}${decodeURIComponent(url.pathname)}`;
  } catch (error) {
    return "";
  }
}

const searchFields = new WeakMap();
function normalizeSearchText(text) {
  if (typeof text !== "string") return "";
  return text.normalize("NFKC").toLowerCase()
    .replace(/[\u200b\u200c\u200d]/g, "").replace(/\s+/g, " ").trim();
}

function searchTopics(entry) {
  return Array.isArray(entry.topics) ? entry.topics.filter(topic => typeof topic === "string") : [];
}

function prepareSearchFields(entry) {
  return {
    title: normalizeSearchText(entry.title),
    topics: normalizeSearchText([...searchTopics(entry), typeof entry.series === "string" ? entry.series : ""].join(" ")),
    description: normalizeSearchText(entry.description),
  };
}

function indexSearchMetadata(entries, baseUrl) {
  const index = new Map();
  if (!Array.isArray(entries)) return index;
  const root = new URL(baseUrl);
  const prefix = root.pathname.replace(/\/?$/, "/");
  for (const entry of entries) {
    if (!entry || typeof entry.url !== "string" || !entry.url.trim()) continue;
    if (["title", "collection", "date", "series", "description"].some(field =>
      entry[field] != null && typeof entry[field] !== "string")) continue;
    // Only generated article routes belong here. A malformed row must not
    // break the rest of the catalog or become a link outside this site.
    let url;
    try { url = new URL(entry.url, root); } catch { continue; }
    if (url.origin !== root.origin || url.username || url.password || url.search || url.hash ||
        !url.pathname.startsWith(prefix) || url.pathname === prefix) continue;
    const key = searchMetadataKey(url.href, root);
    if (!key || index.has(key)) continue;
    searchFields.set(entry, prepareSearchFields(entry));
    index.set(key, entry);
  }
  return index;
}

function searchRanker(query, titleOnly = false) {
  const phrase = normalizeSearchText(query);
  const words = [...new Set(phrase.split(" "))];
  const match = (text, word) => word === "ai"
    ? /(^|[^a-z])ai(?![a-z])/.test(text) : text.includes(word);
  return entry => {
    if (!phrase || !entry) return 0;
    const { title, topics, description } = searchFields.get(entry) || prepareSearchFields(entry);
    if (title === phrase) return 600;
    const inTitle = words.filter(word => match(title, word)).length;
    if (inTitle === words.length) return title.includes(phrase) ? 550 : 500;
    if (words.every(word => match(topics, word) || match(title, word))) return 400 + inTitle;
    if (titleOnly) return 0;
    const combined = title + " " + topics + " " + description;
    if (words.every(word => match(combined, word))) return 300 + inTitle;
    return inTitle * 10;
  };
}

function searchRank(entry, query, titleOnly = false) {
  return searchRanker(query, titleOnly)(entry);
}

function initializeSearchButton(root = document) {
  const button = root.querySelector("[data-site-search-button]");
  const toggle = root.querySelector("#__search");
  const dialog = root.querySelector("[data-md-component='search']");
  const query = dialog?.querySelector("[data-md-component='search-query']");

  if (!button || !toggle || !dialog || !query || button.dataset.siteSearchBound === "true") {
    return;
  }

  // Instant navigation may replace the header. Retire its document listeners.
  disposeSiteSearch?.();
  const controller = new AbortController();
  const events = { signal: controller.signal };
  const idle = dialog.querySelector("[data-search-idle]");
  const empty = dialog.querySelector("[data-search-empty]");
  const full = dialog.querySelector("[data-md-component='search-result']");
  const meta = full.querySelector(".md-search-result__meta");
  const list = full.querySelector(".md-search-result__list");
  const direct = dialog.querySelector("[data-title-results]");
  const scopes = dialog.querySelectorAll("[data-search-scope]");
  const scrollwrap = dialog.querySelector(".md-search__scrollwrap");
  // The header survives instant navigation. Resolve its relative data URLs
  // while they still belong to the page that rendered the header.
  const metadataUrl = dialog.dataset.searchMetadataUrl
    ? new URL(dialog.dataset.searchMetadataUrl, window.location.href).href : "";
  const metadataBaseUrl = new URL(dialog.dataset.searchBaseUrl || "./", window.location.href).href;
  let active = false;
  let composing = false;
  let returnFocus = button;
  let restoreFocus = true;
  let previousOverflow = null;
  let queryValue = query.value;
  let resultValue = null;
  let emptyTimer = null;
  let searchMetadata = null;
  let titles = false;
  let unavailable = false;

  function showTitles() {
    direct.hidden = !titles || !query.value.trim();
    full.hidden = titles;
    if (titles && empty) empty.hidden = true;
    if (direct.hidden) return;
    const rank = searchRanker(query.value, true);
    const matches = [...(searchMetadata?.values() || [])].map(entry =>
      ({ entry, rank: rank(entry) }))
      .filter(item => item.rank > 0).sort((a,b) => b.rank - a.rank);
    direct.firstElementChild.textContent = unavailable ? "文章目录暂时无法加载，请切换至全文搜索" :
      !searchMetadata ? "正在加载文章目录…" : matches.length ? matches.length + " 篇文章" :
      "没有匹配的标题或主题，可切换至全文搜索";
    const links = matches.map(({entry}) => {
      const link = document.createElement("a");
      link.className = "garden-search__recent-link";
      link.href = new URL(entry.url, metadataBaseUrl).href;
      const copy = document.createElement("span");
      const heading = document.createElement("strong");
      heading.textContent = entry.title;
      const details = document.createElement("small");
      details.textContent = [entry.collection, entry.date, ...searchTopics(entry).slice(0, 2)]
        .filter(Boolean).join(" · ");
      copy.append(details, heading);
      link.append(copy);
      return link;
    });
    direct.lastElementChild.replaceChildren(...links);
  }

  function selectScope(value) {
    titles = value === "titles";
    if (titles && unavailable) loadSearchMetadata();
    scopes.forEach(btn => btn.setAttribute("aria-pressed", String(btn.dataset.searchScope === value)));
    if (scrollwrap) scrollwrap.scrollTop = 0;
    showTitles();
    query.focus({ preventScroll: true });
  }
  scopes.forEach(btn => btn.addEventListener("click", () => selectScope(btn.dataset.searchScope), events));

  function decorateSearchResults() {
    if (!searchMetadata || !list?.isConnected) return;
    const ranked = [];
    const rank = searchRanker(query.value);
    list.querySelectorAll(".md-search-result__item").forEach((item) => {
      const link = item.querySelector(".md-search-result__link");
      const article = link?.querySelector(".md-search-result__article");
      if (!article) return;
      const entry = searchMetadata.get(searchMetadataKey(link.href, window.location.href));
      ranked.push({item, rank: rank(entry || {title: article.querySelector("h1")?.textContent})});
      if (!entry || article.querySelector(".garden-search-result-meta")) return;
      const metadata = document.createElement("div");
      metadata.className = "garden-search-result-meta";
      const collection = document.createElement("span");
      collection.textContent = entry.collection;
      metadata.append(collection);
      if (entry.date) {
        const date = document.createElement("time");
        date.dateTime = entry.date;
        date.textContent = entry.date;
        metadata.append(date);
      }
      article.prepend(metadata);
      if (!article.querySelector("p") && entry.description) {
        const excerpt = document.createElement("p");
        excerpt.textContent = entry.description;
        article.append(excerpt);
      }
    });
    // Material appends more hits on scroll. Preserve the native score for ties
    // and don't move the list while a reader is already browsing later hits.
    if (scrollwrap.scrollTop > 0 || list.contains(document.activeElement)) return;
    ranked.sort((a,b) => b.rank - a.rank).forEach(({item}, index) => {
      if (item !== list.children[index]) list.insertBefore(item, list.children[index]);
    });
  }

  function loadSearchMetadata() {
    unavailable = !metadataUrl;
    if (!metadataUrl) return;
    if (!searchMetadataCache.has(metadataUrl)) {
      searchMetadataCache.set(metadataUrl, fetch(metadataUrl)
        .then((response) => {
          if (!response.ok) throw new Error("Search metadata unavailable");
          return response.json();
        }).then((entries) => {
          const index = indexSearchMetadata(entries, metadataBaseUrl);
          if (!Array.isArray(entries) || (entries.length && !index.size)) throw new Error("Invalid search catalog");
          return index;
        })
        .catch(() => { searchMetadataCache.delete(metadataUrl); return null; }));
    }
    searchMetadataCache.get(metadataUrl).then((metadata) => {
      if (controller.signal.aborted) return;
      searchMetadata = metadata;
      unavailable = !metadata;
      showTitles();
      decorateSearchResults();
    });
  }

  function unlockScroll() {
    document.body.classList.remove("site-search-open");
    if (previousOverflow) {
      document.body.style.overflow = previousOverflow.body;
      document.documentElement.style.overflow = previousOverflow.html;
      previousOverflow = null;
    }
  }

  function syncExpanded() {
    const nextActive = toggle.checked;
    button.setAttribute("aria-expanded", String(nextActive));
    if (!nextActive && dialog.contains(document.activeElement)) document.activeElement.blur();
    dialog.setAttribute("aria-hidden", String(!nextActive));

    if (nextActive === active) {
      return;
    }

    active = nextActive;
    if (active) {
      dismissMobilePanels();
      loadSearchMetadata();
      if (!dialog.contains(document.activeElement)) {
        returnFocus = document.activeElement instanceof HTMLElement
          && document.activeElement !== document.body && !document.activeElement.closest("[inert]")
          ? document.activeElement : button;
      }
      previousOverflow = {
        body: document.body.style.overflow,
        html: document.documentElement.style.overflow,
      };
      document.body.style.overflow = "hidden";
      document.documentElement.style.overflow = "hidden";
      document.body.classList.add("site-search-open");
    } else {
      unlockScroll();
      if (restoreFocus) {
        const target = returnFocus?.isConnected ? returnFocus : button;
        target.focus({ preventScroll: true });
      }
      restoreFocus = true;
    }
  }

  function setOpen(open) {
    if (toggle.checked !== open) {
      toggle.checked = open;
      toggle.dispatchEvent(new Event("change", { bubbles: true }));
    }
    syncExpanded();
  }

  function openSearch(event) {
    setOpen(true);
    // Safari does not always focus buttons on click; remember the actual opener.
    if (event?.currentTarget === button) returnFocus = button;
    // Keep this synchronous with the gesture so iOS can open its keyboard.
    query.focus({ preventScroll: true });
    query.select();
  }

  function syncQueryState() {
    if (query.value !== queryValue) {
      queryValue = query.value;
      resultValue = null;
      window.clearTimeout(emptyTimer);
      if (empty) empty.hidden = true;
      if (scrollwrap) scrollwrap.scrollTop = 0;
      showTitles();
    }
    dialog.dataset.searchState = query.value.length ? "query" : "idle";
    if (idle) idle.hidden = Boolean(query.value.length);
    if (empty && !query.value.length) empty.hidden = true;
  }

  function notifyQueryChange() {
    syncQueryState();
    // Material observes keyup/focus, not input. Also support paste, reset and IME.
    query.dispatchEvent(new KeyboardEvent("keyup", { bubbles: true, key: "Unidentified" }));
  }

  const resultObserver = new MutationObserver(() => {
    resultValue = query.value;
    window.clearTimeout(emptyTimer);
    if (empty) empty.hidden = true;
    // Wait for an actual engine update; an empty list alone can mean "loading".
    if (!empty || !query.value.length || !dialog.dataset.searchNoResults) return;
    emptyTimer = window.setTimeout(() => {
      empty.hidden = !(!titles && resultValue === query.value
        && query.value.length
        && meta?.textContent.trim() === dialog.dataset.searchNoResults.trim()
        && !list?.children.length);
    }, 150);
  });
  if (meta) resultObserver.observe(meta, { childList: true, characterData: true, subtree: true });
  const listObserver = new MutationObserver(decorateSearchResults);
  if (list) listObserver.observe(list, { childList: true, subtree: true });

  document.addEventListener("click", (event) => {
    const trigger = event.target instanceof Element
      ? event.target.closest("[data-open-site-search]") : null;
    if (!trigger) return;
    const source = trigger.dataset.searchQuerySource
      ? document.querySelector(trigger.dataset.searchQuerySource) : null;
    if (source) query.value = source.value || "";
    openSearch(event);
    selectScope("all");
    returnFocus = trigger;
    notifyQueryChange();
  }, events);

  button.addEventListener("click", openSearch, events);
  toggle.addEventListener("change", syncExpanded, events);
  const toggleObserver = new MutationObserver(syncExpanded);
  toggleObserver.observe(toggle, { attributes: true, attributeFilter: ["checked"] });

  dialog.querySelectorAll("[data-site-search-close]").forEach((close) => {
    close.addEventListener("click", () => setOpen(false), events);
  });
  dialog.querySelectorAll("[data-search-term]").forEach((term) => {
    term.addEventListener("click", () => {
      query.value = term.dataset.searchTerm || term.textContent.trim();
      notifyQueryChange();
      query.focus({ preventScroll: true });
    }, events);
  });
  // Material closes the toggle when a result or a recent article is selected.
  dialog.addEventListener("click", (event) => {
    if (event.target instanceof Element && event.target.closest("a[href]") &&
        !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey) {
      restoreFocus = false;
    }
  }, { ...events, capture: true });

  query.addEventListener("input", (event) => {
    syncQueryState();
    if (!composing && !event.isComposing) notifyQueryChange();
  }, events);
  query.addEventListener("keyup", syncQueryState, events);
  query.addEventListener("compositionstart", () => { composing = true; }, events);
  query.addEventListener("compositionend", () => {
    composing = false;
    notifyQueryChange();
  }, events);
  query.form?.addEventListener("reset", () => {
    // The browser applies the form reset after its reset event has completed.
    window.setTimeout(() => {
      if (!query.isConnected) return;
      notifyQueryChange();
      if (toggle.checked) query.focus({ preventScroll: true });
    }, 0);
  }, events);

  document.addEventListener("keydown", (event) => {
    if (event.isComposing || composing || event.keyCode === 229 || document.querySelector("dialog[open]")) return;

    if ((event.metaKey || event.ctrlKey) && !event.altKey && event.key.toLowerCase() === "k") {
      event.preventDefault();
      event.stopPropagation();
      openSearch();
      return;
    }
    if (!toggle.checked) return;
    if (query.value.trim() && (event.target === query || direct.contains(event.target))) {
      if (event.key === "Enter" && event.target === query) {
        const first = titles ? direct.querySelector("a") : list.querySelector(".md-search-result__link");
        if (first && (titles || searchRank(searchMetadata?.get(searchMetadataKey(first.href, location.href)), query.value) >= 400)) {
          event.preventDefault();
          event.stopPropagation();
          first.click();
          return;
        }
      }
      if (titles && ["ArrowUp", "ArrowDown", "Enter"].includes(event.key)) {
        event.preventDefault();
        event.stopPropagation();
        const links = [query, ...direct.querySelectorAll("a")];
        if (event.key === "Enter") {
          if (event.target !== query) event.target.click();
        } else {
          const delta = event.key === "ArrowDown" ? 1 : -1;
          links[(links.indexOf(event.target) + delta + links.length) % links.length].focus();
        }
        return;
      }
    }

    // Material's window keydown handler closes on Tab. Handle modal keys first,
    // while allowing its ArrowUp/ArrowDown and result Enter navigation through.
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      setOpen(false);
      return;
    }
    if (event.key === "Tab") {
      event.preventDefault();
      event.stopPropagation();
      const focusable = Array.from(dialog.querySelectorAll(
        "a[href], button, input, select, textarea, summary, [tabindex]",
      )).filter((element) => element.tabIndex >= 0
        && !element.disabled
        && !element.closest("[hidden], [inert]")
        && element.getClientRects().length
        && window.getComputedStyle(element).visibility !== "hidden");
      const index = focusable.indexOf(document.activeElement);
      const next = index < 0 ? (event.shiftKey ? focusable.length - 1 : 0)
        : (index + (event.shiftKey ? -1 : 1) + focusable.length) % focusable.length;
      (focusable[next] || query).focus({ preventScroll: true });
      return;
    }
    // Let keyboard activation reach the new buttons without Material moving
    // focus back into the query before a Space keyup can click the button.
    if ((event.key === " " || event.key === "Enter")
      && event.target instanceof Element && event.target.closest("button")) {
      event.stopPropagation();
    }
  }, { ...events, capture: true });

  disposeSiteSearch = () => {
    controller.abort();
    resultObserver.disconnect();
    listObserver.disconnect();
    toggleObserver.disconnect();
    window.clearTimeout(emptyTimer);
    unlockScroll();
    delete button.dataset.siteSearchBound;
  };

  button.dataset.siteSearchBound = "true";
  syncQueryState();
  syncExpanded();
}

// Material changes the URL before fetching the next page. The outgoing page's
// debounced scroll and heading tracking can then overwrite the new entry.
function trackInstantNavigation(view) {
  let currentPath = view.location.pathname;
  let pending;
  view.location$?.subscribe(({ pathname, hash }) => {
    pending = pathname === currentPath ? null : { pathname, hash, y: view.history.state?.y };
  });

  return () => {
    const target = pending;
    pending = null;
    const url = new URL(view.location.href);
    currentPath = url.pathname;
    if (target?.pathname !== currentPath) return;

    // Restore the fragment before the home and topic panels choose their tab.
    if (url.hash !== target.hash) {
      url.hash = target.hash;
      view.history.replaceState(view.history.state, "", url);
    }
    if (url.searchParams.get("resume") === "1") return;
    if (Number.isFinite(target.y) || !target.hash) {
      const top = target.y ?? 0;
      if (view.scrollY !== top) view.scrollTo({ top, left: 0, behavior: "instant" });
      return;
    }
    view.requestAnimationFrame(() => {
      if (view.location.pathname !== target.pathname || view.location.hash !== target.hash) return;
      let id = target.hash.slice(1);
      try { id = decodeURIComponent(id); } catch { /* Literal percent in the fragment. */ }
      const section = view.document.getElementById(id);
      if (section) section.scrollIntoView({ behavior: "instant" });
      else view.scrollTo({ top: 0, left: 0, behavior: "instant" });
    });
  };
}

if (typeof module !== "undefined" && module.exports) {
  module.exports = { searchMetadataKey, indexSearchMetadata, searchRank, searchRanker, trackInstantNavigation, dismissMobilePanels };
}

function updateSiteUi(root = document) {
  // Head icons also survive instant navigation; keep their source stable.
  root.querySelectorAll('link[rel~="icon"][href]').forEach((icon) => {
    if (icon.getAttribute("href") !== icon.href) icon.setAttribute("href", icon.href);
  });
  syncPageLayout(root);
  enhanceCodeBlocks(root);
  updatePostStats(root);
  updateReadingProgress(root);
  updateHeaderState(root);
  initializeSiteMenu(root);
  initializeSearchButton(root);
}

function bindSiteUi() {
  updateSiteUi();

  if (document.documentElement.dataset.siteUiBound === "true") {
    return;
  }

  document.documentElement.dataset.siteUiBound = "true";
  let scheduled = false;

  const scheduleUpdate = () => {
    if (scheduled) {
      return;
    }

    scheduled = true;
    window.requestAnimationFrame(() => {
      scheduled = false;
      updateReadingProgress();
      updateHeaderState();
    });
  };

  window.addEventListener("scroll", scheduleUpdate, { passive: true });
  window.addEventListener("resize", scheduleUpdate, { passive: true });
  window.matchMedia("(min-width: 64em)").addEventListener("change", (event) => {
    if (event.matches) dismissMobilePanels();
  });
}

if (typeof document !== "undefined") {
  bindSiteUi();

  if (typeof document$ !== "undefined" && typeof document$.subscribe === "function") {
    const restorePosition = trackInstantNavigation(window);
    document$.subscribe(() => {
      dismissMobilePanels();
      restorePosition();
      bindSiteUi();
      window.requestAnimationFrame(() => updateSiteUi());
    });
  }
}
