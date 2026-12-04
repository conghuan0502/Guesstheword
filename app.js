(function () {
  'use strict';

  const {
    parsePhraseFile,
    classifyPictureSource,
    checkGuess,
    normalizePhrase,
  } = window.PhraseParser;

  const stockCache = new Map();

  const gettyResolveCache = new Map();

  const FALLBACK_SVG =
    'data:image/svg+xml;utf8,' +
    encodeURIComponent(
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 200">' +
        '<rect width="200" height="200" rx="20" fill="#f3ede3"/>' +
        '<text x="100" y="96" text-anchor="middle" font-family="sans-serif" font-size="36">🖼️</text>' +
        '<text x="100" y="130" text-anchor="middle" font-family="sans-serif" font-size="13" fill="#645e76">Photo unavailable</text>' +
      '</svg>'
    );

  const state = {
    allPhrases: [],
    deck: [],
    currentIndex: 0,
    score: 0,
    streak: 0,
    bestStreak: 0,
    difficulty: 'All',
    sourceName: 'phrases.csv',
    serverAvailable: false,
    roundResults: [],
    revealedIndices: new Set(),
    lockedIndices: new Set(),
    revealedWords: new Set(),
    wrongAttempts: 0,
    hintShown: false,
    roundFinished: false,
    pointsRemaining: 100,
  };

  // DOM references
  const el = {
    fileNotice: document.getElementById('fileNotice'),
    dropOverlay: document.getElementById('dropOverlay'),
    roundStat: document.getElementById('roundStat'),
    streakStat: document.getElementById('streakStat'),
    scoreStat: document.getElementById('scoreStat'),
    categoryBadge: document.getElementById('categoryBadge'),
    difficultyBadge: document.getElementById('difficultyBadge'),
    pointsTag: document.getElementById('pointsTag'),
    picturesStage: document.getElementById('picturesStage'),
    wordBlueprint: document.getElementById('wordBlueprint'),
    hintBox: document.getElementById('hintBox'),
    hintText: document.getElementById('hintText'),
    guessForm: document.getElementById('guessForm'),
    inputRow: document.getElementById('inputRow'),
    guessInput: document.getElementById('guessInput'),
    submitGuessBtn: document.getElementById('submitGuessBtn'),
    clearGuessBtn: document.getElementById('clearGuessBtn'),
    blueprintWrap: document.getElementById('blueprintWrap'),
    onscreenKb: document.getElementById('onscreenKb'),
    feedbackBanner: document.getElementById('feedbackBanner'),
    feedbackTitle: document.getElementById('feedbackTitle'),
    feedbackDetail: document.getElementById('feedbackDetail'),
    nextRoundBtn: document.getElementById('nextRoundBtn'),
    showHintBtn: document.getElementById('showHintBtn'),
    revealLetterBtn: document.getElementById('revealLetterBtn'),
    skipBtn: document.getElementById('skipBtn'),
    choicesBtn: document.getElementById('choicesBtn'),
    choicesBox: document.getElementById('choicesBox'),
    choicesGrid: document.getElementById('choicesGrid'),
    shuffleBtn: document.getElementById('shuffleBtn'),
    gameCard: document.getElementById('gameCard'),
    summaryCard: document.getElementById('summaryCard'),
    summarySubtitle: document.getElementById('summarySubtitle'),
    finalScore: document.getElementById('finalScore'),
    finalAccuracy: document.getElementById('finalAccuracy'),
    finalBestStreak: document.getElementById('finalBestStreak'),
    recapList: document.getElementById('recapList'),
    playAgainBtn: document.getElementById('playAgainBtn'),
    progressFill: document.getElementById('progressFill'),
    lightbox: document.getElementById('lightbox'),
    lightboxImg: document.getElementById('lightboxImg'),
    lightboxCredit: document.getElementById('lightboxCredit'),
    lightboxClose: document.getElementById('lightboxClose'),
    confettiLayer: document.getElementById('confettiLayer'),
  };

  const prefersReducedMotion =
    window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  function openLightbox(src, alt, credit, creditUrl, fullSrc) {
    el.lightboxImg.src = src;
    // Show the cached copy immediately, then swap in the full-size photo once it arrives.
    if (fullSrc && fullSrc !== src) {
      const full = new Image();
      full.onload = () => {
        if (!el.lightbox.classList.contains('hidden') && el.lightboxImg.getAttribute('src') === src) {
          el.lightboxImg.src = fullSrc;
        }
      };
      full.src = fullSrc;
    }
    el.lightboxImg.alt = alt || 'Enlarged picture clue';
    el.lightboxCredit.innerHTML = '';
    if (credit) {
      const link = document.createElement(creditUrl ? 'a' : 'span');
      link.textContent = credit;
      if (creditUrl) {
        link.href = creditUrl;
        link.target = '_blank';
        link.rel = 'noopener noreferrer';
      }
      el.lightboxCredit.appendChild(link);
    }
    el.lightboxCredit.classList.toggle('hidden', !credit);
    el.lightbox.classList.remove('hidden');
    el.lightboxClose.focus();
  }

  function closeLightbox() {
    el.lightbox.classList.add('hidden');
    el.lightboxImg.removeAttribute('src');
  }

  function bump(node) {
    node.classList.remove('bump');
    void node.offsetWidth;
    node.classList.add('bump');
  }

  function restartAnimation(node, className, duration) {
    node.classList.remove(className);
    void node.offsetWidth;
    node.classList.add(className);
    if (duration) setTimeout(() => node.classList.remove(className), duration);
  }

  // Smoothly counts a number element from its current value to `target`.
  function animateNumber(node, target, formatter) {
    const format = formatter || String;
    const start = Number(node.dataset.value || 0);
    node.dataset.value = String(target);
    if (prefersReducedMotion || start === target) {
      node.textContent = format(target);
      return;
    }
    const duration = 650;
    const t0 = performance.now();
    const step = (now) => {
      const p = Math.min(1, (now - t0) / duration);
      const eased = 1 - Math.pow(1 - p, 3);
      node.textContent = format(Math.round(start + (target - start) * eased));
      if (p < 1 && node.dataset.value === String(target)) requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
    // rAF pauses in background tabs; make sure the final value always lands.
    setTimeout(() => {
      if (node.dataset.value === String(target)) node.textContent = format(target);
    }, duration + 60);
  }

  function floatScore(text, isMinus) {
    if (prefersReducedMotion) return;
    const box = el.scoreStat.parentElement;
    const tag = document.createElement('span');
    tag.className = `score-float${isMinus ? ' minus' : ''}`;
    tag.textContent = text;
    box.appendChild(tag);
    setTimeout(() => tag.remove(), 1300);
  }

  function burstConfetti() {
    if (prefersReducedMotion) return;
    const colors = ['#ff6b4a', '#ffb300', '#0f766e', '#7e57c2', '#42a5f5', '#ec407a'];
    const shapes = ['', 'round', 'strip'];
    const frag = document.createDocumentFragment();
    for (let i = 0; i < 64; i += 1) {
      const piece = document.createElement('span');
      piece.className = `confetti ${shapes[i % shapes.length]}`;
      piece.style.left = `${50 + (Math.random() - 0.5) * 30}%`;
      piece.style.background = colors[i % colors.length];
      piece.style.setProperty('--dx', `${(Math.random() - 0.5) * 520}px`);
      piece.style.setProperty('--dy', `${-180 - Math.random() * 260}px`);
      piece.style.setProperty('--rot', `${Math.random() * 720 - 360}deg`);
      piece.style.animationDelay = `${Math.random() * 90}ms`;
      frag.appendChild(piece);
    }
    el.confettiLayer.appendChild(frag);
    setTimeout(() => { el.confettiLayer.innerHTML = ''; }, 1500);
  }

  function shuffleArray(items) {
    const arr = items.slice();
    for (let i = arr.length - 1; i > 0; i -= 1) {
      const j = Math.floor(Math.random() * (i + 1));
      [arr[i], arr[j]] = [arr[j], arr[i]];
    }
    return arr;
  }

  function showNotice(message) {
    if (!message) {
      el.fileNotice.classList.add('hidden');
      el.fileNotice.textContent = '';
      return;
    }
    el.fileNotice.textContent = message;
    el.fileNotice.classList.remove('hidden');
  }

  function buildDeck(shouldShuffle) {
    const filtered =
      state.difficulty === 'All'
        ? state.allPhrases
        : state.allPhrases.filter((item) => item.difficulty === state.difficulty);

    state.deck = shouldShuffle ? shuffleArray(filtered) : filtered.slice();
    state.currentIndex = 0;
    state.score = 0;
    state.streak = 0;
    state.bestStreak = 0;
    state.roundResults = [];

    if (state.deck.length === 0) {
      el.gameCard.classList.add('hidden');
      el.summaryCard.classList.add('hidden');
      showNotice(`No phrases match the "${state.difficulty}" difficulty filter. Try "All" or load a phrase file.`);
      updateStats();
      return;
    }

    showNotice('');
    el.summaryCard.classList.add('hidden');
    el.gameCard.classList.remove('hidden');
    loadRound();
  }

  function updateStats() {
    const total = state.deck.length;
    const currentDisplay = total === 0 ? 0 : Math.min(state.currentIndex + 1, total);
    el.roundStat.textContent = `${currentDisplay} / ${total}`;
    el.streakStat.textContent = `${state.streak} 🔥`;
    el.streakStat.parentElement.classList.toggle('on-fire', state.streak >= 2);
    animateNumber(el.scoreStat, state.score);
    const done = state.roundResults.length;
    el.progressFill.style.width = total === 0 ? '0%' : `${Math.round((done / total) * 100)}%`;
  }

  function currentPhraseObj() {
    return state.deck[state.currentIndex] || null;
  }

  // ---- Static hosting (e.g. GitHub Pages): no server, so read the stored
  // photo list (stock-cache.json) and pre-resolved Getty embeds instead. ----
  let staticIndex = null;

  function loadStaticIndex() {
    if (!staticIndex) {
      const getJson = (file) => fetch(file).then((r) => (r.ok ? r.json() : {})).catch(() => ({}));
      staticIndex = Promise.all([getJson('stock-cache.json'), getJson('getty-cache.json')])
        .then(([photos, getty]) => ({ photos, getty }));
    }
    return staticIndex;
  }

  // Same rules as the server: "photo:brown bear" -> "brown bear"; "images/bear.svg" -> "bear".
  function stockQueryFor(src) {
    const raw = String(src || '').trim();
    const photoMatch = raw.match(/^photo:(.+)$/i);
    if (photoMatch) return photoMatch[1].trim().slice(0, 100);
    return raw.replace(/^.*\//, '').replace(/\.[a-z0-9]+$/i, '').replace(/[-_]+/g, ' ').trim().slice(0, 100);
  }

  async function resolveGettyEmbed(targetUrl) {
    if (gettyResolveCache.has(targetUrl)) {
      return gettyResolveCache.get(targetUrl);
    }
    if (!state.serverAvailable) {
      const { getty } = await loadStaticIndex();
      if (!getty[targetUrl]) throw new Error('Getty embed not included in this build');
      gettyResolveCache.set(targetUrl, getty[targetUrl]);
      return getty[targetUrl];
    }
    const res = await fetch(`/api/getty-oembed?url=${encodeURIComponent(targetUrl)}`);
    if (!res.ok) {
      const errBody = await res.json().catch(() => ({}));
      throw new Error(errBody.error || `HTTP ${res.status}`);
    }
    const data = await res.json();
    gettyResolveCache.set(targetUrl, data);
    return data;
  }

  function mountGettyFrame(tile, embedUrl, thumbnailUrl, clueIndex) {
    tile.innerHTML = '';
    if (embedUrl) {
      const iframe = document.createElement('iframe');
      iframe.src = embedUrl;
      iframe.loading = 'lazy';
      iframe.setAttribute('scrolling', 'no');
      iframe.title = `Getty picture clue ${clueIndex + 1}`;
      const placeholder = document.createElement('div');
      placeholder.className = 'getty-loading shimmer';
      placeholder.textContent = 'Loading photo from Getty Images...';
      const reveal = () => iframe.classList.add('loaded');
      // Getty's widget paints a moment after the frame loads; some of its
      // tracking requests can stall the load event, so also reveal on a timer.
      iframe.addEventListener('load', () => setTimeout(reveal, 600));
      setTimeout(reveal, 3500);
      tile.append(placeholder, iframe);
      return;
    }
    const img = document.createElement('img');
    img.src = thumbnailUrl || FALLBACK_SVG;
    img.alt = `Picture clue ${clueIndex + 1}`;
    img.onerror = function () {
      this.onerror = null;
      this.src = FALLBACK_SVG;
    };
    tile.appendChild(img);
  }

  async function getStockPhoto(src) {
    if (stockCache.has(src)) return stockCache.get(src);
    if (!state.serverAvailable) {
      const staticJob = loadStaticIndex().then(({ photos }) => {
        const entry = photos[stockQueryFor(src)];
        if (!entry) throw new Error('Photo not included in this build');
        return { ...entry, thumbnail: entry.local || entry.thumbnail, remoteThumbnail: entry.thumbnail };
      });
      stockCache.set(src, staticJob);
      return staticJob;
    }
    const job = fetch(`/api/stock-photo?src=${encodeURIComponent(src)}`).then(async (res) => {
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        throw new Error(body.error || `HTTP ${res.status}`);
      }
      return res.json();
    });
    stockCache.set(src, job);
    job.catch(() => stockCache.delete(src));
    return job;
  }

  // ---- Preloading: fetch the next rounds' pictures while this one is played ----
  const preloaded = new Set();

  function preloadImage(url) {
    if (!url || preloaded.has(url)) return;
    preloaded.add(url);
    const img = new Image();
    img.decoding = 'async';
    img.src = url;
  }

  function preloadRound(offset) {
    const entry = state.deck[state.currentIndex + offset];
    if (!entry) return;
    entry.pictures.forEach((src) => {
      const kind = classifyPictureSource(src);
      if (kind.type !== 'image' && kind.type !== 'stock') return;
      if (!needsStockLookup(kind)) {
        preloadImage(kind.src);
        return;
      }
      getStockPhoto(kind.src)
        .then((photo) => preloadImage(photo.thumbnail || photo.url))
        .catch(() => {});
    });
  }

  function preloadUpcoming() {
    const run = () => {
      preloadRound(1);
      preloadRound(2);
    };
    // Let the current round's own pictures go first.
    if (window.requestIdleCallback) window.requestIdleCallback(run, { timeout: 1500 });
    else setTimeout(run, 700);
  }

  function buildCredit(photo) {
    const credit = document.createElement('a');
    credit.className = 'photo-credit';
    credit.href = photo.landingUrl || photo.licenseUrl || '#';
    credit.target = '_blank';
    credit.rel = 'noopener noreferrer';
    credit.textContent = `📷 ${photo.creator} · ${photo.license}`;
    credit.title = `Photo by ${photo.creator} (${photo.license}) via ${photo.provider}`;
    credit.addEventListener('click', (e) => e.stopPropagation());
    credit.addEventListener('keydown', (e) => e.stopPropagation());
    return credit;
  }

  // "photo:<search>" clues, and legacy images/*.svg entries, are looked up on
  // the server as stock photos. Any other image path/URL is shown as-is.
  function needsStockLookup(classified) {
    return classified.type === 'stock'
      || (classified.type === 'image' && (/^images\//i.test(classified.src) || /\.svg(?:[?#].*)?$/i.test(classified.src)));
  }

  function mountImageClue(tile, classified, index, renderToken) {
    const lookup = needsStockLookup(classified);
    const fallback = FALLBACK_SVG;

    const img = document.createElement('img');
    img.alt = `Picture clue ${index + 1}`;
    img.draggable = false;
    const useFallback = () => {
      img.onerror = null;
      img.src = fallback;
      tile.classList.remove('is-loading', 'is-photo');
      tile.querySelector('.photo-credit')?.remove();
      delete tile.dataset.full;
    };
    img.onerror = useFallback;
    tile.appendChild(img);

    tile.classList.add('is-loading', 'is-photo');
    img.onload = () => {
      tile.classList.remove('is-loading');
      img.classList.add('loaded');
    };
    const shimmer = document.createElement('div');
    shimmer.className = 'photo-shimmer';
    tile.appendChild(shimmer);

    if (!lookup) {
      img.src = classified.src;
    } else {
      getStockPhoto(classified.src)
        .then((photo) => {
          if (el.picturesStage.dataset.renderToken !== renderToken) return;
          // If the stored copy fails, try the original before giving up.
          if (photo.thumbnail && photo.url && photo.thumbnail !== photo.url) {
            img.onerror = () => {
              img.onerror = useFallback;
              img.src = photo.url;
            };
          }
          img.src = photo.thumbnail || photo.url;
          tile.dataset.full = photo.url || photo.thumbnail;
          tile.dataset.credit = `📷 ${photo.creator} · ${photo.license}`;
          tile.dataset.creditUrl = photo.landingUrl || '';
          tile.appendChild(buildCredit(photo));
        })
        .catch(() => {
          if (el.picturesStage.dataset.renderToken !== renderToken) return;
          useFallback();
          img.classList.add('loaded');
        });
    }

    tile.classList.add('is-zoomable');
    tile.tabIndex = 0;
    tile.setAttribute('role', 'button');
    tile.setAttribute('aria-label', `Enlarge picture clue ${index + 1}`);
    const zoom = () => {
      if (tile.classList.contains('is-loading')) return;
      openLightbox(img.src, img.alt, tile.dataset.credit, tile.dataset.creditUrl, tile.dataset.full);
    };
    tile.addEventListener('click', zoom);
    tile.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        zoom();
      }
    });
  }

  function renderPictures(pictures) {
    el.picturesStage.innerHTML = '';
    const renderRoundToken = `${state.currentIndex}-${Date.now()}`;
    el.picturesStage.dataset.renderToken = renderRoundToken;
    el.picturesStage.classList.toggle('single', pictures.length === 1);

    pictures.forEach((src, index) => {
      if (index > 0) {
        const plus = document.createElement('div');
        plus.className = 'plus-connector';
        plus.textContent = '+';
        plus.setAttribute('aria-hidden', 'true');
        plus.style.animationDelay = `${index * 110 - 40}ms, ${index * 110 + 600}ms`;
        el.picturesStage.appendChild(plus);
      }

      const classified = classifyPictureSource(src);
      const clue = document.createElement('figure');
      clue.className = 'clue';
      clue.style.animationDelay = `${index * 110}ms`;

      const number = document.createElement('span');
      number.className = 'clue-number';
      number.textContent = String(index + 1);
      number.setAttribute('aria-hidden', 'true');

      const tile = document.createElement('div');
      tile.className = 'picture-tile';
      clue.append(number, tile);

      if (classified.type === 'getty-iframe') {
        tile.classList.add('is-getty');
        mountGettyFrame(tile, classified.embedUrl, '', index);
      } else if (classified.type === 'getty-oembed') {
        tile.classList.add('is-getty');
        const loader = document.createElement('div');
        loader.className = 'getty-loading';
        loader.textContent = 'Loading Getty Images clue...';
        tile.appendChild(loader);

        resolveGettyEmbed(classified.targetUrl)
          .then((data) => {
            if (el.picturesStage.dataset.renderToken !== renderRoundToken) return;
            mountGettyFrame(tile, data.embedUrl, data.thumbnailUrl, index);
          })
          .catch(() => {
            if (el.picturesStage.dataset.renderToken !== renderRoundToken) return;
            loader.textContent = 'Could not load this Getty Images photo.';
          });
      } else {
        mountImageClue(tile, classified, index, renderRoundToken);
      }

      if (tile.classList.contains('is-getty')) clue.classList.add('is-getty');
      const label = clueLabel(currentPhraseObj(), index, classified);
      if (label) clue.appendChild(buildClueWord(label, index));
      el.picturesStage.appendChild(clue);
    });

    const equals = document.createElement('div');
    equals.className = 'plus-connector equals-connector';
    equals.textContent = '=';
    equals.setAttribute('aria-hidden', 'true');
    equals.style.animationDelay = `${pictures.length * 110 - 40}ms, ${pictures.length * 110 + 600}ms`;

    const mystery = document.createElement('div');
    mystery.className = 'mystery-tile';
    mystery.id = 'mysteryTile';
    mystery.style.animationDelay = `${pictures.length * 110}ms`;
    mystery.innerHTML = '<span class="mystery-mark">?</span>';
    el.picturesStage.append(equals, mystery);

    if (state.roundFinished) markMystery(state.lastSolved, false);
  }

  function markMystery(solved, animate) {
    const mystery = document.getElementById('mysteryTile');
    const entry = currentPhraseObj();
    if (!mystery || !entry) return;
    mystery.classList.toggle('no-anim', animate === false);
    mystery.classList.add(solved ? 'is-solved' : 'is-skipped');
    mystery.innerHTML = '';
    const icon = document.createElement('span');
    icon.className = 'mystery-icon';
    icon.textContent = solved ? '✓' : '✕';
    const text = document.createElement('span');
    text.className = 'mystery-answer';
    text.textContent = entry.phrase;
    mystery.append(icon, text);
  }

  // What a picture shows ("bear", "foot"...). Uses the CSV "words" column when present.
  function clueLabel(entry, index, classified) {
    const fromData = entry && Array.isArray(entry.words) ? (entry.words[index] || '').trim() : '';
    if (fromData) return fromData;
    if (classified.type === 'stock') return classified.query.replace(/#\d+$/, '');
    if (classified.type === 'image' && /^images\//i.test(classified.src)) {
      return classified.src.replace(/^.*\//, '').replace(/\.[a-z0-9]+$/i, '').replace(/[-_]+/g, ' ');
    }
    return '';
  }

  function buildClueWord(label, index) {
    const wrap = document.createElement('figcaption');
    wrap.className = 'clue-word';
    if (state.revealedWords.has(index) || state.roundFinished) {
      wrap.classList.add('is-shown');
      wrap.textContent = label;
      return wrap;
    }
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'clue-word-btn';
    btn.innerHTML = '🔍 What is it? <span class="cost">(-10)</span>';
    btn.setAttribute('aria-label', `Show what picture ${index + 1} is`);
    btn.addEventListener('click', () => {
      if (state.roundFinished) return;
      state.revealedWords.add(index);
      state.pointsRemaining = Math.max(25, state.pointsRemaining - 10);
      updatePointsTag(true);
      wrap.innerHTML = '';
      wrap.textContent = label;
      wrap.classList.add('is-shown', 'just-shown');
    });
    wrap.appendChild(btn);
    return wrap;
  }

  function revealAllClueWords() {
    document.querySelectorAll('.clue-word:not(.is-shown)').forEach((node) => {
      const idx = [...el.picturesStage.querySelectorAll('.clue')].indexOf(node.parentElement);
      const label = clueLabel(currentPhraseObj(), idx, classifyPictureSource(currentPhraseObj().pictures[idx]));
      node.innerHTML = '';
      node.textContent = label;
      node.classList.add('is-shown', 'just-shown');
    });
  }

  // Letters given away for free at the start of a round, based on difficulty.
  function starterIndices(phrase, difficulty) {
    const norm = phrase.trim().split(/\s+/).join(' ');
    const picks = new Set();
    for (let i = 0; i < norm.length; i += 1) {
      if (!/[a-zA-Z0-9]/.test(norm[i])) continue;
      const prev = i === 0 ? ' ' : norm[i - 1];
      const wordStart = prev === ' ';
      const partStart = wordStart || prev === '-';
      if (picks.size === 0 && difficulty === 'Hard') picks.add(i);
      else if (difficulty === 'Medium' && wordStart) picks.add(i);
      else if (difficulty !== 'Medium' && difficulty !== 'Hard' && partStart) picks.add(i);
    }
    return picks;
  }

  // Lock in (reveal) every answer word that appears in the guess.
  function lockMatchingWords(guess, phrase) {
    const norm = phrase.trim().split(/\s+/).join(' ');
    const guessWords = new Set(normalizePhrase(guess).split(' ').filter(Boolean));
    let matched = 0;
    let total = 0;
    let fresh = 0;
    const re = /[A-Za-z0-9]+/g;
    let m;
    while ((m = re.exec(norm)) !== null) {
      total += 1;
      if (!guessWords.has(m[0].toLowerCase())) continue;
      matched += 1;
      for (let i = m.index; i < m.index + m[0].length; i += 1) {
        if (!state.lockedIndices.has(i)) fresh += 1;
        state.revealedIndices.add(i);
        state.lockedIndices.add(i);
      }
    }
    return { matched, total, fresh };
  }

  function showChoices() {
    if (state.roundFinished || !el.choicesBox.classList.contains('hidden')) return;
    const entry = currentPhraseObj();
    if (!entry) return;
    const wordCount = (p) => p.trim().split(/\s+/).length;
    const others = shuffleArray(state.allPhrases.filter((p) => p.phrase !== entry.phrase));
    const sameShape = others.filter((p) => wordCount(p.phrase) === wordCount(entry.phrase));
    const pool = [...sameShape, ...others.filter((p) => !sameShape.includes(p))];
    const options = shuffleArray([entry.phrase, ...pool.slice(0, 3).map((p) => p.phrase)]);

    state.pointsRemaining = Math.max(25, state.pointsRemaining - 30);
    updatePointsTag(true);
    el.choicesBtn.disabled = true;
    el.choicesGrid.innerHTML = '';
    options.forEach((text, i) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'choice-btn';
      btn.style.animationDelay = `${i * 70}ms`;
      btn.textContent = text;
      btn.addEventListener('click', () => {
        if (state.roundFinished) return;
        if (text === entry.phrase) {
          btn.classList.add('right');
          solveRound(entry);
        } else {
          btn.classList.add('wrong');
          btn.disabled = true;
          restartAnimation(el.wordBlueprint, 'wrong', 550);
        }
      });
      el.choicesGrid.appendChild(btn);
    });
    el.choicesBox.classList.remove('hidden');
  }

  function solveRound(entry) {
    const earned = Math.max(25, state.pointsRemaining) + state.streak * 10;
    state.score += earned;
    state.streak += 1;
    state.bestStreak = Math.max(state.bestStreak, state.streak);
    finishRound(true);
    burstConfetti();
    floatScore(`+${earned}`);
    el.gameCard.classList.remove('card-enter');
    restartAnimation(el.gameCard, 'celebrate', 700);
    bump(el.scoreStat);
    if (state.streak > 1) bump(el.streakStat);
    setFeedback(
      'success',
      `Correct! "${entry.phrase}"`,
      `+${earned} points! Press Enter or click Next Phrase.`,
      true
    );
    el.nextRoundBtn.focus();
  }

  // ---------------------------------------------------------------
  // Letter-box typing model
  // Each alphanumeric character of the answer is a "slot" k. Slots whose
  // letter is already known (starter / revealed / locked) are fixed and
  // skipped while typing; the player only fills the rest.
  // ---------------------------------------------------------------
  const typing = {
    slots: [], // [{ g: index in normalized phrase, ch, word }]
    typed: [], // typed letter per slot ('' when empty)
    cursor: 0,
    lastTyped: -1,
    autoTimer: null,
  };

  function normalizedAnswer(phrase) {
    return phrase.trim().split(/\s+/).join(' ');
  }

  function resetTyping(phrase) {
    const norm = normalizedAnswer(phrase);
    typing.slots = [];
    let word = 0;
    for (let i = 0; i < norm.length; i += 1) {
      if (norm[i] === ' ' || norm[i] === '-') word += 1; // Space jumps across hyphens too
      if (/[a-zA-Z0-9]/.test(norm[i])) typing.slots.push({ g: i, ch: norm[i], word });
    }
    typing.typed = typing.slots.map(() => '');
    typing.lastTyped = -1;
    clearTimeout(typing.autoTimer);
    typing.cursor = firstEditable();
  }

  function isFixed(k) {
    return state.revealedIndices.has(typing.slots[k].g);
  }

  function stepEditable(from, dir) {
    for (let k = from + dir; k >= 0 && k < typing.slots.length; k += dir) {
      if (!isFixed(k)) return k;
    }
    return -1;
  }

  function firstEditable() {
    return stepEditable(-1, 1);
  }

  function firstEmptyEditable() {
    for (let k = 0; k < typing.slots.length; k += 1) {
      if (!isFixed(k) && !typing.typed[k]) return k;
    }
    return -1;
  }

  function emptyCount() {
    return typing.slots.filter((_, k) => !isFixed(k) && !typing.typed[k]).length;
  }

  function typedCount() {
    return typing.slots.filter((_, k) => !isFixed(k) && typing.typed[k]).length;
  }

  // The guess as a phrase string, mixing known letters and typed ones.
  function currentGuess(phrase) {
    const norm = normalizedAnswer(phrase);
    const byIndex = new Map(typing.slots.map((s, k) => [s.g, k]));
    let out = '';
    for (let i = 0; i < norm.length; i += 1) {
      if (!byIndex.has(i)) {
        out += norm[i];
        continue;
      }
      const k = byIndex.get(i);
      out += isFixed(k) ? typing.slots[k].ch : (typing.typed[k] || '');
    }
    return out;
  }

  function clearUnfixed() {
    typing.typed = typing.typed.map(() => '');
    typing.lastTyped = -1;
    typing.cursor = firstEditable();
  }

  function ensureCursor() {
    if (typing.cursor < 0 || typing.cursor >= typing.slots.length || isFixed(typing.cursor)) {
      const empty = firstEmptyEditable();
      typing.cursor = empty >= 0 ? empty : firstEditable();
    }
  }

  function typingActive() {
    return Boolean(currentPhraseObj()) && !state.roundFinished && !el.gameCard.classList.contains('hidden');
  }

  function afterTypingChange() {
    const entry = currentPhraseObj();
    renderBlueprint(entry.phrase);
    clearTimeout(typing.autoTimer);
    // Once every box is filled, check the answer automatically.
    if (emptyCount() === 0 && typedCount() > 0) {
      typing.autoTimer = setTimeout(() => {
        if (typingActive() && emptyCount() === 0) el.guessForm.requestSubmit();
      }, 380);
    }
  }

  function typeChar(c) {
    if (!typingActive()) return;
    ensureCursor();
    if (typing.cursor < 0) return;
    typing.typed[typing.cursor] = c.toUpperCase();
    typing.lastTyped = typing.cursor;
    const next = stepEditable(typing.cursor, 1);
    if (next >= 0) typing.cursor = next;
    afterTypingChange();
  }

  function backspace() {
    if (!typingActive()) return;
    ensureCursor();
    if (typing.cursor < 0) return;
    typing.lastTyped = -1;
    if (typing.typed[typing.cursor]) {
      typing.typed[typing.cursor] = '';
    } else {
      const prev = stepEditable(typing.cursor, -1);
      if (prev >= 0) {
        typing.typed[prev] = '';
        typing.cursor = prev;
      }
    }
    afterTypingChange();
  }

  function moveCursor(dir) {
    if (!typingActive()) return;
    const next = stepEditable(typing.cursor, dir);
    if (next >= 0) typing.cursor = next;
    typing.lastTyped = -1;
    renderBlueprint(currentPhraseObj().phrase);
  }

  function jumpToNextWord() {
    if (!typingActive() || typing.cursor < 0) return;
    const word = typing.slots[typing.cursor].word;
    for (let k = typing.cursor + 1; k < typing.slots.length; k += 1) {
      if (typing.slots[k].word > word && !isFixed(k)) {
        typing.cursor = k;
        break;
      }
    }
    typing.lastTyped = -1;
    renderBlueprint(currentPhraseObj().phrase);
  }

  function handleTypingKey(key) {
    if (key === 'Backspace') backspace();
    else if (key === 'Enter') el.guessForm.requestSubmit();
    else if (key === 'ArrowLeft') moveCursor(-1);
    else if (key === 'ArrowRight') moveCursor(1);
    else if (key === ' ') jumpToNextWord();
    else if (/^[a-zA-Z0-9]$/.test(key)) typeChar(key);
    else return false;
    return true;
  }

  function focusTyping() {
    if (!typingActive()) return;
    el.guessInput.focus({ preventScroll: true });
  }

  function renderBlueprint(phrase, opts) {
    const options = opts || {};
    el.wordBlueprint.classList.remove('intro');
    el.wordBlueprint.innerHTML = '';
    const words = phrase.trim().split(/\s+/);
    let charIndex = 0;
    let k = 0;

    words.forEach((word, wIdx) => {
      if (wIdx > 0) charIndex += 1; // account for space
      const wordGroup = document.createElement('div');
      wordGroup.className = 'word-group';

      for (let i = 0; i < word.length; i += 1) {
        const ch = word[i];
        const globalIdx = charIndex;
        charIndex += 1;

        const slot = document.createElement('div');
        if (!/[a-zA-Z0-9]/.test(ch)) {
          slot.className = 'letter-slot punct';
          slot.textContent = ch;
          wordGroup.appendChild(slot);
          continue;
        }

        const slotK = k;
        slot.style.setProperty('--i', String(slotK));
        if (state.roundFinished) {
          slot.className = 'letter-slot solved';
          slot.textContent = ch;
        } else if (state.revealedIndices.has(globalIdx)) {
          slot.className = 'letter-slot revealed';
          if (state.lockedIndices.has(globalIdx)) slot.classList.add('locked');
          if (options.justRevealed === globalIdx || (options.justLocked && state.lockedIndices.has(globalIdx))) {
            slot.classList.add('just-revealed');
          }
          slot.textContent = ch;
        } else {
          const value = typing.typed[slotK] || '';
          slot.className = value ? 'letter-slot typed editable' : 'letter-slot editable';
          if (value && slotK === typing.lastTyped) slot.classList.add('just-typed');
          if (options.missing && !value) slot.classList.add('missing');
          slot.textContent = value;
          if (slotK === typing.cursor) slot.classList.add('current');
          slot.addEventListener('mousedown', (e) => {
            e.preventDefault();
            typing.cursor = slotK;
            typing.lastTyped = -1;
            renderBlueprint(currentPhraseObj().phrase);
            focusTyping();
          });
        }
        k += 1;
        wordGroup.appendChild(slot);
      }

      el.wordBlueprint.appendChild(wordGroup);
    });
  }

  function updatePointsTag(dropped) {
    if (dropped) restartAnimation(el.pointsTag, 'drop', 550);
    const streakBonus = state.streak * 10;
    const totalPossible = state.pointsRemaining + streakBonus;
    el.pointsTag.textContent = streakBonus > 0
      ? `Worth ${state.pointsRemaining} + ${streakBonus} streak pts`
      : `Worth ${totalPossible} pts`;
  }

  function loadRound() {
    const entry = currentPhraseObj();
    if (!entry) {
      showSummary();
      return;
    }

    state.revealedIndices = starterIndices(entry.phrase, entry.difficulty);
    state.lockedIndices = new Set();
    state.revealedWords = new Set();
    state.wrongAttempts = 0;
    state.hintShown = false;
    state.roundFinished = false;
    state.pointsRemaining = 100;

    el.categoryBadge.textContent = entry.category || 'General';
    el.difficultyBadge.textContent = entry.difficulty || 'Easy';
    el.difficultyBadge.setAttribute('data-level', entry.difficulty || 'Easy');

    renderPictures(entry.pictures);
    resetTyping(entry.phrase);
    renderBlueprint(entry.phrase);
    preloadUpcoming();
    restartAnimation(el.wordBlueprint, 'intro', 1800);
    restartAnimation(el.gameCard, 'card-enter', 550);
    // Badges re-run their pop animation on each round.
    [el.categoryBadge, el.difficultyBadge].forEach((b) => {
      b.style.animation = 'none';
      void b.offsetWidth;
      b.style.animation = '';
    });
    updateStats();
    updatePointsTag();

    el.hintBox.classList.add('hidden');
    el.hintText.textContent = '';
    el.feedbackBanner.classList.add('hidden');
    el.nextRoundBtn.classList.add('hidden');

    el.guessInput.value = '';
    el.guessInput.disabled = false;
    el.clearGuessBtn.disabled = false;
    el.submitGuessBtn.disabled = false;
    el.showHintBtn.disabled = false;
    el.revealLetterBtn.disabled = false;
    el.skipBtn.disabled = false;
    el.choicesBtn.disabled = state.allPhrases.length < 2;
    el.choicesBox.classList.add('hidden');
    el.choicesGrid.innerHTML = '';
    [el.showHintBtn, el.choicesBtn].forEach((b) => b.classList.remove('nudge-help'));
    focusTyping();
  }

  function setFeedback(type, title, detail, showNext) {
    el.feedbackBanner.className = `feedback-banner ${type}`;
    el.feedbackTitle.textContent = title;
    el.feedbackDetail.textContent = detail;
    el.feedbackBanner.classList.remove('hidden');
    if (showNext) {
      el.nextRoundBtn.classList.remove('hidden');
    } else {
      el.nextRoundBtn.classList.add('hidden');
    }
  }

  function finishRound(solved) {
    const entry = currentPhraseObj();
    state.roundFinished = true;
    el.guessInput.disabled = true;
    el.clearGuessBtn.disabled = true;
    el.submitGuessBtn.disabled = true;
    clearTimeout(typing.autoTimer);
    el.showHintBtn.disabled = true;
    el.revealLetterBtn.disabled = true;
    el.skipBtn.disabled = true;
    el.choicesBtn.disabled = true;
    el.choicesGrid.querySelectorAll('.choice-btn').forEach((b) => {
      b.disabled = true;
      if (b.textContent === entry.phrase) b.classList.add('right');
    });
    [el.showHintBtn, el.choicesBtn].forEach((b) => b.classList.remove('nudge-help'));

    state.lastSolved = solved;
    renderBlueprint(entry.phrase);
    markMystery(solved, true);
    revealAllClueWords();
    state.roundResults.push({
      phrase: entry.phrase,
      solved,
    });
    updateStats();
  }

  function handleGuessSubmit(event) {
    event.preventDefault();
    if (state.roundFinished) {
      advanceRound();
      return;
    }

    const entry = currentPhraseObj();
    if (!entry) return;

    clearTimeout(typing.autoTimer);
    const missing = emptyCount();
    if (missing > 0) {
      // Point at the empty boxes instead of counting this as a wrong guess.
      setFeedback('close', 'Fill every box first', `${missing} box${missing === 1 ? '' : 'es'} still empty.`, false);
      typing.cursor = firstEmptyEditable();
      renderBlueprint(entry.phrase, { missing: true });
      focusTyping();
      return;
    }

    const guess = currentGuess(entry.phrase);
    const result = checkGuess(guess, entry.phrase);
    if (result.status === 'empty') return;

    if (result.status === 'correct') {
      solveRound(entry);
      return;
    }

    // Wrong or close guess
    state.wrongAttempts += 1;
    el.inputRow.classList.remove('shake');
    void el.inputRow.offsetWidth;
    el.inputRow.classList.add('shake');
    restartAnimation(el.wordBlueprint, 'wrong', 550);

    const lock = lockMatchingWords(guess, entry.phrase);
    const stuck = state.wrongAttempts >= 2
      ? ' Stuck? Try 🔍 What is it? under a picture, or 🎯 Choices.'
      : '';
    if (state.wrongAttempts >= 2) {
      [el.showHintBtn, el.choicesBtn].forEach((b) => {
        if (!b.disabled) b.classList.add('nudge-help');
      });
    }

    if (result.status === 'close') {
      // Keep the letters so a small typo can be fixed in place.
      setFeedback('close', 'Very close!', `Check your spelling — click a box to fix it.${stuck}`, false);
      typing.lastTyped = -1;
      ensureCursor();
      renderBlueprint(entry.phrase, { justLocked: lock.fresh > 0 });
      focusTyping();
      return;
    }

    const lockMsg = lock.matched > 0
      ? `You got ${lock.matched} of ${lock.total} word${lock.total === 1 ? '' : 's'} right — locked in green.`
      : 'Say each picture\'s name out loud and listen for the phrase.';
    setFeedback('error', lock.matched > 0 ? 'Getting there!' : 'Not quite!', `${lockMsg}${stuck}`, false);
    // Clear the boxes that weren't right; correct words stay locked in.
    clearUnfixed();
    renderBlueprint(entry.phrase, { justLocked: lock.fresh > 0 });
    focusTyping();
  }

  function revealHint() {
    if (state.roundFinished || state.hintShown) return;
    const entry = currentPhraseObj();
    if (!entry) return;

    state.hintShown = true;
    el.showHintBtn.disabled = true;
    if (entry.hint) {
      state.pointsRemaining = Math.max(25, state.pointsRemaining - 20);
      el.hintText.textContent = entry.hint;
    } else {
      el.hintText.textContent = 'No text hint saved for this phrase.';
    }
    el.hintBox.classList.remove('hidden');
    updatePointsTag(Boolean(entry.hint));
  }

  function revealOneLetter() {
    if (state.roundFinished) return;
    const entry = currentPhraseObj();
    if (!entry) return;

    const normalizedPhrase = entry.phrase.trim().split(/\s+/).join(' ');
    const hiddenIndices = [];
    for (let i = 0; i < normalizedPhrase.length; i += 1) {
      if (/[a-zA-Z0-9]/.test(normalizedPhrase[i]) && !state.revealedIndices.has(i)) {
        hiddenIndices.push(i);
      }
    }

    if (hiddenIndices.length === 0) {
      el.revealLetterBtn.disabled = true;
      return;
    }

    // Prefer boxes that are empty or typed wrong, so the reveal actually helps.
    const slotAt = new Map(typing.slots.map((sl, k) => [sl.g, k]));
    const helpful = hiddenIndices.filter((g) => {
      const k = slotAt.get(g);
      return (typing.typed[k] || '').toLowerCase() !== typing.slots[k].ch.toLowerCase();
    });
    const pool = helpful.length ? helpful : hiddenIndices;
    const pick = pool[Math.floor(Math.random() * pool.length)];
    state.revealedIndices.add(pick);
    state.pointsRemaining = Math.max(25, state.pointsRemaining - 15);
    ensureCursor();
    renderBlueprint(entry.phrase, { justRevealed: pick });
    focusTyping();
    updatePointsTag(true);

    if (hiddenIndices.length === 1) {
      el.revealLetterBtn.disabled = true;
    }
  }

  function skipRound() {
    if (state.roundFinished) return;
    const entry = currentPhraseObj();
    if (!entry) return;

    state.streak = 0;
    finishRound(false);
    setFeedback(
      'error',
      `Skipped — Answer: "${entry.phrase}"`,
      'Your streak reset to 0. Ready for the next one!',
      true
    );
    el.nextRoundBtn.focus();
  }

  let advancing = false;

  function advanceRound() {
    if (advancing) return;
    const go = () => {
      advancing = false;
      el.gameCard.classList.remove('card-exit');
      state.currentIndex += 1;
      if (state.currentIndex >= state.deck.length) {
        showSummary();
      } else {
        loadRound();
      }
    };
    if (prefersReducedMotion) {
      go();
      return;
    }
    advancing = true;
    el.gameCard.classList.remove('card-enter', 'celebrate');
    el.gameCard.classList.add('card-exit');
    setTimeout(go, 260);
  }

  function showSummary() {
    el.gameCard.classList.add('hidden');
    el.summaryCard.classList.remove('hidden');

    const total = state.roundResults.length;
    const solvedCount = state.roundResults.filter((r) => r.solved).length;
    const pct = total > 0 ? Math.round((solvedCount / total) * 100) : 0;

    el.finalScore.dataset.value = '0';
    el.finalScore.textContent = '0';
    setTimeout(() => animateNumber(el.finalScore, state.score), 400);
    el.finalAccuracy.textContent = `${solvedCount}/${total} (${pct}%)`;
    el.finalBestStreak.textContent = `${state.bestStreak} 🔥`;
    if (pct >= 50) setTimeout(burstConfetti, 350);
    el.summarySubtitle.textContent =
      pct === 100
        ? 'Perfect sweep! Every single picture phrase cracked.'
        : 'Review your round below or shuffle to play again.';

    el.recapList.innerHTML = '';
    state.roundResults.forEach((item, i) => {
      const li = document.createElement('li');
      li.className = 'recap-item';
      li.style.setProperty('--i', String(Math.min(i, 20)));

      const name = document.createElement('span');
      name.textContent = item.phrase;

      const badge = document.createElement('span');
      badge.className = `recap-status ${item.solved ? 'solved' : 'skipped'}`;
      badge.textContent = item.solved ? 'Solved' : 'Skipped';

      li.appendChild(name);
      li.appendChild(badge);
      el.recapList.appendChild(li);
    });
  }

  function applyLoadedText(text, filename) {
    const parsed = parsePhraseFile(text, filename);
    if (parsed.length === 0) {
      showNotice(`Could not find valid phrases in "${filename}". Check the CSV / TXT format in Phrase Book.`);
      return false;
    }
    state.allPhrases = parsed;
    state.sourceName = filename;
    buildDeck(true);
    return true;
  }

  async function initPhrases() {
    try {
      // On static hosting this 404s (or returns a page that isn't our JSON).
      const healthRes = await fetch('api/health', { cache: 'no-store' });
      const health = healthRes.ok ? await healthRes.json().catch(() => null) : null;
      state.serverAvailable = Boolean(health && health.ok);
    } catch (_) {
      state.serverAvailable = false;
    }

    try {
      const res = await fetch('phrases.csv', { cache: 'no-store' });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const text = await res.text();
      applyLoadedText(text, 'phrases.csv');
    } catch (err) {
      showNotice(
        'Could not auto-load phrases.csv. Run "npm start" and open http://localhost:3000, or drag & drop a phrases.csv file onto this page.'
      );
      el.gameCard.classList.add('hidden');
    }
  }

  function handleFileObject(file) {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = function (e) {
      applyLoadedText(String(e.target.result || ''), file.name);
    };
    reader.readAsText(file);
  }

  // Event listeners
  el.guessForm.addEventListener('submit', handleGuessSubmit);
  // Typing: a hidden input captures keys (and mobile/IME input); letters go into the boxes.
  el.guessInput.addEventListener('keydown', (e) => {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (['Backspace', 'ArrowLeft', 'ArrowRight', ' ', 'Enter'].includes(e.key)) {
      e.preventDefault();
      handleTypingKey(e.key);
    }
  });
  el.guessInput.addEventListener('input', (e) => {
    if (e.inputType === 'deleteContentBackward') backspace();
    // Phones and IMEs send text without key events, so handle spaces here too.
    String(el.guessInput.value || '')
      .split('')
      .forEach((c) => {
        if (c === ' ') jumpToNextWord();
        else if (/[a-zA-Z0-9]/.test(c)) typeChar(c);
      });
    el.guessInput.value = '';
  });
  el.guessInput.addEventListener('focus', () => el.blueprintWrap.classList.add('is-focused'));
  el.guessInput.addEventListener('blur', () => el.blueprintWrap.classList.remove('is-focused'));
  el.blueprintWrap.addEventListener('mousedown', (e) => {
    if (e.target === el.blueprintWrap || e.target === el.wordBlueprint) {
      e.preventDefault();
      focusTyping();
    }
  });
  el.clearGuessBtn.addEventListener('click', () => {
    if (!typingActive()) return;
    clearUnfixed();
    renderBlueprint(currentPhraseObj().phrase);
    focusTyping();
  });

  // On-screen keyboard (shown on touch screens instead of the phone's own keyboard)
  function buildOnscreenKeyboard() {
    const rows = [
      'QWERTYUIOP'.split(''),
      'ASDFGHJKL'.split(''),
      ['Enter', ...'ZXCVBNM'.split(''), 'Backspace'],
      [' '],
    ];
    const labels = { Enter: '✓', Backspace: '⌫', ' ': 'next word ␣' };
    rows.forEach((row) => {
      const rowEl = document.createElement('div');
      rowEl.className = 'kb-row';
      row.forEach((key) => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'kb-key';
        if (key.length > 1 || key === ' ') btn.classList.add('kb-wide');
        if (key === 'Enter') btn.classList.add('kb-enter');
        btn.dataset.key = key;
        btn.textContent = labels[key] || key;
        btn.setAttribute('aria-label', key === ' ' ? 'Next word' : key);
        btn.addEventListener('pointerdown', (e) => {
          e.preventDefault(); // keep focus where it is
          restartAnimation(btn, 'pressed', 160);
          handleTypingKey(key);
        });
        rowEl.appendChild(btn);
      });
      el.onscreenKb.appendChild(rowEl);
    });
  }
  buildOnscreenKeyboard();
  const coarsePointer = window.matchMedia && window.matchMedia('(pointer: coarse)');
  function syncInputMode() {
    // With the on-screen keyboard showing, stop the phone's keyboard from popping up.
    el.guessInput.setAttribute('inputmode', coarsePointer && coarsePointer.matches ? 'none' : 'text');
  }
  syncInputMode();
  if (coarsePointer && coarsePointer.addEventListener) coarsePointer.addEventListener('change', syncInputMode);

  // Typing anywhere on the page goes into the boxes (unless another field or dialog has focus).
  document.addEventListener('keydown', (e) => {
    if (e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey) return;
    if (document.activeElement === el.guessInput) return;
    if (!el.lightbox.classList.contains('hidden')) return;
    const tag = (document.activeElement && document.activeElement.tagName) || '';
    if (['INPUT', 'TEXTAREA', 'SELECT'].includes(tag)) return;
    if (!typingActive()) return;
    if (/^[a-zA-Z0-9]$/.test(e.key) || e.key === 'Backspace') {
      e.preventDefault();
      focusTyping();
      handleTypingKey(e.key);
    }
  });
  el.lightboxClose.addEventListener('click', closeLightbox);
  el.lightbox.addEventListener('click', (e) => {
    if (e.target === el.lightbox) closeLightbox();
  });
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    if (!el.lightbox.classList.contains('hidden')) closeLightbox();
  });
  el.nextRoundBtn.addEventListener('click', advanceRound);
  el.showHintBtn.addEventListener('click', revealHint);
  el.revealLetterBtn.addEventListener('click', revealOneLetter);
  el.skipBtn.addEventListener('click', skipRound);
  el.choicesBtn.addEventListener('click', showChoices);
  el.shuffleBtn.addEventListener('click', () => {
    restartAnimation(el.shuffleBtn, 'spinning', 600);
    buildDeck(true);
  });
  el.playAgainBtn.addEventListener('click', () => buildDeck(true));

  document.querySelectorAll('.chip[data-difficulty]').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('.chip[data-difficulty]').forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      state.difficulty = btn.getAttribute('data-difficulty');
      buildDeck(true);
    });
  });

  // Drag & drop support
  let dragDepth = 0;
  window.addEventListener('dragenter', (e) => {
    e.preventDefault();
    dragDepth += 1;
    el.dropOverlay.classList.add('visible');
  });
  window.addEventListener('dragleave', () => {
    dragDepth = Math.max(0, dragDepth - 1);
    if (dragDepth === 0) el.dropOverlay.classList.remove('visible');
  });
  window.addEventListener('dragover', (e) => e.preventDefault());
  window.addEventListener('drop', (e) => {
    e.preventDefault();
    dragDepth = 0;
    el.dropOverlay.classList.remove('visible');
    const file = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
    if (file) handleFileObject(file);
  });

  initPhrases();
})();
