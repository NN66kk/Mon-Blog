const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");

function run(script, context) {
  vm.runInNewContext(fs.readFileSync(require.resolve("../docs/javascripts/" + script), "utf8"),
    { URL, AbortController, clearTimeout, setTimeout, ...context });
}

test("home supports shareable views and keeps the accessible selection in sync", () => {
  const location = new URL("https://example.test/blog/#start");
  const panels = ["recent", "start", "revised"].map(id => ({id}));
  const tabs = panels.map(({id}) => Object.assign(new EventTarget(), {
    dataset: {homeTab: id},
    setAttribute(key, value) { this[key] = value; },
    removeAttribute(key) { delete this[key]; },
  }));
  const feed = { dataset: {}, querySelectorAll: s => s === "[data-home-tab]" ? tabs : panels };
  const window = new EventTarget();
  run("garden.js", { window, document: {querySelector: () => feed}, location,
    history: { replaceState: (_, __, url) => { location.href = url.href; } } });
  const selected = () => panels.filter(panel => !panel.hidden).map(panel => panel.id);
  assert.deepEqual(selected(), ["start"]);
  tabs[2].dispatchEvent(new Event("click"));
  assert.equal(location.hash, "#revised");
  assert.equal(tabs[2]["aria-current"], "true");
  assert.equal(tabs[1]["aria-current"], undefined);
  assert.deepEqual(selected(), ["revised"]);
  location.hash = "unknown";
  window.dispatchEvent(new Event("hashchange"));
  assert.deepEqual(selected(), ["recent"]);
});

test("guide deep links open one panel and retain native modified clicks", () => {
  const location = new URL("https://example.test/blog/topics/#guide-trails");
  const panels = ["guide-tools", "guide-trails"].map(id => ({id}));
  const tabs = panels.map(({id}) => Object.assign(new EventTarget(), {
    dataset: {guideTab: id},
    setAttribute(key, value) { this[key] = value; },
    removeAttribute(key) { delete this[key]; },
  }));
  const browser = { dataset: {}, querySelectorAll: s => s === "[data-guide-tab]" ? tabs : panels };
  const window = new EventTarget();
  const document = {querySelector: s => s === "[data-guide-browser]" ? browser : null};
  run("garden.js", {window, document, location,
    history: {replaceState: (_, __, url) => {location.href = url.href;}}});
  assert.equal(tabs[1]["aria-current"], "true");
  assert.equal(panels[0].hidden, true);
  assert.equal(panels[1].hidden, false);
  tabs[0].dispatchEvent(Object.assign(new Event("click"), {metaKey: true}));
  assert.equal(location.hash, "#guide-trails");
  tabs[0].dispatchEvent(new Event("click"));
  assert.equal(location.hash, "#guide-tools");
  assert.equal(panels[0].hidden, false);
  assert.equal(panels[1].hidden, true);
  location.hash = "#guide-trails";
  window.dispatchEvent(new Event("hashchange"));
  assert.equal(panels[1].hidden, false);
});

