const test = require("node:test");
const assert = require("node:assert/strict");
const { trackInstantNavigation, dismissMobilePanels } = require("../docs/javascripts/site-ui.js");

test("desktop layout, search and navigation release both mobile scroll locks, even after detachment", () => {
  const classes = new Set(["site-menu-open", "article-toc-open", "layout-article"]);
  const menu = new EventTarget();
  let closed = 0;
  menu.addEventListener("garden-dismiss", () => closed++);
  dismissMobilePanels({
    querySelector: selector => selector.includes("menu-panel") ? menu : null,
    body: { classList: { remove: (...names) => names.forEach(name => classes.delete(name)) } },
  });
  assert.deepEqual([...classes], ["layout-article"]);
  assert.equal(closed, 1);
});

function browser() {
  const location = new URL("https://example.test/blog/");
  const frames = [];
  let navigate;
  const view = {
    location,
    location$: { subscribe(callback) { navigate = callback; } },
    history: {
      state: null,
      replaceState(state, _, url) { this.state = state; location.href = url; },
    },
    scrollY: 2048,
    scrollTo({ top }) { this.scrollY = top; },
    requestAnimationFrame(callback) { frames.push(callback); },
    document: {
      getElementById(id) {
        return { scrollIntoView() { view.section = id; } };
      },
    },
    start(href, state = null) {
      location.href = new URL(href, location);
      this.history.state = state;
      navigate(location);
    },
    render() { frames.splice(0).forEach(callback => callback()); },
  };
  view.arrive = trackInstantNavigation(view);
  return view;
}

test("a late scroll from the old page cannot move a new article away from its title", () => {
  const view = browser();
  view.start("article/");
  view.history.state = { y: 2048 };
  view.arrive();
  assert.equal(view.scrollY, 0);
  view.start("/blog/", { y: 2048 });
  view.history.state = { y: 0 };
  view.arrive();
  assert.equal(view.scrollY, 2048);
});

test("restore the requested fragment before rendering panels and scroll after selection", () => {
  const view = browser();
  view.start("topics/?topic=walk#山路");
  view.location.hash = "#old-heading";
  view.arrive();
  assert.equal(decodeURIComponent(view.location.hash), "#山路");
  assert.equal(view.location.search, "?topic=walk");
  assert.equal(view.section, undefined);
  view.render();
  assert.equal(view.section, "山路");
});

test("leave direct loads, same-page headings and explicit reading resumption alone", () => {
  const view = browser();
  view.arrive();
  view.start("#start");
  view.arrive();
  view.start("article/?resume=1");
  view.location.hash = "#previous-heading";
  view.arrive();
  view.render();
  assert.equal(view.location.hash, "");
  assert.equal(view.section, undefined);
  assert.equal(view.scrollY, 2048);
});

test("a newer destination cancels a queued anchor scroll", () => {
  const view = browser();
  view.start("topics/#guide-trails");
  view.arrive();
  view.start("/blog/archive/");
  view.render();
  assert.equal(view.section, undefined);
});
