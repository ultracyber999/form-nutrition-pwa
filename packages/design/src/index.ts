export const tokens = {
  version: '2.0.0',
  themes: {
    dark: {
  bg: '#0E100D',
  surface: '#171A15',
  elevated: '#20251D',
  line: '#364031',
  fg: '#F5F7EF',
  muted: '#A7AF9D',
  accent: '#D4F652',
  onAccent: '#0E100D',
  protein: '#D4F652',
  carb: '#9BBDF8',
  fat: '#F2BC78',
  fiber: '#84CFC1',
  warning: '#F2BC78',
  danger: '#F4A8A2',
  focus: '#D4F652',
  surface2: '#1D221A',
  success: '#8DDC7A',
  info: '#9BBDF8'
},
    light: {
  bg: '#F0F1EA',
  surface: '#FFFFFF',
  elevated: '#E4E5DA',
  line: '#C3C7B6',
  fg: '#171A15',
  muted: '#566050',
  accent: '#365D18',
  onAccent: '#FFFFFF',
  protein: '#365D18',
  carb: '#285AA2',
  fat: '#895B13',
  fiber: '#176A62',
  warning: '#895B13',
  danger: '#A33838',
  focus: '#365D18',
  surface2: '#F6F6EE',
  success: '#2E6B35',
  info: '#285AA2'
}
  },
  spacing: [0, 4, 8, 12, 16, 20, 24, 32, 40, 48, 64],
  radii: { control: 14, card: 18, pill: 999 },
  breakpoints: { tablet: 768, desktop: 1200 },
  touchMin: 48,
  fontFamily: '-apple-system, BlinkMacSystemFont, system-ui, Arial, sans-serif',
  fontSizes: { caption: 12, small: 14, body: 16, heading: 20, title: 30, metric: 34 },
  motionMs: { fast: 120, normal: 200 },
  contentMax: 1180
} as const;

export type ThemeName = keyof typeof tokens.themes;
export type SemanticTheme = typeof tokens.themes.dark;
