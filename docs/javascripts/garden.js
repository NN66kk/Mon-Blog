// Render every panel in the HTML, then enhance each view with a shareable fragment.
(() => {
  function initialize() {
    const home = document.querySelector(".home-reading");
    const group = home || document.querySelector("[data-guide-browser]");
    if (!group) return;
    const tabs = [...group.querySelectorAll(home ? "[data-home-tab]" : "[data-guide-tab]")];
    const panels = [...group.querySelectorAll(home ? "[data-home-panel]" : "[data-guide-panel]")];
    if (!panels.length) return;
    const key = home ? "homeTab" : "guideTab";

    function select(id) {
      if (!panels.some(panel => panel.id === id)) id = panels[0].id;
      panels.forEach(panel => { panel.hidden = panel.id !== id; });
      tabs.forEach(tab => {
        if (tab.dataset[key] === id) tab.setAttribute("aria-current", "true");
        else tab.removeAttribute("aria-current");
      });
    }
    if (!group.dataset.bound) {
      tabs.forEach(tab => tab.addEventListener("click", event => {
        if (event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return;
        event.preventDefault();
        event.stopPropagation();
        const id = tab.dataset[key];
        const url = new URL(location.href);
        url.hash = home && id === "recent" ? "" : id;
        history.replaceState(history.state, "", url);
        select(id);
      }));
      group.dataset.bound = "true";
    }
    select(location.hash.slice(1));
  }
  initialize();
  window.addEventListener("hashchange", initialize);
  if (typeof document$ !== "undefined") document$.subscribe(initialize);
})();
