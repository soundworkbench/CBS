/**
 * Shared DOM geometry, sidebar slot, list bullet, overflow, and theme probes
 * for Playwright E2E assertions across all four business workbenches.
 */

async function probeWorkbenchLayout(page, minWidthRatio = 0.8) {
  return page.evaluate((minRatioThreshold) => {
    function describeEl(el) {
      if (!el) return null;
      const tag = el.tagName ? el.tagName.toLowerCase() : 'node';
      const id = el.id ? '#' + el.id : '';
      const cls =
        typeof el.className === 'string' && el.className.trim()
          ? '.' + el.className.trim().split(/\s+/).slice(0, 4).join('.')
          : '';
      return tag + id + cls;
    }

    function isVisible(el) {
      if (!el || el.nodeType !== 1) return false;
      const st = getComputedStyle(el);
      if (st.display === 'none' || st.visibility === 'hidden' || parseFloat(st.opacity) === 0) return false;
      const r = el.getBoundingClientRect();
      return r.width > 0.5 && r.height > 0.5;
    }

    function isInFlow(el) {
      const st = getComputedStyle(el);
      return st.position !== 'fixed' && st.position !== 'absolute';
    }

    const slotNodes = Array.from(document.querySelectorAll('#sw-inset-sidebar-slot, .sw-inset-sidebar-slot'));
    const nonEmptySlots = slotNodes
      .filter((slot) => slot.children.length > 0)
      .map((slot) => ({
        selector: describeEl(slot),
        childrenLength: slot.children.length,
        childTags: Array.from(slot.children).map((c) => describeEl(c)),
      }));

    const rdNavCount = document.querySelectorAll('.rd-nav-list').length;

    const bulletViolations = [];
    const sidebars = Array.from(document.querySelectorAll('.sw-inset-sidebar'));
    for (const sb of sidebars) {
      if (!isVisible(sb)) continue;
      for (const el of sb.querySelectorAll('ul, ol, li, menu, *')) {
        if (!isVisible(el)) continue;
        const st = getComputedStyle(el);
        const tag = el.tagName.toUpperCase();
        const isList = tag === 'UL' || tag === 'OL' || tag === 'LI' || tag === 'MENU' || st.display === 'list-item';
        if (!isList) continue;
        if (st.listStyleType !== 'none' || (st.listStyleImage && st.listStyleImage !== 'none')) {
          bulletViolations.push({
            selector: describeEl(el),
            listStyleType: st.listStyleType,
            listStyleImage: st.listStyleImage,
          });
        }
      }
    }

    const insetMain = document.querySelector('.sw-inset-main');
    const widthCheck = {
      hasInsetMain: false,
      availWidth: 0,
      effectiveWidth: 0,
      effectiveRatio: 0,
      passed: false,
      narrowest: null,
    };

    if (insetMain && isVisible(insetMain)) {
      const mainRect = insetMain.getBoundingClientRect();
      const mainStyle = getComputedStyle(insetMain);
      const availWidth = Math.max(
        0,
        mainRect.width - (parseFloat(mainStyle.paddingLeft) || 0) - (parseFloat(mainStyle.paddingRight) || 0),
      );
      const contentBox = insetMain.querySelector(':scope > .sw-content');
      if (availWidth > 0 && contentBox && isVisible(contentBox)) {
        const cbRect = contentBox.getBoundingClientRect();
        let minRatio = cbRect.width / availWidth;
        let minWidth = cbRect.width;
        let narrowest = describeEl(contentBox);

        let cur = contentBox;
        for (let depth = 1; depth <= 6; depth++) {
          const children = Array.from(cur.children).filter(
            (c) =>
              isVisible(c) &&
              isInFlow(c) &&
              c.getAttribute('aria-hidden') !== 'true' &&
              c.tagName !== 'SCRIPT' &&
              c.tagName !== 'STYLE',
          );
          const substantial = children.filter((c) => {
            const r = c.getBoundingClientRect();
            return r.height >= 24 && r.width >= 24;
          });
          if (substantial.length === 0) break;
          if (substantial.length === 1) {
            const only = substantial[0];
            const r = only.getBoundingClientRect();
            if (r.height < 80 && depth > 1) break;
            const ratio = r.width / availWidth;
            if (ratio < minRatio) {
              minRatio = ratio;
              minWidth = r.width;
              narrowest = describeEl(only);
            }
            cur = only;
          } else {
            let minL = Infinity;
            let maxR = -Infinity;
            for (const c of substantial) {
              const r = c.getBoundingClientRect();
              if (r.left < minL) minL = r.left;
              if (r.right > maxR) maxR = r.right;
            }
            const unionW = Math.max(0, maxR - minL);
            const ratio = unionW / availWidth;
            if (ratio < minRatio) {
              minRatio = ratio;
              minWidth = unionW;
              narrowest = describeEl(cur) + '>[union]';
            }
            break;
          }
        }

        widthCheck.hasInsetMain = true;
        widthCheck.availWidth = Math.round(availWidth);
        widthCheck.effectiveWidth = Math.round(minWidth);
        widthCheck.effectiveRatio = Number(minRatio.toFixed(4));
        widthCheck.narrowest = narrowest;
        widthCheck.passed = minRatio >= minRatioThreshold;
      }
    }

    const shellRoot = document.querySelector('.sw-shell-root');
    const shellStyle = shellRoot ? getComputedStyle(shellRoot) : null;
    const teamMark = document.querySelector('.sw-team-mark');
    const teamMarkColor = teamMark ? getComputedStyle(teamMark).color : '';

    const maxScrollWidth = Math.max(
      document.documentElement.scrollWidth,
      document.body?.scrollWidth || 0,
      document.getElementById('root')?.scrollWidth || 0,
    );

    return {
      url: location.href,
      textLen: (document.body?.innerText || '').trim().length,
      horizontalOverflowPx: Math.max(0, Math.round(maxScrollWidth - window.innerWidth)),
      slotCount: slotNodes.length,
      nonEmptySlots,
      rdNavCount,
      bulletViolations,
      widthCheck,
      theme: {
        htmlDataTheme: document.documentElement.getAttribute('data-theme'),
        htmlHasDarkClass: document.documentElement.classList.contains('dark'),
        shellDataTheme: shellRoot?.getAttribute('data-theme') ?? null,
        swAccent: shellStyle?.getPropertyValue('--sw-accent').trim() ?? '',
        primaryToken: shellStyle?.getPropertyValue('--primary').trim() ?? '',
        shellBackground: shellStyle?.backgroundColor ?? '',
        shellColor: shellStyle?.color ?? '',
        teamMarkColor,
      },
    };
  }, minWidthRatio);
}

module.exports = { probeWorkbenchLayout };
