// jsdom lacks the media and size observers used by Sonner and Radix.
if (typeof window !== 'undefined') {
  HTMLElement.prototype.scrollIntoView ??= () => {};
  HTMLElement.prototype.hasPointerCapture ??= () => false;
  window.matchMedia ??= media => Object.assign(new EventTarget(), {
    media, matches: false, onchange: null, addListener() {}, removeListener() {},
  });
  window.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
}