function openArticle({memory = true, tracked = true, fragment = "", initialY = 0, font,
  height = 2000, previous, blocked = false} = {}) {
  const location = new URL("https://example.test/blog/note/" + fragment);
  const saved = new Map([["mon:/blog/settings", JSON.stringify({memory, font})]]);
  if (previous) saved.set("mon:/blog/reading", JSON.stringify([{path: location.pathname, title: "测试文章", ...previous}]));
  const window = new EventTarget();
  const document = new EventTarget();
  const nodes = new Map();
  const node = selector => {
    if (!nodes.has(selector)) nodes.set(selector, Object.assign(new EventTarget(), {
      dataset: {}, hidden: true, isConnected: true,
      querySelector: node, querySelectorAll: () => [], closest: node,
      hasAttribute: key => tracked && key === "data-reading-article",
    }));
    return nodes.get(selector);
  };
  document.querySelector = node;
  node(".site-brand").href = "https://example.test/blog/";
  node(".site-header").offsetHeight = 64;
  node(".post-header-title").textContent = "测试文章";
  const fontGroup = node("[data-option=font]");
  fontGroup.dataset.option = "font";
  node("#reader-options").querySelectorAll = selector => selector === "[data-option]" ? [fontGroup] : [];
  const body = node("[data-post-body]");
  let y = initialY;
  body.getBoundingClientRect = () => ({top: 180 - y, bottom: 180 + height - y, height});
  body.children = [0,1,2,3].map(i => ({
    getBoundingClientRect: () => ({top: 180 + i * 500 - y, height: 500}),
  }));
  window.scrollBy = ({top}) => { y += top; };
  run("reading.js", {window, document, location, innerHeight: 640,
    requestAnimationFrame: fn => fn(),
    localStorage: { getItem: key => saved.get(key) ?? null, setItem: (k,v) => {
      if (blocked) throw new Error("unavailable");
      saved.set(k,v);
    } }});
  return {
    read: () => JSON.parse(saved.get("mon:/blog/reading") || "[]"),
    font: () => node(".md-content__inner").dataset.font,
    reset: () => node("[data-reader-reset]").dispatchEvent(new Event("click")),
    scroll(value) { y = value; window.dispatchEvent(new Event("scroll")); },
    flush: () => window.dispatchEvent(new Event("pagehide")),
    clear: () => node("[data-clear-history]").dispatchEvent(new Event("click")),
    resume() { node("[data-resume]").dispatchEvent(new Event("click")); return y; },
    toggle(checked) {
      node("[data-memory]").checked = checked;
      node("[data-memory]").dispatchEvent(new Event("change"));
      return node("[data-reader-status]").textContent;
    },
    external(key, value) {
      if (!key) saved.clear();
      else saved.set("mon:/blog/" + key, JSON.stringify(value));
      window.dispatchEvent(Object.assign(new Event("storage"), {key: key && "mon:/blog/" + key}));
    },
    location,
  };
}

test("default and reset select WenKai while saved fonts survive page load", () => {
  assert.equal(openArticle().font(), "wenkai");
  assert.equal(openArticle({font: "obsolete"}).font(), "wenkai");
  for (const font of ["song", "sans"]) {
    const page = openArticle({font});
    assert.equal(page.font(), font);
    page.reset();
    assert.equal(page.font(), "wenkai");
  }
});

test("short articles can finish on scroll and corrupt paragraph locations fall back to progress", () => {
  const short = openArticle({height: 550});
  short.scroll(115);
  short.flush();
  assert.equal(short.read()[0].progress, 1);
  for (const index of ["length", "constructor", -1, 27]) {
    const page = openArticle({previous: {progress: .4, index, count: 4, fraction: .8}});
    assert.equal(page.resume(), 900);
  }
  assert.equal(openArticle({previous: {progress: .4, index: 1, count: 4, fraction: .8}}).resume(), 1000);
});

test("storage failures stay visible and other tabs cannot resurrect cleared reading records", () => {
  assert.match(openArticle({blocked: true}).toggle(false), /只在本页生效/);
  const page = openArticle();
  page.scroll(900);
  page.external("settings", {memory: false});
  page.external("settings", {memory: true});
  page.flush();
  assert.equal(page.read()[0].progress, 0);
  page.scroll(800);
  page.external(null);
  page.scroll(1200);
  page.flush();
  assert.deepEqual(page.read(), []);
});

test("record an initial TOC jump even when it precedes the first scroll event", () => {
  const page = openArticle({fragment: "#chapter", initialY: 950});
  page.flush();
  assert.equal(page.read()[0].index, 1);
  assert.equal(page.read()[0].fraction, .7);
});

test("instant navigation cannot overwrite the saved paragraph with the outgoing scroll reset", () => {
  const page = openArticle();
  page.scroll(950);
  page.location.pathname = "/blog/";
  page.scroll(500);
  page.flush();
  const [last] = page.read();
  assert.equal(last.path, "/blog/note/");
  assert.equal(last.index, 1);
  assert.equal(last.fraction, .7);
  assert.equal(last.count, 4);
});

test("reading records respect opt-out, unlisted pages, completion and explicit clearing", () => {
  for (const option of [{memory:false}, {tracked:false}]) {
    const page = openArticle(option);
    page.scroll(750);
    page.flush();
    assert.deepEqual(page.read(), []);
  }
  const page = openArticle();
  page.scroll(1550);
  page.flush();
  assert.equal(page.read()[0].progress, 1);
  page.scroll(550);
  page.clear();
  page.scroll(950);
  page.flush();
  assert.deepEqual(page.read(), []);
});
