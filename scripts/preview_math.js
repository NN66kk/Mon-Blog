// Private MkDocs snapshots can reuse the writing room's local KaTeX install.
// Load it on the first formula, keeping unsupported TeX readable as source.
(() => {
  let renderer;
  async function update() {
    const formulas = [...document.querySelectorAll('.arithmatex:not([data-preview-math])')];
    if (!formulas.length) return;
    for (const node of formulas) {
      node.setAttribute('data-preview-math', '');
      node.setAttribute('data-math-fallback', '');
    }
    if (!renderer) renderer = import('../assets/preview/katex/katex.mjs');
    let katex;
    try {
      katex = (await renderer).default;
    } catch {
      renderer = null;
      return;
    }
    for (const node of formulas) {
      if (!node.isConnected) continue;
      const source = node.textContent;
      const text = source.trim();
      const displayMode = text.startsWith('\\[') && text.endsWith('\\]');
      const inline = text.startsWith('\\(') && text.endsWith('\\)');
      try {
        katex.render(displayMode || inline ? text.slice(2, -2) : text, node, {
          displayMode: displayMode || node.tagName === 'DIV',
          throwOnError: true,
          trust: false,
        });
        node.removeAttribute('data-math-fallback');
      } catch {
        node.textContent = source;
      }
    }
  }

  void update();
  if (typeof document$ !== 'undefined') document$.subscribe(update);
})();
