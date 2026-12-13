import { themeQuartz } from 'ag-grid-community';

export const gridTheme = themeQuartz.withParams({
  browserColorScheme: 'inherit',
  backgroundColor: 'var(--cry-ins-panel)',
  foregroundColor: 'var(--cry-ins-text)',
  headerBackgroundColor: 'var(--cry-ins-subtle)',
  headerTextColor: 'var(--cry-ins-muted)',
  borderColor: 'var(--cry-ins-border)',
  rowHoverColor: 'var(--cry-ins-subtle)',
  accentColor: 'var(--cry-ins-accent)',
  fontFamily: 'inherit',
  fontSize: 13,
  spacing: 6,
});
