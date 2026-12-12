(() => {
  let engine;
  let previous;
  let stylesheet;
  let pending = Promise.resolve();

  function loadMath() {
    if (!engine) {
      window.MathJax = {
        startup: { typeset: false },
        tex: {
          inlineMath: [["\\(", "\\)"]],
          displayMath: [["\\[", "\\]"]],
          processEscapes: true,
          processEnvironments: true,
        },
        options: { ignoreHtmlClass: ".*", processHtmlClass: "arithmatex" },
      };
      engine = new Promise((resolve, reject) => {
        const script = document.createElement("script");
        script.src = "https://cdn.jsdelivr.net/npm/mathjax@3/es5/tex-mml-chtml.js";
        script.async = true;
        script.onload = () => resolve(window.MathJax.startup.promise);
        script.onerror = reject;
        // Material reconciles the entire head during instant navigation.
        document.body.append(script);
      }).catch(error => {
        engine = null; // A later article can retry a failed download.
        throw error;
      });
    }
    return engine;
  }

  async function typeset(content) {
    // The displayed content may have changed while the CDN was responding.
    if (content && !content.isConnected) return;
    window.MathJax?.typesetClear?.();
    const math = Array.from(content?.querySelectorAll(".arithmatex") || []);
    if (!math.length) return;
    const source = math.map(node => node.textContent);
    math.forEach(node => node.setAttribute("data-math-fallback", ""));
    try {
      await loadMath();
      if (!content.isConnected) return;
      if (stylesheet && !stylesheet.isConnected) document.head.append(stylesheet);
      await window.MathJax.typesetPromise([content]);
      stylesheet = document.getElementById("MJX-CHTML-styles") || stylesheet;
      math.forEach(node => node.removeAttribute("data-math-fallback"));
    } catch {
      // Even a partial rendering failure should leave the original TeX readable.
      math.forEach((node, index) => { node.textContent = source[index]; });
    }
  }

  function update() {
    const content = document.querySelector("[data-md-component='content']");
    if (content === previous) return;
    previous = content;
    // MathJax 3 needs sequential calls when readers move between pages quickly.
    pending = pending.then(() => typeset(content));
  }

  update();
  if (typeof document$ !== "undefined") document$.subscribe(update);
})();
