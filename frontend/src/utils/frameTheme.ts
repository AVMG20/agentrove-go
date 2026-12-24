// Hex values mirror styles/globals/_colors.scss — kept in sync manually because
// sandboxed frames are separate documents without the app's CSS.
// Names follow the MCP Apps standard host style variables.
const SHARED_VARS: Record<string, string> = {
  '--font-sans': 'system-ui, -apple-system, sans-serif',
  '--font-serif': "Georgia, 'Times New Roman', serif",
  '--font-mono': "'SF Mono', Menlo, Consolas, monospace",
  '--border-radius-md': '6px',
  '--border-radius-lg': '8px',
  '--border-radius-xl': '12px',
};

const DARK_VARS: Record<string, string> = {
  '--color-text-primary': '#eeeff2',
  '--color-text-secondary': '#c9ccd3',
  '--color-text-tertiary': '#a0a4af',
  '--color-text-info': '#71aeff',
  '--color-text-success': '#57ca83',
  '--color-text-warning': '#f5b942',
  '--color-text-danger': '#f77676',
  '--color-background-primary': '#1b1c20',
  '--color-background-secondary': '#24262b',
  '--color-background-tertiary': '#2c2e34',
  '--color-background-info': '#1e3a8a',
  '--color-background-success': '#14532d',
  '--color-background-warning': '#78350f',
  '--color-background-danger': '#7f1d1d',
  '--color-border-primary': 'rgba(255,255,255,0.4)',
  '--color-border-secondary': 'rgba(255,255,255,0.3)',
  '--color-border-tertiary': 'rgba(255,255,255,0.15)',
  '--color-border-info': '#71aeff',
  ...SHARED_VARS,
};

const LIGHT_VARS: Record<string, string> = {
  '--color-text-primary': '#181a1f',
  '--color-text-secondary': '#3e424c',
  '--color-text-tertiary': '#5c616d',
  '--color-text-info': '#1b65c9',
  '--color-text-success': '#1a9148',
  '--color-text-warning': '#be7008',
  '--color-text-danger': '#cf2b2b',
  '--color-background-primary': '#ffffff',
  '--color-background-secondary': '#f6f7f9',
  '--color-background-tertiary': '#eef0f3',
  '--color-background-info': '#eff6ff',
  '--color-background-success': '#f0fdf4',
  '--color-background-warning': '#fffbeb',
  '--color-background-danger': '#fef2f2',
  '--color-border-primary': 'rgba(0,0,0,0.4)',
  '--color-border-secondary': 'rgba(0,0,0,0.3)',
  '--color-border-tertiary': 'rgba(0,0,0,0.15)',
  '--color-border-info': '#1b65c9',
  ...SHARED_VARS,
};

export const getFrameThemeVariables = (isDark: boolean): Record<string, string> =>
  isDark ? DARK_VARS : LIGHT_VARS;

export const FRAME_BASE_CSS = `
  button { background: transparent; border: 0.5px solid var(--color-border-secondary); border-radius: var(--border-radius-md); padding: 6px 14px; font-size: 13px; color: var(--color-text-primary); cursor: pointer; font-family: var(--font-sans); }
  button:hover { background: var(--color-background-secondary); }
  input[type="range"] { -webkit-appearance: none; height: 4px; background: var(--color-border-tertiary); border-radius: 2px; }
  input[type="range"]::-webkit-slider-thumb { -webkit-appearance: none; width: 18px; height: 18px; border-radius: 50%; background: var(--color-background-primary); border: 0.5px solid var(--color-border-secondary); cursor: pointer; }
  select { background: var(--color-background-primary); border: 0.5px solid var(--color-border-tertiary); border-radius: var(--border-radius-md); padding: 6px 10px; font-size: 13px; color: var(--color-text-primary); font-family: var(--font-sans); }
  input[type="text"], input[type="number"] { background: var(--color-background-primary); border: 0.5px solid var(--color-border-tertiary); border-radius: var(--border-radius-md); padding: 6px 10px; font-size: 13px; color: var(--color-text-primary); font-family: var(--font-sans); }
  * { box-sizing: border-box; margin: 0; font-family: var(--font-sans); }
  body { background: transparent; color: var(--color-text-primary); line-height: 1.5; padding: 1rem; }
`;
