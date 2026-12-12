// Galerie 26 — renders the label pages written by build.py with Chromium (Playwright):
//   labels/pdf/<name>.pdf                     one vector PDF per label, page = 120 × 50 mm
//   print/Galerie-26-Exhibition-Labels-A4.pdf  the A4 print sheet, 3 pages × 5 labels
//   previews/contact-sheet.png                 the fifteen labels together (review only)
// The 600 dpi PNGs are rasterised from the PDFs afterwards (finish.py, pdftoppm), so the PNG
// shows exactly what the print file contains.
//
// Run from the repository root:  node deliverables/Galerie-26-Premium-Exhibition-Labels/source/render.cjs
const path = require('path');
const fs = require('fs');
const { chromium } = require('playwright');

const PKG = path.resolve(__dirname, '..');
const BUILD = path.join(PKG, 'build');
const { labels } = JSON.parse(fs.readFileSync(path.join(BUILD, 'labels.json'), 'utf8'));

(async () => {
  // CHROMIUM_PATH: optional — a specific Chromium binary (e.g. a preinstalled one)
  const browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
  const page = await browser.newPage();
  fs.mkdirSync(path.join(PKG, 'labels/pdf'), { recursive: true });
  fs.mkdirSync(path.join(PKG, 'print'), { recursive: true });
  fs.mkdirSync(path.join(PKG, 'previews'), { recursive: true });

  for (const l of labels) {
    await page.goto('file://' + path.join(BUILD, 'labels', `${l.name}.html`));
    await page.evaluate(() => Promise.all([...document.fonts].map((f) => f.load())));
    const fams = await page.evaluate(() => [...document.fonts].map((f) => `${f.family}:${f.status}`));
    if (fams.some((f) => !f.endsWith(':loaded'))) throw new Error(`${l.id}: font not loaded ${fams}`);
    await page.pdf({ path: path.join(PKG, 'labels/pdf', `${l.name}.pdf`), preferCSSPageSize: true, printBackground: true });
  }

  await page.goto('file://' + path.join(BUILD, 'pages/a4-sheet.html'));
  await page.evaluate(() => Promise.all([...document.fonts].map((f) => f.load())));
  await page.pdf({ path: path.join(PKG, 'print/Galerie-26-Exhibition-Labels-A4.pdf'), preferCSSPageSize: true, printBackground: true });

  const shot = await browser.newPage({ viewport: { width: 1640, height: 1200 }, deviceScaleFactor: 2 });
  await shot.goto('file://' + path.join(BUILD, 'pages/contact-sheet.html'));
  await shot.evaluate(() => Promise.all([...document.fonts].map((f) => f.load())));
  await shot.locator('main').screenshot({ path: path.join(PKG, 'previews/contact-sheet.png') });

  await browser.close();
  console.log(`rendered ${labels.length} label PDFs, the A4 sheet and the contact sheet`);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
