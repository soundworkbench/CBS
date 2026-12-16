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

async function probeStructuralSpacing(page) {
  return page.evaluate(() => {
    function isVisible(el) {
      if (!el || el.nodeType !== 1) return false;
      const st = getComputedStyle(el);
      if (st.display === 'none' || st.visibility === 'hidden' || parseFloat(st.opacity) === 0) return false;
      const r = el.getBoundingClientRect();
      return r.width > 0.5 && r.height > 0.5;
    }

    const main = document.querySelector('main.sw-content') || document.querySelector('.sw-inset-main');
    const topbar = document.querySelector('.sw-inset-header');
    const heading = main ? Array.from(main.querySelectorAll('h1')).find(isVisible) : null;

    const mainRect = main && isVisible(main) ? main.getBoundingClientRect() : null;
    const topbarRect = topbar && isVisible(topbar) ? topbar.getBoundingClientRect() : null;
    const headingRect = heading ? heading.getBoundingClientRect() : null;

    const headingLeftGap =
      mainRect && headingRect ? Number((headingRect.left - mainRect.left).toFixed(2)) : null;
    const headingTopGap =
      topbarRect && headingRect ? Number((headingRect.top - topbarRect.bottom).toFixed(2)) : null;

    const tablists = main
      ? Array.from(main.querySelectorAll('[role="tablist"]')).filter(isVisible)
      : [];
    const tabGaps = [];
    for (const tablist of tablists) {
      const tabRect = tablist.getBoundingClientRect();
      const below = Array.from(
        main.querySelectorAll(
          '[data-slot="data-card"], .sw-data-card, .sw-card, [role="tabpanel"], [data-slot="page-tabs-content"], .sw-data-table, section, table',
        ),
      )
        .filter((el) => {
          if (!isVisible(el) || el.contains(tablist) || tablist.contains(el)) return false;
          const r = el.getBoundingClientRect();
          return r.width >= 100 && r.height >= 20 && r.top >= tabRect.bottom - 2;
        })
        .sort((a, b) => a.getBoundingClientRect().top - b.getBoundingClientRect().top);
      if (below[0]) {
        const targetRect = below[0].getBoundingClientRect();
        tabGaps.push({
          gapPx: Number((targetRect.top - tabRect.bottom).toFixed(2)),
          target: below[0].tagName.toLowerCase(),
        });
      }
    }

    const dataCardToolbars = [];
    if (main) {
      const explicitToolbars = Array.from(
        main.querySelectorAll('[data-slot="data-card-toolbar"], .sw-data-card-toolbar'),
      ).filter(isVisible);
      for (const tb of explicitToolbars) {
        const st = getComputedStyle(tb);
        dataCardToolbars.push({
          kind: 'data-card-toolbar',
          paddingTop: Number((parseFloat(st.paddingTop) || 0).toFixed(2)),
          paddingLeft: Number((parseFloat(st.paddingLeft) || 0).toFixed(2)),
        });
      }
      const cards = Array.from(main.querySelectorAll('.sw-card, [data-slot="data-card"]')).filter(isVisible);
      for (const card of cards) {
        if (card.querySelector('[data-slot="data-card-toolbar"], .sw-data-card-toolbar')) continue;
        const tb = card.querySelector(
          ':scope > [data-slot="table-toolbar"], :scope > [data-slot="facet-filter-bar"], :scope > [role="toolbar"]',
        );
        if (!tb || !isVisible(tb)) continue;
        const cardSt = getComputedStyle(card);
        const tbSt = getComputedStyle(tb);
        const cardRect = card.getBoundingClientRect();
        const tbRect = tb.getBoundingClientRect();
        const effectiveTop = Math.max(
          parseFloat(tbSt.paddingTop) || 0,
          (parseFloat(cardSt.paddingTop) || 0) + (parseFloat(tbSt.paddingTop) || 0),
          tbRect.top - cardRect.top,
        );
        const effectiveLeft = Math.max(
          parseFloat(tbSt.paddingLeft) || 0,
          (parseFloat(cardSt.paddingLeft) || 0) + (parseFloat(tbSt.paddingLeft) || 0),
          tbRect.left - cardRect.left,
        );
        dataCardToolbars.push({
          kind: 'card-toolbar',
          paddingTop: Number(effectiveTop.toFixed(2)),
          paddingLeft: Number(effectiveLeft.toFixed(2)),
        });
      }
    }

    return {
      url: location.href,
      hasMain: Boolean(mainRect),
      hasTopbar: Boolean(topbarRect),
      hasHeading: Boolean(headingRect),
      headingLeftGap,
      headingTopGap,
      tabGaps,
      dataCardToolbars,
    };
  });
}

async function assertStructuralSpacing(page, expect, routeLabel, options = {}) {
  const {
    minHeadingLeft = 16,
    minHeadingTop = 12,
    minTabGap = 12,
    minToolbarPadTop = 12,
    minToolbarPadLeft = 12,
    requireTablist = false,
    requireDataCardToolbar = false,
  } = options;

  const spacing = await probeStructuralSpacing(page);
  expect(spacing.hasMain, `${routeLabel}: main container must be visible`).toBe(true);
  expect(spacing.hasTopbar, `${routeLabel}: topbar must be visible`).toBe(true);
  expect(spacing.hasHeading, `${routeLabel}: page heading <h1> must be visible`).toBe(true);
  expect(
    spacing.headingLeftGap,
    `${routeLabel}: heading.left - mainContainer.left (${spacing.headingLeftGap}px) must be >= ${minHeadingLeft}px`,
  ).toBeGreaterThanOrEqual(minHeadingLeft);
  expect(
    spacing.headingTopGap,
    `${routeLabel}: heading.top - topbar.bottom (${spacing.headingTopGap}px) must be >= ${minHeadingTop}px`,
  ).toBeGreaterThanOrEqual(minHeadingTop);

  if (requireTablist) {
    expect(spacing.tabGaps.length, `${routeLabel}: expected visible tablist with content below`).toBeGreaterThan(0);
  }
  for (const item of spacing.tabGaps) {
    expect(
      item.gapPx,
      `${routeLabel}: card/content.top - tablist.bottom (${item.gapPx}px) must be >= ${minTabGap}px`,
    ).toBeGreaterThanOrEqual(minTabGap);
  }

  if (requireDataCardToolbar) {
    expect(spacing.dataCardToolbars.length, `${routeLabel}: expected data card with top toolbar`).toBeGreaterThan(0);
  }
  for (const tb of spacing.dataCardToolbars) {
    expect(
      tb.paddingTop,
      `${routeLabel}: ${tb.kind} paddingTop (${tb.paddingTop}px) must be >= ${minToolbarPadTop}px`,
    ).toBeGreaterThanOrEqual(minToolbarPadTop);
    expect(
      tb.paddingLeft,
      `${routeLabel}: ${tb.kind} paddingLeft (${tb.paddingLeft}px) must be >= ${minToolbarPadLeft}px`,
    ).toBeGreaterThanOrEqual(minToolbarPadLeft);
  }

  return spacing;
}

module.exports = { probeWorkbenchLayout, probeStructuralSpacing, assertStructuralSpacing };
