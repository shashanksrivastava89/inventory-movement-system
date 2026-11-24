/**
 * The DIMS logo as files: what a link preview shows when a DIMS address is pasted into Teams
 * or Outlook, and what the Azure app registration shows (25-Sep-2026: "add the logo in the
 * preview ... we use the same logo when we register the app in Azure too").
 *
 *   node scripts/brand-images.mjs
 *
 * Drawn from the same shapes as the truck on screen -- `ui/truckShape.ts` and the Acme
 * lockup in `ui/acmeMark.ts`, read as they are -- on the navy the splash stands on, and
 * rendered by the Chromium the browser tests already carry. Writes into
 * `src/Dims.Web/static/brand/`, which Vite copies to `/brand/` in the build:
 *
 *   dims-logo-512.png  the link preview's picture (og:image)
 *   dims-logo-240.png  for the Azure app registration, which takes at most 240 x 240 and 100 KB
 *   dims-logo-180.png  a phone's home screen
 *   dims-icon.svg      the browser tab
 *   dims-icon-32.png   the browser tab, for a browser that will not take an SVG
 */

import { mkdirSync, statSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { ACME_PILL, ACME_WORD } from '../src/Dims.Web/src/ui/acmeMark.ts'
import * as T from '../src/Dims.Web/src/ui/truckShape.ts'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const out = join(root, 'src', 'Dims.Web', 'static', 'brand')
const { chromium } = createRequire(join(root, 'e2e', 'package.json'))('@playwright/test')

/** The truck as it stands on the navy: a white cab, pale glass, the lockup in its own green. */
const C = {
  cab: '#FFFFFF',
  glass: '#9DBDE8',
  lamp: '#FFC857',
  steel: '#061329',
  rim: '#DDE8F7',
  speed: 'rgba(255,255,255,0.45)',
  pill: '#0E9F8E',
  word: '#FFFFFF',
}

const rect = (r, fill) => `<rect x="${r.x}" y="${r.y}" width="${r.width}" height="${r.height}" rx="${r.rx}" fill="${fill}"/>`

function truck(moving) {
  const lines = moving
    ? `<g stroke="${C.speed}" stroke-width="7" stroke-linecap="round">${T.SPEED_LINES.map(
        ([x1, y1, x2, y2]) => `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}"/>`,
      ).join('')}</g>`
    : ''
  const wheels = T.WHEELS.map(
    (cx) =>
      `<circle cx="${cx}" cy="${T.WHEEL.cy}" r="${T.WHEEL.tyre}" fill="${C.steel}"/>` +
      `<circle cx="${cx}" cy="${T.WHEEL.cy}" r="${T.WHEEL.rim}" fill="${C.rim}"/>` +
      `<path d="${T.spokes(cx)}" fill="none" stroke="${C.steel}" stroke-width="3" stroke-linecap="round"/>`,
  ).join('')
  return (
    lines +
    `<g transform="translate(${T.LOCKUP_AT.x} ${T.LOCKUP_AT.y})"><path fill="${C.pill}" d="${ACME_PILL}"/><path fill="${C.word}" d="${ACME_WORD}"/></g>` +
    rect(T.CHASSIS, C.steel) +
    `<path d="${T.CAB}" fill="${C.cab}"/><path d="${T.GLASS}" fill="${C.glass}"/>` +
    rect(T.LAMP, C.lamp) +
    rect(T.BUMPER, C.steel) +
    wheels
  )
}

const GROUND = `<defs><radialGradient id="ground" cx="50%" cy="32%" r="78%">
  <stop offset="0" stop-color="#1A4A85"/><stop offset="0.72" stop-color="#0B2447"/><stop offset="1" stop-color="#081A33"/>
</radialGradient></defs><rect width="512" height="512" rx="104" fill="url(#ground)"/>`

/** The tab's icon: the truck alone, parked, as large as the square allows. */
function icon() {
  const width = T.TRUCK_BOX.width - T.TRUCK_BOX.tail
  const scale = 452 / width
  const x = (512 - width * scale) / 2 - T.TRUCK_BOX.tail * scale
  const y = (512 - T.TRUCK_BOX.height * scale) / 2
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512">${GROUND}<g transform="translate(${x.toFixed(1)} ${y.toFixed(1)}) scale(${scale.toFixed(4)})">${truck(false)}</g></svg>`
}

/** The logo: the truck on the move over its road, and the name under it. */
function logo() {
  const scale = 404 / T.TRUCK_BOX.width
  const road = `<line x1="104" y1="286" x2="408" y2="286" stroke="rgba(255,255,255,0.4)" stroke-width="7" stroke-linecap="round" stroke-dasharray="30 20"/>`
  const name = `<text x="256" y="398" text-anchor="middle" font-family="'Instrument Sans', 'Segoe UI', Arial, sans-serif" font-weight="700" font-size="100" letter-spacing="16" fill="#FFFFFF">DIMS</text>`
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512">${GROUND}<g transform="translate(46 158) scale(${scale.toFixed(4)})">${truck(true)}</g>${road}${name}</svg>`
}

async function render(browser, svg, size, file) {
  const page = await browser.newPage({ viewport: { width: size, height: size }, deviceScaleFactor: 1 })
  await page.setContent(
    `<!doctype html><html><head>
      <link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Instrument+Sans:wght@700&display=block">
      <style>html,body{margin:0;background:transparent}svg{display:block;width:${size}px;height:${size}px}</style>
    </head><body>${svg}</body></html>`,
    { waitUntil: 'networkidle' },
  )
  await page.evaluate(() => document.fonts.ready)
  await page.screenshot({ path: join(out, file), omitBackground: true, clip: { x: 0, y: 0, width: size, height: size } })
  await page.close()
  console.log(`  ${file}  ${size} x ${size}  ${(statSync(join(out, file)).size / 1024).toFixed(1)} KB`)
}

mkdirSync(out, { recursive: true })
writeFileSync(join(out, 'dims-icon.svg'), `${icon()}\n`)
console.log('  dims-icon.svg')

const browser = await chromium.launch()
try {
  await render(browser, logo(), 512, 'dims-logo-512.png')
  await render(browser, logo(), 240, 'dims-logo-240.png')
  await render(browser, logo(), 180, 'dims-logo-180.png')
  await render(browser, icon(), 32, 'dims-icon-32.png')
} finally {
  await browser.close()
}
