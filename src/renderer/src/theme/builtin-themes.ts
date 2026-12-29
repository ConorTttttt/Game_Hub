import { colorTokenFromHex, type ThemeDefinition, type ThemeTokens } from '@theweave/api';

/** Role to hex color, or to another role of the same scheme as `{color.<role>}`. */
type HexScheme = Record<string, string>;

const tokens = (scheme: HexScheme): ThemeTokens => ({
  color: Object.fromEntries(
    Object.entries(scheme).map(([role, value]) => [
      role,
      value.startsWith('{') ? { $value: value } : colorTokenFromHex(value),
    ]),
  ),
});

/**
 * The colors of tokens.css as a theme. It defines the roles of the vocabulary
 * and the roles that only Moss uses, so that Moss can draw one part of the
 * window in its default colors while another part has a different theme.
 * `scripts/theme-tokens.test.ts` keeps it equal to tokens.css.
 */
export const MOSS_DEFAULT_THEME: ThemeDefinition = {
  id: 'moss-default',
  name: 'Moss',
  description: 'The Moss default colors.',
  vocabulary: 1,
  schemes: {
    light: tokens({
      'app-bg': '#e0eed5',
      surface: '#ffffff',
      'surface-raised': '{color.surface}',
      'surface-sunken': '#f4f4f4',
      'surface-hover': '#f4fed6',
      text: '#151a11',
      'text-muted': '#666666',
      'text-subtle': '#757575',
      'text-on-accent': '#ffffff',
      border: '#dddddd',
      'border-strong': '#151a11',
      'button-bg': '#000000',
      'button-bg-hover': '#455b36',
      accent: '#7461eb',
      'accent-subtle': '#e6e3fc',
      success: '#2e7d32',
      warning: '#e65100',
      danger: '#cc4444',
      overlay: '#324d4781',
      shadow: '#00000026',
      'surface-muted': '#e8e8e8',
      'border-subtle': '#e8e8e8',
      'control-hover': '#e0eed5',
      'focus-ring': '#e0eed5',
      'button-bg-disabled': '#4c6a39',
      panel: '#bac9af',
      'gradient-top': '#e0eed5',
      'gradient-bottom': '#f4f4f4',
      'nav-selected': '#ffffff',
    }),
    dark: tokens({
      'app-bg': '#0b0e14',
      surface: '#141923',
      'surface-raised': '#1e2536',
      'surface-sunken': '#0b0e14',
      'surface-hover': '#1e2536',
      text: '#f1f5f9',
      'text-muted': '#a3b1c6',
      'text-subtle': '#8492a8',
      'text-on-accent': '#ffffff',
      border: '#2a3040',
      'border-strong': '#cbd5e1',
      'button-bg': '#2563eb',
      'button-bg-hover': '#1d4ed8',
      accent: '#3b82f6',
      'accent-subtle': '#172a4d',
      success: '#22c55e',
      warning: '#f59e0b',
      danger: '#f05252',
      overlay: '#05070bcc',
      shadow: '#00000099',
      'surface-muted': '#1e2536',
      'border-subtle': '#2a3040',
      'control-hover': '#1e2536',
      'focus-ring': '#172a4d',
      'button-bg-disabled': '#475569',
      panel: '#0b0e14',
      'gradient-top': '#141923',
      'gradient-bottom': '#0b0e14',
      'nav-selected': '#1e2536',
    }),
  },
};
