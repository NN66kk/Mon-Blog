const ARCHIVE_COLLECTIONS = new Set(["A", "B", "C", "D"]);

function normalizeArchiveText(value) {
  const text = String(value || "");
  const normalized = typeof text.normalize === "function"
    ? text.normalize("NFKC")
    : text;

  return normalized
    .toLocaleLowerCase("zh-CN")
    .replace(/[\u200b\u200c\u200d]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

function getArchiveQueryTokens(query) {
  return normalizeArchiveText(query).split(" ").filter(Boolean);
}

function archiveTopics(raw) {
  try {
    const topics = typeof raw === "string" ? JSON.parse(raw) : raw;
    if (Array.isArray(topics)) {
      return topics.filter(topic => typeof topic === "string").map(normalizeArchiveText);
    }
  } catch { /* A malformed topic list must not disable search on other cards. */ }
  return [];
}

function archiveTextIncludes(text, token) {
  // Avoid matching AI in English words such as "plain" or "brains".
  return token === "ai" ? /(^|[^a-z])ai(?![a-z])/.test(text) : text.includes(token);
}

function archiveFilter(query, collection = "", topic = "") {
  const tokens = getArchiveQueryTokens(query);
  const subject = normalizeArchiveText(topic);
  const byCollection = ARCHIVE_COLLECTIONS.has(collection);
  return (entry) => {
    if (byCollection && entry.collection !== collection) return false;
    if (subject && !(entry.normalizedTopics || archiveTopics(entry.topics)).includes(subject)) return false;
    const text = entry.normalized ?? normalizeArchiveText(entry.searchText);
    return tokens.every((token) => archiveTextIncludes(text, token));
  };
}

function archiveEntryMatches(entry, query, collection, topic) {
  return archiveFilter(query, collection, topic)(entry);
}

function initializeArchiveFilter(root = document) {
  const archive = root.querySelector("[data-archive-root]");
  if (!archive || archive.dataset.archiveFilterBound) return;
  const get = (selector) => archive.querySelector(selector);
  const input = get("[data-archive-search]");
  const topic = get("[data-archive-topic]");
  const sort = get("[data-archive-sort]");
  const timeline = get("[data-archive-timeline]");
  const yearNav = get(".archive-years");
  const buttons = [...archive.querySelectorAll("button[data-archive-collection]")];
  const densityButtons = [...archive.querySelectorAll("[data-density]")];
  const entries = [...archive.querySelectorAll("[data-archive-card]")].map((card) => ({
    card,
    collection: card.dataset.archiveCollection,
    normalizedTopics: archiveTopics(card.dataset.topics),
    normalized: normalizeArchiveText(card.dataset.archiveSearch),
    published: card.dataset.published,
    updated: card.dataset.updated || card.dataset.published,
    revision: card.dataset.revision,
  }));
  if (!entries.length) return;
  const params = new URL(location.href).searchParams;
  const collection = params.get("collection");
  let chosen = ARCHIVE_COLLECTIONS.has(collection) ? collection : "";
  input.value = params.get("filter") || params.get("q") || "";
  sort.value = params.get("sort") === "updated" ? "updated" : "published";
  const requested = params.get("topic");
  if (requested) {
    const option = [...topic.options].find(o =>
      normalizeArchiveText(o.value) === normalizeArchiveText(requested));
    // An obsolete or unknown topic must not silently display the whole site.
    if (!option) topic.add(new Option(requested, requested));
    topic.value = option?.value || requested;
  }

  function syncUrl() {
    const url = new URL(location.href);
    url.searchParams.delete("q");
    for (const [key, value] of Object.entries({
      filter: input.value.trim(), collection: chosen, topic: topic.value,
      sort: sort.value === "updated" ? "updated" : "",
    })) {
      if (value) url.searchParams.set(key, value);
      else url.searchParams.delete(key);
    }
    if (url.hash.startsWith("#archive-year-")) url.hash = "";
    try { history.replaceState(history.state, "", url); } catch { /* optional */ }
  }

  const densityKey = "mon:archive-density:" + location.pathname;
  function setDensity(value) {
    archive.dataset.densityMode = value === "compact" ? value : "normal";
    densityButtons.forEach(btn => btn.setAttribute("aria-pressed",
      String(btn.dataset.density === archive.dataset.densityMode)));
  }
  let saved;
  try { saved = localStorage.getItem(densityKey); } catch { /* optional */ }
  setDensity(saved);
  densityButtons.forEach(btn => btn.addEventListener("click", () => {
    setDensity(btn.dataset.density);
    try { localStorage.setItem(densityKey, btn.dataset.density); } catch { /* optional */ }
  }));

  function makeNode(tag, className, text = "") {
    const node = document.createElement(tag);
    node.className = className;
    node.textContent = text;
    return node;
  }

  // Move the original links instead of duplicating the archive for each sort order.
  const groups = new Map();
  function groupCards() {
    groups.clear();
    const ordered = [...entries];
    if (sort.value === "updated") ordered.sort((a,b) => b.revision.localeCompare(a.revision));
    const sections = document.createDocumentFragment();
    yearNav.replaceChildren(makeNode("span", "", "按年翻阅"));
    for (const entry of ordered) {
      const date = entry[sort.value];
      const year = date.slice(0,4) || "未定";
      const month = date.slice(5,7);
      const time = entry.card.querySelector("time");
      time.firstElementChild.textContent = date.slice(5) || "—";
      time.removeAttribute("datetime");
      if (date) time.dateTime = date;
      time.title = date ? (sort.value === "updated" ? "更新于 " : "首发于 ") + date : "日期未记";
      if (!groups.has(year)) {
        const section = makeNode("section", "archive-year");
        const heading = makeNode("header", "archive-year__header");
        const h2 = makeNode("h2", "", year);
        h2.id = "archive-year-" + year;
        const toggle = makeNode("button", "archive-fold");
        toggle.type = "button";
        toggle.setAttribute("aria-expanded", "true");
        const posts = makeNode("div", "archive-year__posts");
        posts.id = "archive-posts-" + year;
        toggle.setAttribute("aria-controls", posts.id);
        const expand = (open) => {
          posts.hidden = !open;
          toggle.setAttribute("aria-expanded", String(open));
        };
        toggle.addEventListener("click", () => expand(posts.hidden));
        const link = makeNode("a", "", year);
        link.href = "#" + h2.id;
        link.dataset.archiveYearLink = year;
        link.addEventListener("click", () => expand(true));
        yearNav.append(link);
        section.dataset.archiveYear = year;
        section.setAttribute("aria-labelledby", h2.id);
        heading.append(h2, toggle);
        section.append(heading, posts);
        sections.append(section);
        groups.set(year, { section, posts, toggle, expand, link, months: new Map() });
      }
      const group = groups.get(year);
      if (!group.months.has(month)) {
        const box = makeNode("div", "archive-month");
        const contents = makeNode("div", "archive-month-entries");
        const fold = makeNode("button", "archive-fold");
        fold.type = "button";
        fold.setAttribute("aria-expanded", "true");
        contents.id = "archive-month-" + year + "-" + (month || "unknown");
        fold.setAttribute("aria-controls", contents.id);
        fold.addEventListener("click", () => {
          contents.hidden = !contents.hidden;
          fold.setAttribute("aria-expanded", String(!contents.hidden));
        });
        if (month) box.append(fold);
        box.append(contents);
        group.posts.append(box);
        group.months.set(month, { box, contents, fold, count: 0 });
      }
      entry.month = group.months.get(month);
      entry.month.contents.append(entry.card);
    }
    timeline.replaceChildren(sections);
  }

  let lastInput = input.value;
  function applyFilter(sync = true) {
    lastInput = input.value;
    const counts = { "": 0 };
    const matches = archiveFilter(input.value, "", topic.value);
    let visible = 0;
    for (const group of groups.values()) {
      for (const month of group.months.values()) month.count = 0;
    }
    for (const entry of entries) {
      const hit = matches(entry);
      if (hit) {
        counts[""]++;
        counts[entry.collection] = (counts[entry.collection] || 0) + 1;
      }
      const hidden = !hit || Boolean(chosen && entry.collection !== chosen);
      if (entry.card.hidden !== hidden) entry.card.hidden = hidden;
      if (!hidden) {
        visible++;
        entry.month.count++;
      }
    }
    for (const [year, group] of groups) {
      let count = 0;
      for (const [month, part] of group.months) {
        part.box.hidden = part.count === 0;
        part.contents.hidden = false;
        part.fold.setAttribute("aria-expanded", "true");
        part.fold.textContent = Number(month) + " 月 · " + part.count + " 篇";
        count += part.count;
      }
      group.section.hidden = group.link.hidden = !count;
      group.expand(true);
      group.toggle.textContent = count + " 篇";
      group.toggle.setAttribute("aria-label", year + "，" + count + " 篇");
    }
    buttons.forEach(button => {
      const key = button.dataset.archiveCollection;
      button.classList.toggle("is-active", key === chosen);
      button.setAttribute("aria-pressed", String(key === chosen));
      button.querySelector("small").textContent = counts[key] || 0;
    });
    const filtered = chosen || topic.value || input.value.trim();
    timeline.hidden = yearNav.hidden = !visible;
    get("[data-archive-empty]").hidden = Boolean(visible);
    get("[data-archive-clear]").hidden = !input.value;
    get("[data-archive-reset]").hidden = !filtered;
    get("[data-archive-results]").textContent = filtered
      ? "显示 " + visible + " / " + entries.length + " 篇" : "共 " + entries.length + " 篇";
    get(".archive-empty__fulltext").hidden = !input.value.trim();
    if (sync) syncUrl();
  }

  function reset() {
    chosen = input.value = topic.value = "";
    applyFilter();
    input.focus();
  }
  buttons.forEach(button => button.addEventListener("click", () => {
    chosen = button.dataset.archiveCollection;
    applyFilter();
  }));
  topic.addEventListener("change", () => applyFilter());
  sort.addEventListener("change", () => { groupCards(); applyFilter(); });
  // Keep both the list and the shareable URL steady while the IME is composing.
  function search(event) {
    if (event.isComposing || input.value === lastInput) return;
    applyFilter();
  }
  input.addEventListener("input", search);
  input.addEventListener("compositionend", search);
  input.addEventListener("keydown", e => {
    if (e.key === "Escape" && !e.isComposing && input.value) {
      e.preventDefault();
      input.value = "";
      applyFilter();
    }
  });
  get("[data-archive-clear]").addEventListener("click", () => {
    input.value = "";
    applyFilter();
    input.focus();
  });
  get("[data-archive-reset]").addEventListener("click", reset);
  get("[data-archive-empty-reset]").addEventListener("click", reset);
  archive.dataset.archiveFilterBound = "true";
  get("[data-archive-options]").hidden = false;
  groupCards();
  applyFilter(false);
}

if (typeof document !== "undefined") {
  initializeArchiveFilter();

  if (typeof document$ !== "undefined" && typeof document$.subscribe === "function") {
    document$.subscribe(() => {
      initializeArchiveFilter();
    });
  }
}

if (typeof module !== "undefined" && module.exports) {
  module.exports = {
    archiveEntryMatches,
    getArchiveQueryTokens,
    normalizeArchiveText,
  };
}
