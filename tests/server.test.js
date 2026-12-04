const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const { server, resolveSafePath, isAllowedGettyUrl, parseGettyOembedPayload } = require('../server.js');

test('isAllowedGettyUrl permits only Getty domains and parseGettyOembedPayload extracts embedUrl', () => {
  assert.equal(isAllowedGettyUrl('https://www.gettyimages.com/detail/120099975'), true);
  assert.equal(isAllowedGettyUrl('https://gty.im/120099975'), true);
  assert.equal(isAllowedGettyUrl('https://evil.example.com/gettyimages.com'), false);
  assert.equal(isAllowedGettyUrl('http://127.0.0.1:3000/api/health'), false);

  const parsed = parseGettyOembedPayload({
    width: 509,
    height: 339,
    thumbnail_url: 'https://media.gettyimages.com/id/120099975/photo/traffic-jam.jpg',
    title: 'Traffic Jam',
    html: "<script>gie.widgets.load({id:'6-MSX',sig:'bbVf=',items:'120099975',tld:'com'})</script>",
  });
  assert.equal(
    parsed.embedUrl,
    'https://embed.gettyimages.com/embed/120099975?et=6-MSX&tld=com&sig=bbVf%3D'
  );
});

test('resolveSafePath prevents directory traversal', () => {
  assert.equal(resolveSafePath('/../../Windows/System32/drivers/etc/hosts'), null);
  const safe = resolveSafePath('/phrases.csv');
  assert.equal(safe, path.resolve(__dirname, '..', 'phrases.csv'));
});

test('server serves index.html, phrases.csv, healthcheck, and validates POST /api/phrases', async () => {
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    const homeRes = await fetch(`${baseUrl}/`);
    assert.equal(homeRes.status, 200);
    assert.match(homeRes.headers.get('content-type'), /text\/html/);

    const healthRes = await fetch(`${baseUrl}/api/health`);
    assert.equal(healthRes.status, 200);
    assert.deepEqual(await healthRes.json(), { ok: true });

    const csvRes = await fetch(`${baseUrl}/phrases.csv`);
    assert.equal(csvRes.status, 200);
    const csvText = await csvRes.text();
    assert.match(csvText, /phrase,pictures,hint,category,difficulty/);

    const badGetty = await fetch(`${baseUrl}/api/getty-oembed?url=${encodeURIComponent('https://example.com/bad')}`);
    assert.equal(badGetty.status, 400);

    const badPost = await fetch(`${baseUrl}/api/phrases`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ phrase: '', pictures: [] }),
    });
    assert.equal(badPost.status, 400);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

test('stockQueryFor maps picture refs to search terms and pickStockResult ranks by relevance', () => {
  const { stockQueryFor, pickStockResult } = require('../server.js');
  assert.equal(stockQueryFor('photo:golden ticket'), 'golden ticket');
  assert.equal(stockQueryFor('photo:love heart#4'), 'love heart#4');
  assert.equal(stockQueryFor('images/tree-roots.svg'), 'tree roots', 'legacy illustration paths become searches');

  const data = {
    results: [
      { title: 'Concert night', tags: [], url: 'a.jpg', thumbnail: 'a-t', width: 800, height: 600, license: 'by', license_version: '2.0', creator: 'A' },
      { title: 'Tiny bear', tags: [{ name: 'bear' }], url: 'b.jpg', thumbnail: 'b-t', width: 100, height: 100, license: 'by', creator: 'B' },
      { title: 'Brown bear in grass', tags: [{ name: 'bear' }], url: 'c.jpg', thumbnail: 'c-t', width: 900, height: 700, license: 'cc0', creator: 'C' },
      { title: 'Bear', tags: [], url: 'd.jpg', thumbnail: 'd-t', width: 900, height: 700, mature: true, license: 'by', creator: 'D' },
    ],
  };
  const best = pickStockResult(data, 1, 'brown bear');
  assert.equal(best.url, 'c.jpg');
  assert.equal(best.license, 'CC0');
  assert.equal(pickStockResult(data, 2, 'brown bear').url, 'a.jpg');
  assert.equal(pickStockResult({ results: [] }, 1, 'x'), null);
});

test('static files send cache headers, answer 304 for unchanged files, and gzip text', async () => {
  const { cacheControlFor, photoForClient } = require('../server.js');
  const root = path.join(__dirname, '..');
  assert.match(cacheControlFor(path.join(root, 'photo-cache', 'abc.jpg')), /immutable/);
  assert.equal(cacheControlFor(path.join(root, 'app.js')), 'no-cache');
  assert.equal(photoForClient({ thumbnail: 'https://x/t', local: 'photo-cache/a.jpg' }).thumbnail, 'photo-cache/a.jpg');
  assert.equal(photoForClient({ thumbnail: 'https://x/t' }).thumbnail, 'https://x/t');

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const baseUrl = `http://127.0.0.1:${server.address().port}`;
  try {
    const first = await fetch(`${baseUrl}/app.js`, { headers: { 'Accept-Encoding': 'gzip' } });
    assert.equal(first.status, 200);
    assert.equal(first.headers.get('content-encoding'), 'gzip');
    assert.match(await first.text(), /PhraseParser/);
    const etag = first.headers.get('etag');
    assert.ok(etag);

    const again = await fetch(`${baseUrl}/app.js`, { headers: { 'If-None-Match': etag } });
    assert.equal(again.status, 304);

    const photoFile = fs.readdirSync(path.join(root, 'photo-cache'))[0];
    if (photoFile) {
      const photo = await fetch(`${baseUrl}/photo-cache/${photoFile}`);
      assert.equal(photo.status, 200);
      assert.match(photo.headers.get('cache-control'), /immutable/);
    }
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});
