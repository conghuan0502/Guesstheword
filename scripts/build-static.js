#!/usr/bin/env node
/**
 * Build a static copy of PictoPhrase in dist/ for GitHub Pages (or any static host).
 *
 *   npm run build              download any missing photos / Getty embeds, then build
 *   npm run build -- --offline only use what is already cached (no network)
 *
 * The static site has no server, so it ships:
 *   - stock-cache.json  -> which stored photo belongs to each "photo:" clue
 *   - photo-cache/      -> only the photos the deck actually uses
 *   - getty-cache.json  -> pre-resolved Getty Images embed players
 */
const fs = require('node:fs');
const path = require('node:path');
const PhraseParser = require('../parser.js');
const srv = require('../server.js');

const ROOT = path.join(__dirname, '..');
const OUT = path.join(ROOT, 'dist');
const GETTY_CACHE_FILE = path.join(ROOT, 'getty-cache.json');
const APP_FILES = ['index.html', 'styles.css', 'app.js', 'parser.js', 'phrases.csv'];

const offline = process.argv.includes('--offline');

function readJson(file) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (_) {
    return {};
  }
}

function needsStockLookup(src) {
  return /^photo:/i.test(src) || /^images\//i.test(src) || /\.svg(?:[?#].*)?$/i.test(src);
}

async function main() {
  const entries = PhraseParser.parseCsv(fs.readFileSync(srv.PHRASES_FILE, 'utf8'));
  const pictures = entries.flatMap((e) => e.pictures);

  // 1. Photos: download anything new into photo-cache/.
  if (!offline) await srv.warmPhotoCache((msg) => console.log(msg));
  const stock = readJson(srv.STOCK_CACHE_FILE);

  // 2. Getty: resolve embed players ahead of time.
  const getty = readJson(GETTY_CACHE_FILE);
  for (const src of pictures) {
    const kind = PhraseParser.classifyPictureSource(src);
    if (kind.type !== 'getty-oembed' || getty[kind.targetUrl] || offline) continue;
    try {
      getty[kind.targetUrl] = await srv.resolveGettyOembed(kind.targetUrl);
    } catch (err) {
      console.warn(`! Getty embed failed for ${kind.targetUrl}: ${err.message}`);
    }
  }
  fs.writeFileSync(GETTY_CACHE_FILE, JSON.stringify(getty, null, 2));

  // 3. Keep only what this deck uses.
  const stockOut = {};
  const gettyOut = {};
  const missing = [];
  for (const src of pictures) {
    const kind = PhraseParser.classifyPictureSource(src);
    if (kind.type === 'getty-oembed') {
      if (getty[kind.targetUrl]) gettyOut[kind.targetUrl] = getty[kind.targetUrl];
      else missing.push(src);
    } else if (needsStockLookup(src)) {
      const query = srv.stockQueryFor(src);
      const entry = stock[query];
      if (entry && entry.local && fs.existsSync(path.join(ROOT, entry.local))) stockOut[query] = entry;
      else missing.push(src);
    }
  }

  // 4. Write dist/.
  fs.rmSync(OUT, { recursive: true, force: true });
  fs.mkdirSync(path.join(OUT, 'photo-cache'), { recursive: true });
  APP_FILES.forEach((f) => fs.copyFileSync(path.join(ROOT, f), path.join(OUT, f)));
  Object.values(stockOut).forEach((entry) => {
    fs.copyFileSync(path.join(ROOT, entry.local), path.join(OUT, entry.local));
  });
  fs.writeFileSync(path.join(OUT, 'stock-cache.json'), JSON.stringify(stockOut));
  fs.writeFileSync(path.join(OUT, 'getty-cache.json'), JSON.stringify(gettyOut));
  fs.writeFileSync(path.join(OUT, '.nojekyll'), ''); // serve files as-is, no Jekyll processing

  console.log(`Built dist/: ${entries.length} phrases, ${Object.keys(stockOut).length} photos, ` +
    `${Object.keys(gettyOut).length} Getty embeds.`);
  if (missing.length) {
    console.warn(`! ${missing.length} picture(s) have no stored photo and will show "Photo unavailable":`);
    [...new Set(missing)].forEach((m) => console.warn(`  - ${m}`));
    if (process.argv.includes('--strict')) process.exitCode = 1;
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
