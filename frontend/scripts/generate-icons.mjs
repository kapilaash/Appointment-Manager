// Renders the PNG app icons (Android, desktop, iPhone) from public/icon.svg.
// Run inside the Playwright image:  sh scripts/generate-icons.sh
import { readFile, writeFile } from 'node:fs/promises';
import { chromium } from '@playwright/test';

const svg = await readFile(new URL('../public/icon.svg', import.meta.url), 'utf8');
// The crown alone, for icons where the platform supplies the shape (maskable, iPhone).
const crown = svg.replace(/<rect[^>]*\/>/, '');
const background = '#4f46e5';

const icons = [
  { file: 'icon-192.png', size: 192, html: svg },
  { file: 'icon-512.png', size: 512, html: svg },
  // Maskable icons are cropped to a circle or squircle: keep the crown in the central 70%.
  { file: 'icon-maskable-512.png', size: 512, html: crown, background, scale: 0.7 },
  // iOS adds its own rounded corners; it needs a full square.
  { file: 'apple-touch-icon.png', size: 180, html: crown, background, scale: 0.8 },
];

const browser = await chromium.launch();
const page = await browser.newPage({ deviceScaleFactor: 1 });
for (const icon of icons) {
  const inner = icon.size * (icon.scale ?? 1);
  await page.setViewportSize({ width: icon.size, height: icon.size });
  await page.setContent(
    `<html><body style="margin:0;display:grid;place-items:center;width:${icon.size}px;height:${icon.size}px;background:${icon.background ?? 'transparent'}">
       <div style="width:${inner}px;height:${inner}px">${icon.html.replace('<svg ', '<svg width="100%" height="100%" ')}</div>
     </body></html>`,
  );
  const png = await page.screenshot({ omitBackground: !icon.background });
  await writeFile(new URL(`../public/${icon.file}`, import.meta.url), png);
  console.log(`wrote public/${icon.file}`);
}
await browser.close();
