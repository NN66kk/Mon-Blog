// Every panel is available without scripts. Use the fragment for shareable views.
(() => {
  function initialize() {
    const feed = document.querySelector(".home-reading");
    if (!feed) return;
    const tabs = [...feed.querySelectorAll("[data-home-tab]")];
    const panels = [...feed.querySelectorAll("[data-home-panel]")];
    function select(id) {
      if (!panels.some(panel => panel.id === id)) id = "recent";
      panels.forEach(panel => { panel.hidden = panel.id !== id; });
      tabs.forEach(tab => {
        if (tab.dataset.homeTab === id) tab.setAttribute("aria-current", "true");
        else tab.removeAttribute("aria-current");
      });
    }
    if (!feed.dataset.bound) {
      tabs.forEach(tab => tab.addEventListener("click", event => {
        if (event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return;
        event.preventDefault();
        event.stopPropagation();
        const url = new URL(location.href);
        url.hash = tab.dataset.homeTab === "recent" ? "" : tab.dataset.homeTab;
        history.replaceState(history.state, "", url);
        select(tab.dataset.homeTab);
      }));
      feed.dataset.bound = "true";
    }
    select(location.hash.slice(1));
  }
  initialize();
  window.addEventListener("hashchange", initialize);
  if (typeof document$ !== "undefined") document$.subscribe(initialize);
})();
