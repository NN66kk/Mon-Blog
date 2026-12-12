function searchOnIntent(index) {
  // Included by page_assets.py at the shared index creation point. Keep
  // Material's own request, tokenization, highlight and worker implementation.
  const selector = "[data-site-search-button], [data-open-site-search], [data-md-component='search-query']";
  return new Promise((resolve, reject) => {
    const listeners = new AbortController();
    const options = { capture: true, signal: listeners.signal };
    let navigation;

    function load() {
      // Keep both subscribers alive if a speculative request fails offline.
      index.subscribe({
        next: resolve,
        error(error) {
          const status = document.querySelector(".md-search-result__meta");
          if (!status) return reject(error);
          const retry = document.createElement("button");
          retry.type = "button";
          retry.textContent = "全文索引加载失败，点击重试";
          retry.addEventListener("click", () => {
            status.textContent = "正在重新加载全文索引…";
            document.querySelector("[data-md-component='search-query']")?.focus();
            load();
          }, { once: true });
          status.replaceChildren(retry);
        },
      });
    }

    function start() {
      if (listeners.signal.aborted) return;
      listeners.abort();
      navigation?.unsubscribe();
      load();
    }

    function checkLocation() {
      if (new URL(location.href).searchParams.get("h") ||
          document.querySelector("#__search:checked")) start();
    }

    function warm(event) {
      if (event.target.closest?.(selector)) start();
    }

    for (const type of ["pointerover", "pointerdown", "focusin", "click"]) {
      document.addEventListener(type, warm, options);
    }
    document.addEventListener("change", event => {
      if (event.target.id === "__search" && event.target.checked) start();
    }, options);

    checkLocation();
    // Material publishes document$ at the end of the current script. Detect
    // highlighted links reached through instant navigation, too.
    queueMicrotask(() => {
      if (listeners.signal.aborted) return;
      navigation = window.document$?.subscribe(checkLocation);
      if (listeners.signal.aborted) navigation?.unsubscribe();
    });
  });
}
