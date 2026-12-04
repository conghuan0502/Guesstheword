const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const zlib = require('node:zlib');
const PhraseParser = require('./parser.js');

const ROOT_DIR = __dirname;
const PHRASES_FILE = path.join(ROOT_DIR, 'phrases.csv');
const PORT = Number(process.env.PORT) || 3000;
const gettyCache = new Map();
const STOCK_CACHE_FILE = path.join(ROOT_DIR, 'stock-cache.json');
const PHOTO_DIR = path.join(ROOT_DIR, 'photo-cache');
const PHOTO_MAX_BYTES = 8 * 1024 * 1024;
const IMAGE_EXT = { 'image/jpeg': '.jpg', 'image/png': '.png', 'image/webp': '.webp', 'image/gif': '.gif' };
const photoDownloads = new Map();
const stockInflight = new Map();
let stockCache = null;

function loadJsonFile(file) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (_) {
    return {};
  }
}

function getStockCache() {
  if (!stockCache) stockCache = loadJsonFile(STOCK_CACHE_FILE);
  return stockCache;
}

/**
 * Turn a picture reference into a stock-photo search term.
 * "photo:brown bear" -> "brown bear"; a legacy "images/bear.svg" -> "bear".
 */
function stockQueryFor(src) {
  const raw = String(src || '').trim();
  if (!raw) return '';
  const photoMatch = raw.match(/^photo:(.+)$/i);
  if (photoMatch) return photoMatch[1].trim().slice(0, 100);
  const base = path.basename(raw).replace(/\.[a-z0-9]+$/i, '');
  return base.replace(/[-_]+/g, ' ').trim().slice(0, 100);
}

/**
 * Pick a usable photo from an Openverse search response.
 * `pick` is 1-based so "bear#2" chooses the 2nd suitable result.
 */
function relevanceScore(result, words) {
  const title = String(result.title || '').toLowerCase();
  const tags = (Array.isArray(result.tags) ? result.tags : [])
    .map((t) => String((t && t.name) || '').toLowerCase());
  let score = 0;
  words.forEach((w) => {
    const re = new RegExp(`\\b${w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`, 'i');
    if (re.test(title)) score += 2;
    if (tags.some((t) => re.test(t))) score += 1;
  });
  return score;
}

function pickStockResult(data, pick, query) {
  const results = Array.isArray(data && data.results) ? data.results : [];
  const words = String(query || '')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((w) => w.length > 2 && !['and', 'the', 'with', 'out', 'for'].includes(w));
  const usable = results.filter((r) => {
    if (!r || r.mature || !(r.url || r.thumbnail)) return false;
    const w = Number(r.width) || 0;
    const h = Number(r.height) || 0;
    if (w && h) {
      const ratio = w / h;
      if (ratio < 0.6 || ratio > 1.8) return false;
      if (Math.min(w, h) < 300) return false;
    }
    return true;
  });
  // Stable sort: best title/tag match first, keeping Openverse's order for ties.
  const ranked = words.length
    ? usable
      .map((r, i) => ({ r, i, s: relevanceScore(r, words) }))
      .sort((a, b) => b.s - a.s || a.i - b.i)
      .map((x) => x.r)
    : usable;
  const chosen = ranked[Math.max(0, (pick || 1) - 1)] || ranked[0];
  if (!chosen) return null;
  const license = String(chosen.license || '').toLowerCase();
  return {
    url: chosen.url || chosen.thumbnail,
    thumbnail: chosen.thumbnail || chosen.url,
    creator: chosen.creator || 'Unknown',
    license: ['cc0', 'pdm'].includes(license)
      ? (license === 'cc0' ? 'CC0' : 'Public Domain')
      : `CC ${license.toUpperCase()}${chosen.license_version ? ` ${chosen.license_version}` : ''}`,
    licenseUrl: chosen.license_url || '',
    landingUrl: chosen.foreign_landing_url || '',
    provider: chosen.provider || chosen.source || 'openverse',
  };
}

