// Normalize the two shell dark-mode signals for the canvas provider.
export function observeChartTheme(host: HTMLElement) {
  const html = host.ownerDocument.documentElement;
  const shell = host.closest('.sw-shell-root');
  function update() {
    const mode = shell?.getAttribute('data-theme') ??
      (html.classList.contains('dark') ? 'dark' : html.dataset.theme);
    if (mode) host.dataset.theme = mode;
    else host.removeAttribute('data-theme');
  }
  update();
  const observer = new MutationObserver(update);
  const options = { attributes: true, attributeFilter: ['class', 'data-theme', 'style'] };
  observer.observe(html, options);
  if (shell) observer.observe(shell, options);
  return () => observer.disconnect();
}
