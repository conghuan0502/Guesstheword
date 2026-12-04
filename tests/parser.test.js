const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const PhraseParser = require('../parser.js');

test('parses current phrases.csv cleanly', () => {
  const csvPath = path.join(__dirname, '..', 'phrases.csv');
  const csvText = fs.readFileSync(csvPath, 'utf8');
  const entries = PhraseParser.parsePhraseFile(csvText, 'phrases.csv');

  assert.ok(entries.length >= 1);
  for (const entry of entries) {
    assert.ok(entry.phrase.length > 0);
    assert.ok(entry.pictures.length >= 1);
  }
});

test('extractGettySource and classifyPictureSource handle Getty URLs, IDs, and embed HTML', () => {
  assert.equal(
    PhraseParser.extractGettySource("<a class='gie-single' href='https://www.gettyimages.com/detail/120099975'>Embed</a><script>gie.widgets.load({items:'120099975'})</script>"),
    'https://gty.im/120099975'
  );
  assert.equal(
    PhraseParser.extractGettySource('//embed.gettyimages.com/embed/120099975?et=abc&sig=xyz'),
    'https://embed.gettyimages.com/embed/120099975?et=abc&sig=xyz'
  );

  assert.deepEqual(PhraseParser.classifyPictureSource('getty:120099975'), {
    type: 'getty-oembed',
    id: '120099975',
    targetUrl: 'https://gty.im/120099975',
  });
  assert.deepEqual(PhraseParser.classifyPictureSource('https://www.gettyimages.com/detail/photo/traffic-jam-royalty-free-image/120099975'), {
    type: 'getty-oembed',
    id: '120099975',
    targetUrl: 'https://www.gettyimages.com/detail/photo/traffic-jam-royalty-free-image/120099975',
  });
  assert.deepEqual(PhraseParser.classifyPictureSource('//embed.gettyimages.com/embed/120099975?sig=1'), {
    type: 'getty-iframe',
    id: '120099975',
    embedUrl: 'https://embed.gettyimages.com/embed/120099975?sig=1',
  });
  assert.deepEqual(PhraseParser.classifyPictureSource('images/clock.svg'), {
    type: 'image',
    src: 'images/clock.svg',
  });
});

test('parses quoted CSV fields with commas and escaped quotes', () => {
  const sample = [
    'phrase,pictures,hint,category,difficulty',
    '"Hello, world",images/break.svg|images/ice.svg,"Say ""hi"", warmly",Greeting,Medium',
  ].join('\n');

  const entries = PhraseParser.parseCsv(sample);
  assert.equal(entries.length, 1);
  assert.equal(entries[0].phrase, 'Hello, world');
  assert.deepEqual(entries[0].pictures, ['images/break.svg', 'images/ice.svg']);
  assert.equal(entries[0].hint, 'Say "hi", warmly');
  assert.equal(entries[0].category, 'Greeting');
  assert.equal(entries[0].difficulty, 'Medium');
});

test('parses pipe-delimited TXT file and ignores comments/blank lines', () => {
  const txtPath = path.join(__dirname, '..', 'phrases.sample.txt');
  const txtText = fs.readFileSync(txtPath, 'utf8');
  const entries = PhraseParser.parsePhraseFile(txtText, 'phrases.sample.txt');

  assert.equal(entries.length, 5);
  assert.equal(entries[0].phrase, 'Break the ice');
  assert.deepEqual(entries[0].pictures, ['photo:broken plate', 'photo:ice cubes']);
  assert.deepEqual(entries[0].words, ['break', 'ice']);
  assert.equal(entries[1].phrase, 'Piece of cake');
  assert.deepEqual(entries[1].pictures, ['photo:slice of cake']);
});

test('round-trips entries with toCsv and parseCsv', () => {
  const original = [
    {
      phrase: 'Time flies',
      pictures: ['images/clock.svg', 'images/wings.svg'],
      hint: 'Pass quickly, very fast',
      category: 'Idiom',
      difficulty: 'Easy',
    },
  ];
  const csv = PhraseParser.toCsv(original);
  const parsed = PhraseParser.parseCsv(csv);
  assert.equal(parsed.length, 1);
  assert.equal(parsed[0].phrase, 'Time flies');
  assert.deepEqual(parsed[0].pictures, ['images/clock.svg', 'images/wings.svg']);
  assert.equal(parsed[0].hint, 'Pass quickly, very fast');
});

test('checkGuess normalizes punctuation, casing, and detects close guesses', () => {
  assert.equal(PhraseParser.checkGuess('break the ice!', 'Break the ice').status, 'correct');
  assert.equal(PhraseParser.checkGuess('  PIECE   OF CAKE ', 'Piece of cake').status, 'correct');
  assert.equal(PhraseParser.checkGuess('brak the ice', 'Break the ice').status, 'close');
  assert.equal(PhraseParser.checkGuess('banana split', 'Break the ice').status, 'wrong');
  assert.equal(PhraseParser.checkGuess('   ', 'Break the ice').status, 'empty');
});

test('checkGuess ignores spaces and hyphens; parseCsv/toCsv keep the optional words column', () => {
  assert.equal(PhraseParser.checkGuess('barefooted', 'Bare-footed').status, 'correct');
  assert.equal(PhraseParser.checkGuess('well balanced', 'Well-balanced').status, 'correct');
  assert.equal(PhraseParser.checkGuess('brain storm', 'Brainstorm').status, 'correct');

  const csv = 'phrase,pictures,hint,category,difficulty,words\nBrainstorm,images/brain.svg|images/storm.svg,Ideas,Compound,Easy,brain|storm\n';
  const parsed = PhraseParser.parseCsv(csv);
  assert.deepEqual(parsed[0].words, ['brain', 'storm']);
  const again = PhraseParser.parseCsv(PhraseParser.toCsv(parsed));
  assert.deepEqual(again[0].words, ['brain', 'storm']);

  const noWords = PhraseParser.parseCsv('phrase,pictures\nBy heart,images/heart.svg\n');
  assert.deepEqual(noWords[0].words, ['']);
});