function saveStockCache() {
  try {
    fs.writeFileSync(STOCK_CACHE_FILE, JSON.stringify(getStockCache(), null, 2), 'utf8');
  } catch (_) { /* cache is best effort */ }
}

async function downloadImage(url) {
  const res = await fetch(url, {
    headers: { 'User-Agent': 'PictoPhrase/1.0 (local word game)' },
    signal: AbortSignal.timeout(15000),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const type = String(res.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
  if (!IMAGE_EXT[type]) throw new Error(`Not an image (${type || 'unknown type'})`);
  const buf = Buffer.from(await res.arrayBuffer());
  if (buf.length === 0 || buf.length > PHOTO_MAX_BYTES) throw new Error('Image is empty or too large');
  return { buf, ext: IMAGE_EXT[type] };
}

/**
 * Keep a copy of a stock photo on disk (photo-cache/) so it is served from this
 * server, which is far faster than Openverse's on-the-fly thumbnail proxy.
 * Returns the entry with `local` set, or unchanged if every download fails.
 */
async function ensureLocalPhoto(entry) {
  if (!entry) return entry;
  if (entry.local && fs.existsSync(path.join(PHOTO_DIR, path.basename(entry.local)))) return entry;
  const key = entry.thumbnail || entry.url;
  if (photoDownloads.has(key)) return photoDownloads.get(key);

  const job = (async () => {
    for (const source of [entry.thumbnail, entry.url].filter(Boolean)) {
      try {
        const { buf, ext } = await downloadImage(source);
        const name = crypto.createHash('sha1').update(source).digest('hex').slice(0, 20) + ext;
        fs.mkdirSync(PHOTO_DIR, { recursive: true });
        fs.writeFileSync(path.join(PHOTO_DIR, name), buf);
        entry.local = `photo-cache/${name}`;
        saveStockCache();
        return entry;
      } catch (_) { /* try the next source */ }
    }
    return entry;
  })();
  photoDownloads.set(key, job);
  try {
    return await job;
  } finally {
    photoDownloads.delete(key);
  }
}

// What the browser gets: the local copy when we have one, the remote image otherwise.
function photoForClient(entry) {
  return {
    ...entry,
    thumbnail: entry.local || entry.thumbnail,
    remoteThumbnail: entry.thumbnail,
  };
}

async function fetchStockPhoto(query) {
  const cache = getStockCache();
  if (cache[query]) return ensureLocalPhoto(cache[query]);
  if (stockInflight.has(query)) return stockInflight.get(query);

  const [term, pickRaw] = query.split('#');
  const pick = Number(pickRaw) || 1;
  const job = (async () => {
    const api = `https://api.openverse.org/v1/images/?q=${encodeURIComponent(term.trim())}` +
      '&page_size=20&mature=false&license_type=all-cc&category=photograph&extension=jpg,png,webp';
    const upstream = await fetch(api, {
      headers: { 'User-Agent': 'PictoPhrase/1.0 (local word game)' },
      signal: AbortSignal.timeout(10000),
    });
    if (!upstream.ok) throw new Error(`Openverse returned HTTP ${upstream.status}`);
    const picked = pickStockResult(await upstream.json(), pick, term);
    if (!picked) throw new Error('No suitable photo found');
    cache[query] = picked;
    saveStockCache();
    return ensureLocalPhoto(picked);
  })();
  stockInflight.set(query, job);
  try {
    return await job;
  } finally {
    stockInflight.delete(query);
  }
}

/**
 * Download every photo the current deck needs, a few at a time, so the first
 * player doesn't wait. Safe to run repeatedly: cached photos are skipped.
 */
async function warmPhotoCache(log) {
  let entries = [];
  try {
    entries = PhraseParser.parseCsv(fs.readFileSync(PHRASES_FILE, 'utf8'));
  } catch (_) {
    return { ready: 0, total: 0 };
  }
  const queries = [...new Set(
    entries.flatMap((e) => e.pictures)
      .filter((src) => /^photo:/i.test(src) || /^images\//i.test(src))
      .map((src) => stockQueryFor(src))
      .filter(Boolean)
  )];
  let ready = 0;
  let next = 0;
  const worker = async () => {
    while (next < queries.length) {
      const q = queries[next];
      next += 1;
      try {
        const entry = await fetchStockPhoto(q);
        if (entry && entry.local) ready += 1;
      } catch (_) { /* skipped; it will be retried on demand */ }
    }
  };
  await Promise.all([worker(), worker(), worker()]);
  if (log) log(`Photo cache: ${ready}/${queries.length} photos stored locally.`);
  return { ready, total: queries.length };
}

/**
 * Look up the embeddable player for a Getty Images link (cached in memory).
 */
async function resolveGettyOembed(targetUrl) {
  if (gettyCache.has(targetUrl)) return gettyCache.get(targetUrl);
  const oembedUrl = `https://embed.gettyimages.com/oembed?url=${encodeURIComponent(targetUrl)}`;
  let upstream;
  try {
    upstream = await fetch(oembedUrl, { signal: AbortSignal.timeout(10000) });
  } catch (err) {
    throw new Error(`Failed to reach Getty oEmbed: ${err.message}`);
  }
  if (!upstream.ok) throw new Error(`Getty oEmbed returned HTTP ${upstream.status}`);
  const parsed = parseGettyOembedPayload(await upstream.json());
  if (!parsed.embedUrl && !parsed.thumbnailUrl) {
    throw new Error('Getty oEmbed did not return an embeddable image.');
  }
  gettyCache.set(targetUrl, parsed);
  return parsed;
}

function isAllowedGettyUrl(rawUrl) {
  try {
    const parsed = new URL(String(rawUrl || ''));
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return false;
    return /(?:^|\.)gty\.im$/i.test(parsed.hostname) || /(?:^|\.)gettyimages\.[a-z.]+$/i.test(parsed.hostname);
  } catch (_) {
    return false;
  }
}

function parseGettyOembedPayload(data) {
  const html = String((data && data.html) || '');
  const idMatch = html.match(/id\s*:\s*['"]([^'"]+)['"]/i);
  const sigMatch = html.match(/sig\s*:\s*['"]([^'"]+)['"]/i);
  const itemsMatch = html.match(/items\s*:\s*['"]([^'"]+)['"]/i);
  const tldMatch = html.match(/tld\s*:\s*['"]([^'"]+)['"]/i);

  const id = idMatch ? idMatch[1] : '';
  const sig = sigMatch ? sigMatch[1] : '';
  const items = itemsMatch ? itemsMatch[1] : '';
  const tld = tldMatch ? tldMatch[1] : 'com';

  const embedUrl = items && id && sig
    ? `https://embed.gettyimages.com/embed/${encodeURIComponent(items)}?et=${encodeURIComponent(id)}&tld=${encodeURIComponent(tld)}&sig=${encodeURIComponent(sig)}`
    : '';

  return {
    items,
    id,
    sig,
    tld,
    width: Number(data && data.width) || 500,
    height: Number(data && data.height) || 360,
    embedUrl,
    thumbnailUrl: (data && data.thumbnail_url) || '',
    title: (data && data.title) || '',
  };
}

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.csv': 'text/csv; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.ico': 'image/x-icon',
};

function sendJson(res, statusCode, payload, extraHeaders) {
  const body = JSON.stringify(payload);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store',
    ...(extraHeaders || {}),
  });
  res.end(body);
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    let raw = '';
    req.on('data', (chunk) => {
      raw += chunk;
      if (raw.length > 1024 * 1024) {
        reject(new Error('Request body too large'));
        req.destroy();
      }
    });
    req.on('end', () => {
      try {
        resolve(raw ? JSON.parse(raw) : {});
      } catch (err) {
        reject(new Error('Invalid JSON payload'));
      }
    });
    req.on('error', reject);
  });
}

