const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

const read = name => fs.readFileSync(path.resolve(__dirname, "..", name), "utf8");
const tick = () => new Promise(resolve => setImmediate(resolve));

function setupSearch(url = "https://example.test/Mon-Blog/", failOnce = false) {
  const document = new EventTarget();
  const status = { replaceChildren(item) { this.retry = item; } };
  document.querySelector = selector => selector === ".md-search-result__meta" ? status : null;
  document.createElement = () => new EventTarget();
  const location = { href: url };
  let requests = 0;
  const gate = vm.runInNewContext("(" + read("hooks/search-intent.js") + ")", {
    AbortController, document, location, queueMicrotask, URL, window: {},
  });
  const index = gate({
    subscribe({ next, error }) {
      requests++;
      if (failOnce && requests === 1) error(new Error("offline"));
      else next("中文索引");
    },
  });
  return { document, status, index, requests: () => requests };
}

test("idle pages never fetch the search index, one search intent serves both consumers", async () => {
  for (const type of ["pointerover", "pointerdown", "focusin", "click"]) {
    const env = setupSearch();
    env.document.closest = () => null;
    env.document.dispatchEvent(new Event(type));
    await tick();
    assert.equal(env.requests(), 0);
    env.document.closest = () => true;
    env.document.dispatchEvent(new Event(type));
    env.document.dispatchEvent(new Event("focusin"));
    assert.equal(env.requests(), 1);
    assert.deepEqual(await Promise.all([env.index, env.index]), ["中文索引", "中文索引"]);
  }
});

test("search highlight deep links load immediately, archive filtering stays local", async () => {
  const archive = setupSearch("https://example.test/Mon-Blog/archive/?filter=徒步");
  await tick();
  assert.equal(archive.requests(), 0);
  const highlight = setupSearch("https://example.test/Mon-Blog/notes/?h=数学");
  assert.equal(await highlight.index, "中文索引");
  assert.equal(highlight.requests(), 1);
});

test("retrying the failed index resolves the original subscribers", async () => {
  const env = setupSearch("https://example.test/Mon-Blog/?h=数学", true);
  assert.equal(env.requests(), 1);
  env.status.retry.dispatchEvent(new Event("click"));
  assert.equal(await env.index, "中文索引");
  assert.equal(env.requests(), 2);
});

function setupMath() {
  const scripts = [];
  const window = {};
  let content;
  let update;
  const document = {
    querySelector: () => content,
    createElement: () => ({}),
    body: { append(script) { scripts.push(script); } },
    getElementById: () => null,
  };
  vm.runInNewContext(read("docs/javascripts/mathjax.js"), {
    document, document$: { subscribe(callback) { update = callback; } }, window,
  });
  function visit(tex) {
    if (content) content.isConnected = false;
    const formula = {
      textContent: tex,
      setAttribute(name) { this[name] = true; },
      removeAttribute(name) { delete this[name]; },
    };
    content = { isConnected: true, querySelectorAll: () => tex ? [formula] : [] };
    update();
    return formula;
  }
  return { visit, scripts, window };
}

test("MathJax loads only for formulas and skips navigation that finishes before startup", async () => {
  const { visit, scripts, window } = setupMath();
  visit();
  await tick();
  assert.equal(scripts.length, 0);
  visit("x");
  await tick();
  const current = visit("y");
  let calls = 0;
  window.MathJax.typesetPromise = async ([node]) => {
    assert.equal(node.isConnected, true);
    calls++;
  };
  scripts[0].onload();
  await tick();
  assert.equal(current["data-math-fallback"], undefined);
  visit("z");
  await tick();
  assert.equal(calls, 2);
  assert.equal(scripts.length, 1);
});

test("download and rendering errors preserve TeX, a later page can retry", async () => {
  const { visit, scripts, window } = setupMath();
  const first = visit("x + 1");
  await tick();
  scripts[0].onerror(new Error("network"));
  await tick();
  assert.equal(first.textContent, "x + 1");
  assert.ok(first["data-math-fallback"]);
  const second = visit("x + 2");
  await tick();
  assert.equal(scripts.length, 2);
  window.MathJax.typesetPromise = async () => {
    second.textContent = "incomplete";
    throw new Error("rendering");
  };
  scripts[1].onload();
  await tick();
  assert.equal(second.textContent, "x + 2");
  assert.ok(second["data-math-fallback"]);
});
