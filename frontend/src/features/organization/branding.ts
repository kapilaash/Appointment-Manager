import type { CSSProperties } from 'react';

export type Branding = { brand_color: string | null; logo_url: string | null };

type Rgb = [number, number, number];

function parse(hex: string): Rgb | null {
  const match = /^#([0-9a-f]{6})$/i.exec(hex);
  if (!match?.[1]) return null;
  const value = parseInt(match[1], 16);
  return [(value >> 16) & 255, (value >> 8) & 255, value & 255];
}

function mix(color: Rgb, toward: Rgb, amount: number): Rgb {
  return color.map((channel, index) => Math.round(channel + ((toward[index] ?? 0) - channel) * amount)) as Rgb;
}

function luminance([r, g, b]: Rgb) {
  const linear = [r, g, b].map((value) => {
    const channel = value / 255;
    return channel <= 0.03928 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * (linear[0] ?? 0) + 0.7152 * (linear[1] ?? 0) + 0.0722 * (linear[2] ?? 0);
}

/** WCAG contrast ratio between two colours (1 to 21). */
export function contrast(a: Rgb, b: Rgb) {
  const [light, dark] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return ((light ?? 0) + 0.05) / ((dark ?? 0) + 0.05);
}

const WHITE: Rgb = [255, 255, 255];
const INK: Rgb = [17, 24, 39];
const toVar = (color: Rgb) => color.join(' ');

/** Whether white text reads well on this colour (otherwise dark text is used). */
export function whiteTextReadable(hex: string) {
  const color = parse(hex);
  return color ? contrast(color, WHITE) >= 4.5 : true;
}

/**
 * CSS variables that recolour the accent shades from one brand colour, for public booking
 * pages. Dark theme keeps its own accents (a brand colour may not read on dark backgrounds).
 */
export function brandStyle(hex: string | null | undefined): CSSProperties | undefined {
  const base = hex ? parse(hex) : null;
  if (!base || document.documentElement.dataset.theme === 'dark') return undefined;
  const lighter: [number, number][] = [
    [50, 0.92],
    [100, 0.84],
    [200, 0.7],
    [300, 0.5],
    [400, 0.28],
    [500, 0.12],
  ];
  const darker: [number, number][] = [
    [700, 0.15],
    [800, 0.3],
    [900, 0.45],
    [950, 0.6],
  ];
  const vars: Record<string, string> = {
    '--accent': toVar(base),
    '--accent-hover': toVar(mix(base, [0, 0, 0], 0.15)),
    '--accent-600': toVar(base),
    '--on-accent': toVar(contrast(base, WHITE) >= 4.5 ? WHITE : INK),
  };
  for (const [shade, amount] of lighter) vars[`--accent-${shade}`] = toVar(mix(base, WHITE, amount));
  for (const [shade, amount] of darker) vars[`--accent-${shade}`] = toVar(mix(base, [0, 0, 0], amount));
  return vars as CSSProperties;
}
