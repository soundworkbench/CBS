// The chart provider observes ancestors inside the shadow root. Mirror changes
// from the host boundary without replacing the chart or copying its palette.
export function observeChartTheme(host: HTMLElement, target: HTMLElement) {
  const html = host.ownerDocument.documentElement;
  const shell = host.closest('.sw-shell-root');
  function update() {
    const mode = shell?.getAttribute('data-theme') ??
      (html.classList.contains('dark') ? 'dark' : html.dataset.theme);
    if (mode) target.dataset.theme = mode;
    else target.removeAttribute('data-theme');
  }
  update();
  const observer = new MutationObserver(update);
  const options = { attributes: true, attributeFilter: ['class', 'data-theme', 'style'] };
  observer.observe(html, options);
  if (shell) observer.observe(shell, options);
  return () => observer.disconnect();
}
