// Keep grid styles and filter popups in the same shadow root as the shared grid.
export function gridOptions(container: HTMLElement, noRowsToShow: string) {
  return {
    height: 470,
    themeStyleContainer: container,
    popupParent: container,
    localeText: { noRowsToShow, blankValue: '空白' },
  };
}
