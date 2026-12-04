(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.PhraseParser = factory();
  }
}(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  /**
   * Parse a single RFC-4180 style CSV line supporting quoted fields and "" escapes.
   */
  function parseCsvLine(line) {
    const fields = [];
    let current = '';
    let inQuotes = false;

    for (let i = 0; i < line.length; i += 1) {
      const ch = line[i];
      if (inQuotes) {
        if (ch === '"') {
          if (i + 1 < line.length && line[i + 1] === '"') {
            current += '"';
            i += 1;
          } else {
            inQuotes = false;
          }
        } else {
          current += ch;
        }
      } else if (ch === '"') {
        inQuotes = true;
      } else if (ch === ',') {
        fields.push(current.trim());
        current = '';
      } else {
        current += ch;
      }
    }
    fields.push(current.trim());
    return fields;
  }

  /**
   * Extract a clean Getty Images URL/token from a pasted embed snippet or URL.
   */
  function extractGettySource(input) {
    const raw = String(input || '').trim();
    if (!raw) return '';

    const iframeMatch = raw.match(/(?:https?:)?\/\/embed\.gettyimages\.com\/embed\/[^\s"'<>]+/i);
    if (iframeMatch) {
      return iframeMatch[0].startsWith('//') ? `https:${iframeMatch[0]}` : iframeMatch[0];
    }

    const itemsMatch = raw.match(/items\s*:\s*['"](\d+)['"]/i);
    if (itemsMatch) {
      return `https://gty.im/${itemsMatch[1]}`;
    }

    const detailMatch = raw.match(/https?:\/\/(?:www\.)?gettyimages\.[a-z.]+\/detail\/[^\s"'<>]+/i);
    if (detailMatch) {
      return detailMatch[0];
    }

    const shortMatch = raw.match(/https?:\/\/(?:www\.)?gty\.im\/(\d+)/i);
    if (shortMatch) {
      return `https://gty.im/${shortMatch[1]}`;
    }

    if (/^\d{5,}$/.test(raw)) {
      return `https://gty.im/${raw}`;
    }

    return raw;
  }

  /**
   * Classify a picture entry as a direct image, Getty iframe embed, or Getty oEmbed URL.
   */
  function classifyPictureSource(raw) {
    const src = String(raw || '').trim();
    if (!src) return { type: 'image', src: '' };

    const iframeMatch = src.match(/^(?:https?:)?\/\/embed\.gettyimages\.com\/embed\/(\d+)/i);
    if (iframeMatch) {
      return {
        type: 'getty-iframe',
        id: iframeMatch[1],
        embedUrl: src.startsWith('//') ? `https:${src}` : src,
      };
    }

    const photoMatch = src.match(/^photo:(.+)$/i);
    if (photoMatch) {
      return { type: 'stock', query: photoMatch[1].trim(), src };
    }

    const gettyTokenMatch = src.match(/^getty:(\d+)$/i);
    if (gettyTokenMatch) {
      return {
        type: 'getty-oembed',
        id: gettyTokenMatch[1],
        targetUrl: `https://gty.im/${gettyTokenMatch[1]}`,
      };
    }

    const shortMatch = src.match(/^https?:\/\/(?:www\.)?gty\.im\/(\d+)/i);
    if (shortMatch) {
      return {
        type: 'getty-oembed',
        id: shortMatch[1],
        targetUrl: `https://gty.im/${shortMatch[1]}`,
      };
    }

    const detailMatch = src.match(/^https?:\/\/(?:www\.)?gettyimages\.[a-z.]+\/detail\/(?:[^?#]+\/)?(\d+)(?:[?#].*)?$/i);
    if (detailMatch) {
      return {
        type: 'getty-oembed',
        id: detailMatch[1],
        targetUrl: src,
      };
    }

    const anyGettyDetail = src.match(/^https?:\/\/(?:www\.)?gettyimages\.[a-z.]+\/.*-(\d{5,})(?:[/?#].*)?$/i);
    if (anyGettyDetail) {
      return {
        type: 'getty-oembed',
        id: anyGettyDetail[1],
        targetUrl: `https://gty.im/${anyGettyDetail[1]}`,
      };
    }

    return { type: 'image', src };
  }

  /**
   * Split a picture-list cell into normalized image paths/URLs.
   */
  function parsePicturesField(raw) {
    if (!raw) return [];
    const trimmed = String(raw).trim();
    if (/gie-single|gie\.widgets\.load|<iframe/i.test(trimmed)) {
      const extracted = extractGettySource(trimmed);
      return extracted ? [extracted] : [];
    }
    return trimmed
      .split(/[|;,]/)
      .map((item) => item.trim())
      .filter(Boolean);
  }

  /**
   * Split the optional "words" cell (what each picture shows) into labels.
   */
  function parseWordsField(raw) {
    return String(raw || '')
      .split(/[|;]/)
      .map((w) => w.trim());
  }

  /**
   * Normalize difficulty label into Easy, Medium, or Hard.
   */
  function normalizeDifficulty(value) {
    const lower = (value || '').trim().toLowerCase();
    if (lower === 'hard') return 'Hard';
    if (lower === 'medium') return 'Medium';
    return 'Easy';
  }

  /**
   * Parse CSV text into phrase objects.
   */
  function parseCsv(text) {
    const lines = text
      .replace(/^\uFEFF/, '')
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter((l) => l && !l.startsWith('#'));

    if (lines.length === 0) return [];

    const firstRow = parseCsvLine(lines[0]).map((h) => h.toLowerCase());
    const hasHeader = firstRow.includes('phrase') && firstRow.includes('pictures');

    const colIndex = hasHeader
      ? {
          phrase: firstRow.indexOf('phrase'),
          pictures: firstRow.indexOf('pictures'),
          hint: firstRow.indexOf('hint'),
          category: firstRow.indexOf('category'),
          difficulty: firstRow.indexOf('difficulty'),
          words: firstRow.indexOf('words'),
        }
      : { phrase: 0, pictures: 1, hint: 2, category: 3, difficulty: 4, words: 5 };

    const startRow = hasHeader ? 1 : 0;
    const entries = [];

    for (let i = startRow; i < lines.length; i += 1) {
      const cols = parseCsvLine(lines[i]);
      const phrase = (cols[colIndex.phrase] || '').trim();
      const pictures = parsePicturesField(cols[colIndex.pictures] || '');
      if (!phrase || pictures.length === 0) continue;

      entries.push({
        id: entries.length + 1,
        phrase,
        pictures,
        hint: colIndex.hint >= 0 ? (cols[colIndex.hint] || '').trim() : '',
        category: (colIndex.category >= 0 ? cols[colIndex.category] : '') || 'General',
        difficulty: normalizeDifficulty(colIndex.difficulty >= 0 ? cols[colIndex.difficulty] : ''),
        words: parseWordsField(colIndex.words >= 0 ? cols[colIndex.words] : ''),
      });
    }

    return entries;
  }

  /**
   * Parse TXT text (tab-separated or pipe-separated) into phrase objects.
   * Format: phrase | pic1; pic2 | hint | category | difficulty
   */
  function parseTxt(text) {
    const lines = text
      .replace(/^\uFEFF/, '')
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter((l) => l && !l.startsWith('#'));

    const entries = [];
    for (const line of lines) {
      const delimiter = line.includes('\t') ? '\t' : '|';
      const cols = line.split(delimiter).map((c) => c.trim());

      // Skip optional header line
      if (
        entries.length === 0 &&
        cols[0] &&
        cols[0].toLowerCase() === 'phrase' &&
        cols[1] &&
        cols[1].toLowerCase().includes('pic')
      ) {
        continue;
      }

      const phrase = cols[0] || '';
      const pictures = parsePicturesField(cols[1] || '');
      if (!phrase || pictures.length === 0) continue;

      entries.push({
        id: entries.length + 1,
        phrase,
        pictures,
        hint: cols[2] || '',
        category: cols[3] || 'General',
        difficulty: normalizeDifficulty(cols[4] || ''),
        words: parseWordsField(cols[5] || ''),
      });
    }

    return entries;
  }

  /**
   * Auto-detect format by file extension or content and parse into phrase entries.
   */
  function parsePhraseFile(content, filename) {
    const text = (content || '').trim();
    if (!text) return [];

    const ext = (filename || '').toLowerCase();
    if (ext.endsWith('.txt')) {
      return parseTxt(text);
    }
    if (ext.endsWith('.csv')) {
      return parseCsv(text);
    }

    // Content heuristic: if first non-comment line uses tabs or pipes as column separators without commas
    const firstContentLine = text
      .replace(/^\uFEFF/, '')
      .split(/\r?\n/)
      .map((l) => l.trim())
      .find((l) => l && !l.startsWith('#'));

    if (firstContentLine && (firstContentLine.includes('\t') || (!firstContentLine.includes(',') && firstContentLine.includes('|')))) {
      return parseTxt(text);
    }

    return parseCsv(text);
  }

  /**
   * Serialize phrase entries back into clean CSV text.
   */
  function toCsv(entries) {
    const escapeCell = (val) => {
      const str = String(val || '');
      if (/[",\r\n]/.test(str)) {
        return `"${str.replace(/"/g, '""')}"`;
      }
      return str;
    };

    const header = 'phrase,pictures,hint,category,difficulty,words';
    const rows = entries.map((entry) =>
      [
        escapeCell(entry.phrase),
        escapeCell((entry.pictures || []).join('|')),
        escapeCell(entry.hint || ''),
        escapeCell(entry.category || 'General'),
        escapeCell(entry.difficulty || 'Easy'),
        escapeCell((entry.words || []).filter(Boolean).length ? entry.words.join('|') : ''),
      ].join(',')
    );

    return [header, ...rows].join('\n') + '\n';
  }

  /**
   * Normalize a phrase or guess for forgiving comparison (case-insensitive, punctuation-free).
   */
  function normalizePhrase(text) {
    return String(text || '')
      .toLowerCase()
      .replace(/['’]/g, '')
      .replace(/[^a-z0-9\s]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  /**
   * Compute Levenshtein edit distance between two strings to detect "close" guesses.
   */
  function levenshtein(a, b) {
    const m = a.length;
    const n = b.length;
    if (m === 0) return n;
    if (n === 0) return m;

    const dp = Array.from({ length: n + 1 }, (_, j) => j);
    for (let i = 1; i <= m; i += 1) {
      let prev = dp[0];
      dp[0] = i;
      for (let j = 1; j <= n; j += 1) {
        const temp = dp[j];
        if (a[i - 1] === b[j - 1]) {
          dp[j] = prev;
        } else {
          dp[j] = 1 + Math.min(prev, dp[j], dp[j - 1]);
        }
        prev = temp;
      }
    }
    return dp[n];
  }

  /**
   * Evaluate a player's guess against the target phrase.
   * Returns { status: 'correct' | 'close' | 'wrong', distance: number }.
   */
  function checkGuess(guess, target) {
    const normGuess = normalizePhrase(guess);
    const normTarget = normalizePhrase(target);
    if (!normGuess) {
      return { status: 'empty', distance: normTarget.length };
    }
    // "barefooted", "bare footed" and "bare-footed" are all the same answer.
    if (normGuess === normTarget || normGuess.replace(/\s/g, '') === normTarget.replace(/\s/g, '')) {
      return { status: 'correct', distance: 0 };
    }
    const distance = levenshtein(normGuess, normTarget);
    const threshold = normTarget.length <= 6 ? 1 : 2;
    if (distance <= threshold) {
      return { status: 'close', distance };
    }
    return { status: 'wrong', distance };
  }

  return {
    parseCsvLine,
    parsePicturesField,
    parseWordsField,
    extractGettySource,
    classifyPictureSource,
    parseCsv,
    parseTxt,
    parsePhraseFile,
    toCsv,
    normalizePhrase,
    levenshtein,
    checkGuess,
  };
}));
