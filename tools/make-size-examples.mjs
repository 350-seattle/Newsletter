// Makes the four tile-size example pictures shown on the submission Form
// (form-examples/size-*.png). Run:  node tools/make-size-examples.mjs
// (needs the dev-only tools: cd tests/e2e && npm install).
// The Apps Script fetches these from the GitHub Pages site when it adds the
// "Preferred Tile Size" question to the Form.
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { createRequire } from 'module';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
// puppeteer-core is a dev-only tool installed under tests/e2e.
const puppeteer = createRequire(path.join(root, 'tests', 'e2e', 'package.json'))('puppeteer-core');
const outDir = path.join(root, 'form-examples');
fs.mkdirSync(outDir, { recursive: true });
const CHROME = process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe';

// Board columns are 12 across. Each example: the highlighted tile plus grey
// neighbours, with the image shape the real board uses for that size.
const EXAMPLES = {
  small: { label: 'Small', note: 'A quarter of the board’s width', tiles: [[3, '1 / 1', true], [3, '1 / 1'], [3, '1 / 1'], [3, '1 / 1']] },
  standard: { label: 'Standard', note: 'A third of the board’s width (most updates)', tiles: [[4, '4 / 5', true], [4, '4 / 5'], [4, '4 / 5']] },
  wide: { label: 'Wide', note: 'Two thirds of the board’s width', tiles: [[8, '3 / 2', true], [4, '4 / 5']] },
  full: { label: 'Full width', note: 'The whole width of the board', tiles: [[12, '2 / 1', true]] }
};

function page(ex) {
  const tiles = ex.tiles.map(([span, ratio, on]) => `
    <div class="tile${on ? ' on' : ''}" style="grid-column: span ${span}">
      <div class="img" style="aspect-ratio: ${ratio}">${on ? '<span>Your update</span>' : ''}</div>
      <div class="cap"><i></i><i class="short"></i></div>
    </div>`).join('');
  return `<!doctype html><html><head><meta charset="utf-8"><style>
    *{box-sizing:border-box} body{margin:0;background:#fff;font-family:Montserrat,Arial,sans-serif;color:#000}
    .wrap{width:640px;padding:20px 24px 24px}
    h1{margin:0 0 2px;font-size:24px} p{margin:0 0 14px;font-size:15px;color:#333}
    .board{display:grid;grid-template-columns:repeat(12,minmax(0,1fr));gap:10px;align-items:start;
      background:#E8E6E0;border:2px solid #000;border-radius:18px;padding:12px}
    .tile{background:#fff;border-radius:9px;overflow:hidden}
    .img{background:#C9C6BD;display:flex;align-items:center;justify-content:center}
    .on .img{background:#4254B0} .on{outline:3px solid #000;outline-offset:2px}
    .img span{color:#fff;font-weight:700;font-size:15px}
    .cap{padding:7px 8px 9px} .cap i{display:block;height:6px;border-radius:3px;background:#C9C6BD;margin:0 0 5px}
    .cap i.short{width:60%;margin:0} .on .cap i{background:#8F9AD6}
  </style></head><body><div class="wrap"><h1>${ex.label}</h1><p>${ex.note}</p><div class="board">${tiles}</div></div></body></html>`;
}

const browser = await puppeteer.launch({ executablePath: CHROME, headless: true });
const tab = await browser.newPage();
await tab.setViewport({ width: 640, height: 400, deviceScaleFactor: 2 });
for (const [key, ex] of Object.entries(EXAMPLES)) {
  await tab.setContent(page(ex));
  const box = await tab.$('.wrap');
  await box.screenshot({ path: path.join(outDir, 'size-' + key + '.png') });
}
await browser.close();
process.stdout.write('Wrote form-examples/size-{small,standard,wide,full}.png\n');
