// Renders build/conversation.html to the A4 PDF beside this folder. Run build.py first.
const path = require('path');
const { chromium } = require('playwright');

(async () => {
  const here = __dirname;
  const html = path.join(here, '..', 'build', 'conversation.html');
  const pdf = path.join(here, '..', 'Galerie-26-Gespraech-Milan-Marin.pdf');
  const browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
  const page = await browser.newPage();
  await page.goto('file://' + html, { waitUntil: 'networkidle' });
  await page.evaluate(() => document.fonts.ready);
  await page.pdf({ path: pdf, format: 'A4', printBackground: true, preferCSSPageSize: true });
  if (process.env.PREVIEW) {
    await page.setViewportSize({ width: 794, height: 1123 });
    const pages = await page.$$('section.page');
    for (const i of (process.env.PREVIEW).split(',').map(Number)) await pages[i].screenshot({ path: path.join(here, '..', 'build', `page-${i}.png`) });
  }
  await browser.close();
  console.log('wrote', pdf);
})();