function resolveSafePath(urlPath) {
  const cleanPath = decodeURIComponent(urlPath.split('?')[0]);
  const target = cleanPath === '/' ? 'index.html' : cleanPath.replace(/^\/+/, '');
  const fullPath = path.resolve(ROOT_DIR, target);
  if (!fullPath.startsWith(ROOT_DIR + path.sep) && fullPath !== ROOT_DIR) {
    return null;
  }
  return fullPath;
}

const server = http.createServer(async (req, res) => {
  const urlPath = (req.url || '/').split('?')[0];

  if (req.method === 'GET' && urlPath === '/api/health') {
    sendJson(res, 200, { ok: true });
    return;
  }

  if (req.method === 'GET' && urlPath === '/api/stock-photo') {
    const reqUrl = new URL(req.url || '/', 'http://localhost');
    const src = reqUrl.searchParams.get('src');
    if (!src) {
      sendJson(res, 400, { error: 'A picture "src" is required.' });
      return;
    }
    const query = stockQueryFor(src);
    if (!query) {
      sendJson(res, 404, { error: 'No stock photo configured for this picture.' });
      return;
    }
    try {
      const photo = photoForClient(await fetchStockPhoto(query));
      sendJson(res, 200, photo, { 'Cache-Control': 'private, max-age=300' });
    } catch (err) {
      sendJson(res, 502, { error: `Could not load stock photo: ${err.message}` });
    }
    return;
  }

  if (req.method === 'GET' && urlPath === '/api/getty-oembed') {
    const reqUrl = new URL(req.url || '/', 'http://localhost');
    const rawTarget = (reqUrl.searchParams.get('url') || '').trim();
    const classified = PhraseParser.classifyPictureSource(rawTarget);
    const targetUrl = classified.type === 'getty-oembed' ? classified.targetUrl : rawTarget;

    if (!isAllowedGettyUrl(targetUrl)) {
      sendJson(res, 400, { error: 'Valid Getty Images or gty.im URL is required.' });
      return;
    }

    try {
      sendJson(res, 200, await resolveGettyOembed(targetUrl));
    } catch (err) {
      sendJson(res, 502, { error: err.message });
    }
    return;
  }

  if (req.method === 'PUT' && urlPath === '/api/phrases') {
    try {
      const body = await readJsonBody(req);
      const existingCsv = fs.existsSync(PHRASES_FILE)
        ? fs.readFileSync(PHRASES_FILE, 'utf8')
        : '';
      const entries = PhraseParser.parseCsv(existingCsv);
      const idx = Number.isInteger(body.index)
        ? body.index
        : entries.findIndex((e) => e.phrase.toLowerCase() === String(body.phrase || '').trim().toLowerCase());

      if (idx < 0 || idx >= entries.length) {
        sendJson(res, 404, { error: 'Phrase entry not found.' });
        return;
      }

      const pictures = Array.isArray(body.pictures)
        ? body.pictures.map((p) => String(p).trim()).filter(Boolean)
        : PhraseParser.parsePicturesField(String(body.pictures || ''));

      if (pictures.length === 0) {
        sendJson(res, 400, { error: 'At least one picture is required.' });
        return;
      }

      entries[idx] = {
        ...entries[idx],
        phrase: body.phrase ? String(body.phrase).trim() : entries[idx].phrase,
        pictures,
        hint: body.hint !== undefined ? String(body.hint).trim() : entries[idx].hint,
        category: body.category !== undefined ? (String(body.category).trim() || 'General') : entries[idx].category,
        difficulty: ['Easy', 'Medium', 'Hard'].includes(body.difficulty)
          ? body.difficulty
          : entries[idx].difficulty,
      };

      fs.writeFileSync(PHRASES_FILE, PhraseParser.toCsv(entries), 'utf8');
      sendJson(res, 200, entries[idx]);
    } catch (err) {
      sendJson(res, 400, { error: err.message });
    }
    return;
  }

  if (req.method === 'POST' && urlPath === '/api/phrases') {
    try {
      const body = await readJsonBody(req);
      const phrase = String(body.phrase || '').trim();
      const pictures = Array.isArray(body.pictures)
        ? body.pictures.map((p) => String(p).trim()).filter(Boolean)
        : PhraseParser.parsePicturesField(String(body.pictures || ''));

      if (!phrase || pictures.length === 0) {
        sendJson(res, 400, { error: 'Both phrase and at least one picture are required.' });
        return;
      }

      const existingCsv = fs.existsSync(PHRASES_FILE)
        ? fs.readFileSync(PHRASES_FILE, 'utf8')
        : '';
      const entries = PhraseParser.parseCsv(existingCsv);
      const entry = {
        id: entries.length + 1,
        phrase,
        pictures,
        hint: String(body.hint || '').trim(),
        category: String(body.category || 'General').trim() || 'General',
        difficulty: ['Easy', 'Medium', 'Hard'].includes(body.difficulty)
          ? body.difficulty
          : 'Easy',
      };

      entries.push(entry);
      fs.writeFileSync(PHRASES_FILE, PhraseParser.toCsv(entries), 'utf8');
      sendJson(res, 201, entry);
    } catch (err) {
      sendJson(res, 400, { error: err.message });
    }
    return;
  }

  if (req.method !== 'GET' && req.method !== 'HEAD') {
    sendJson(res, 405, { error: 'Method not allowed' });
    return;
  }

  const filePath = resolveSafePath(req.url || '/');
  if (!filePath) {
    res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Forbidden');
    return;
  }

  fs.stat(filePath, (statErr, stats) => {
    if (statErr || !stats.isFile()) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Not found');
      return;
    }

    const ext = path.extname(filePath).toLowerCase();
    const contentType = MIME_TYPES[ext] || 'application/octet-stream';
    const etag = `W/"${stats.size.toString(16)}-${Math.floor(stats.mtimeMs).toString(16)}"`;
    const headers = {
      'Content-Type': contentType,
      'Cache-Control': cacheControlFor(filePath),
      ETag: etag,
      'Last-Modified': stats.mtime.toUTCString(),
      Vary: 'Accept-Encoding',
    };

    // Browser already has this exact version: answer "not modified" with no body.
    if (req.headers['if-none-match'] === etag) {
      res.writeHead(304, headers);
      res.end();
      return;
    }

    const gzip = /^(text\/|application\/(javascript|json)|image\/svg)/.test(contentType)
      && /\bgzip\b/.test(String(req.headers['accept-encoding'] || ''))
      && stats.size > 1024;
    if (gzip) headers['Content-Encoding'] = 'gzip';
    else headers['Content-Length'] = stats.size;
    res.writeHead(200, headers);

    if (req.method === 'HEAD') {
      res.end();
      return;
    }
    const stream = fs.createReadStream(filePath);
    if (gzip) stream.pipe(zlib.createGzip()).pipe(res);
    else stream.pipe(res);
  });
});

/**
 * Downloaded stock photos never change (their names come from their source),
 * so the browser can keep them for a year. Everything else is re-checked every
 * time (cheap 304s) so edits show up.
 */
function cacheControlFor(filePath) {
  const rel = path.relative(ROOT_DIR, filePath).split(path.sep).join('/');
  if (rel.startsWith('photo-cache/')) return 'public, max-age=31536000, immutable';
  return 'no-cache';
}

if (require.main === module) {
  server.listen(PORT, () => {
    console.log(`PictoPhrase running at http://localhost:${PORT}`);
    // Pre-download the deck's photos in the background.
    warmPhotoCache((msg) => console.log(msg)).catch(() => {});
  });
}

module.exports = {
  server,
  resolveSafePath,
  isAllowedGettyUrl,
  parseGettyOembedPayload,
  stockQueryFor,
  pickStockResult,
  cacheControlFor,
  photoForClient,
  fetchStockPhoto,
  warmPhotoCache,
  resolveGettyOembed,
  PHRASES_FILE,
  STOCK_CACHE_FILE,
  PHOTO_DIR,
};
