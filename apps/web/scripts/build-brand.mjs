// Rasterises the brand SVGs (public/brand/*.svg, made by build-brand.py) to PNG and ICO with the system Edge through
// playwright-core (installed in apps/e2e), and renders the 1200x630 social previews (uz/ru/en).
//   node apps/web/scripts/build-brand.mjs
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { davraSvg } from '../src/brand/ornament.ts';

const here = dirname(fileURLToPath(import.meta.url));
const web = join(here, '..');
const brand = join(web, 'public', 'brand');
const { chromium } = createRequire(join(web, '..', 'e2e', 'package.json'))('playwright-core');
mkdirSync(brand, { recursive: true });

const svg = (name) => readFileSync(join(brand, name), 'utf8');
const browser = await chromium.launch({ channel: 'msedge' });
const page = await browser.newPage({ deviceScaleFactor: 1 });

async function png(svgText, size, outName) {
  await page.setViewportSize({ width: size, height: size });
  const inner = svgText.replace(/width="[\d.]+" height="[\d.]+"/, 'width="100%" height="100%"');
  await page.setContent(`<style>html,body{margin:0;background:transparent}svg{display:block}</style>${inner}`);
  const buf = await page.screenshot({ omitBackground: true, type: 'png' });
  if (outName) writeFileSync(join(brand, outName), buf);
  return buf;
}

// Favicons and PWA/Apple/Electron icons.
const fav = svg('favicon.svg');
const icon = svg('app-icon.svg');
const maskable = svg('app-icon-maskable.svg');
const small = {};
for (const s of [16, 32, 48]) small[s] = await png(fav, s, `favicon-${s}.png`);
await png(maskable, 180, 'apple-touch-icon.png');
await png(icon, 192, 'icon-192.png');
await png(icon, 512, 'icon-512.png');
await png(maskable, 512, 'icon-maskable-512.png');
await png(icon, 1024, 'app-icon-1024.png');

// ICO with PNG-compressed images (Vista+): small sizes come from the heavier favicon artwork.
const sizes = [16, 24, 32, 48, 64, 128, 256];
const images = [];
for (const s of sizes) {
  images.push({ s, data: await png(s <= 32 ? fav : icon, s, null) });
}
const head = Buffer.alloc(6);
head.writeUInt16LE(1, 2);
head.writeUInt16LE(images.length, 4);
let offset = 6 + 16 * images.length;
const dir = images.map(({ s, data }) => {
  const e = Buffer.alloc(16);
  e.writeUInt8(s === 256 ? 0 : s, 0);
  e.writeUInt8(s === 256 ? 0 : s, 1);
  e.writeUInt16LE(1, 4);
  e.writeUInt16LE(32, 6);
  e.writeUInt32LE(data.length, 8);
  e.writeUInt32LE(offset, 12);
  offset += data.length;
  return e;
});
writeFileSync(join(brand, 'app-icon.ico'), Buffer.concat([head, ...dir, ...images.map((i) => i.data)]));

// Social previews (1200x630): one per interface language, with the landing hero line (i18n-landing*.ts lnHeroKicker/lnHeroTitle).
// social-preview.png is Uzbek (the default og:image in index.html); the landing page swaps in -ru/-en when the language changes.
const ornament = davraSvg({ rings: 4, petals: 14, rotation: 8 }, { size: 760, color: '#3dd6c8', hubColor: '#f4c24f', stroke: 1.1, fill: 0.07 });
const logo = svg('logo.svg').replace(/width="[\d.]+" height="[\d.]+"/, 'style="width:440px;height:auto"');
const fontLatin = pathToFileURL(join(web, 'public', 'fonts', 'onest-latin.woff2')).href;
const fontCyr = pathToFileURL(join(web, 'public', 'fonts', 'onest-cyrillic.woff2')).href;
const previews = [
  { file: 'social-preview.png', lang: 'uz', kicker: 'Tashkilotlar uchun elektron tizim', title: 'Video uchrashuvlar va <span>xodimlar davomati</span> tizimi' },
  { file: 'social-preview-ru.png', lang: 'ru', kicker: 'Электронная система для организаций', title: 'Система видеовстреч и <span>учёта посещаемости</span> сотрудников' },
  { file: 'social-preview-en.png', lang: 'en', kicker: 'An electronic system for organisations', title: 'Video meetings and <span>employee attendance</span> system' },
];
const dirTmp = mkdtempSync(join(tmpdir(), 'davra-brand-'));
await page.setViewportSize({ width: 1200, height: 630 });
for (const p of previews) {
  const html = `<!doctype html><html lang="${p.lang}"><meta charset="utf-8"><style>
@font-face{font-family:Onest;font-weight:400 700;src:url(${fontLatin}) format('woff2');unicode-range:U+0000-024F,U+2000-206F}
@font-face{font-family:Onest;font-weight:400 700;src:url(${fontCyr}) format('woff2');unicode-range:U+0400-04FF}
html,body{margin:0;width:1200px;height:630px;overflow:hidden;font-family:Onest,sans-serif;color:#eef0fc}
body{background:radial-gradient(900px 600px at 80% 45%,#1b2150 0%,#0a0d21 70%);position:relative}
.orn{position:absolute;right:-230px;top:-65px;opacity:.55}
.copy{position:absolute;left:84px;top:0;bottom:0;display:flex;flex-direction:column;justify-content:center;gap:30px}
.kicker{margin:0;font-size:22px;font-weight:600;letter-spacing:.06em;text-transform:uppercase;color:#3dd6c8}
h1{margin:0;font-size:56px;line-height:1.12;font-weight:700;letter-spacing:-.015em;max-width:700px}
h1 span{color:#f4c24f}
</style><div class="orn">${ornament}</div><div class="copy">${logo}<p class="kicker">${p.kicker}</p><h1>${p.title}</h1></div></html>`;
  const htmlPath = join(dirTmp, `social-${p.lang}.html`);
  writeFileSync(htmlPath, html);
  await page.goto(pathToFileURL(htmlPath).href);
  await page.evaluate(() => document.fonts.ready);
  writeFileSync(join(brand, p.file), await page.screenshot({ type: 'png' }));
}

await browser.close();
console.log('brand rasters written to', brand);
