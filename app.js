/* ============================================================
   Podcast Show Notes — app.js
   Vanilla JavaScript. No dependencies. No build step. No network
   calls except the optional AI-mode request the user triggers.

   Security model:
   - Every piece of user/derived text reaches the DOM via
     textContent (never innerHTML with user data) -> XSS-safe.
   - The API key lives only in a JS variable; it is sent solely as
     an Authorization header to the provider the user picked, and
     is persisted only if the user explicitly opts in.
   - Exports and autosave never contain the API key.
   ============================================================ */
(function () {
  'use strict';

  /* ---------------- constants ---------------- */

  var LS_STATE = 'psn_state_v1';
  var LS_KEY = 'psn_key_v1';
  var WPM = 150;                    // words per minute used for duration estimates
  var AI_TRUNCATE_CHARS = 24000;    // AI-mode transcript budget (visible note when hit)
  var LONG_WARN_WORDS = 5000;       // "very long transcript" warning threshold
  var AI_TIMEOUT_MS = 90000;

  var PROVIDERS = {
    groq: {
      label: 'Groq',
      url: 'https://api.groq.com/openai/v1/chat/completions',
      defaultModel: 'llama-3.1-8b-instant',
      docsHint: 'console.groq.com/docs/models',
      jsonMode: true
    },
    zai: {
      label: 'Z.ai',
      url: 'https://api.z.ai/api/paas/v4/chat/completions',
      defaultModel: 'glm-4.5-flash',
      docsHint: 'docs.z.ai',
      jsonMode: false
    }
  };

  var TONES = {
    friendly:      { label: 'friendly and conversational', cta: 'Give it a listen',        q: 'What did you take away from this one?' },
    professional:  { label: 'professional and polished',   cta: 'Listen to the full episode', q: 'How does this apply to your work?' },
    playful:       { label: 'playful and punchy',          cta: 'Go have a listen',         q: 'Which side of the debate are you on?' },
    inspirational: { label: 'inspiring and thoughtful',    cta: 'Take a listen when you can', q: 'What would you try first?' }
  };

  var STOPWORDS = (function () {
    var m = Object.create(null);
    ('a an the and or but if then than that this these those there here it its he she they them their his her we us our ' +
     'you your i me my am is are was were be been being do does did done doing have has had having will would can could ' +
     'should shall may might must not no yes so too very just really quite like also even still ever only own same such ' +
     'much many more most other another some any all both each few either neither one two three first second third last ' +
     'next now well yeah yep ok okay right sure hey hi hello welcome thanks thank please let lets going gonna wanna got ' +
     'get gets getting go goes gone come comes came make makes made take takes taken see sees seen look looks looking ' +
     'know knows knew think thinks thought want wanted wants need needs said say says saying gives feels tries uses means tell told ask asks asked talk ' +
     'talking talked thing things stuff lot bit way ways time times back out up down over under again because while when ' +
     'where what which who whom how why whether about after before during between through into onto from with without ' +
     'within along across behind beyond above below off on in at by for to of as per via episode podcast show listen ' +
     'today actually basically literally maybe probably definitely absolutely totally oh um uh er ah mean cuz cause ' +
     'every guy guys people person folks man woman everyone anyone someone something anything nothing everything little ' +
     'big new old good bad great best better worse worst different similar important interesting amazing incredible ' +
     'awesome nice cool fun hard easy simple possible impossible always never question answer point kind sort week year ' +
     'night morning end start part side home world life day days').split(' ').forEach(function (w) { m[w] = true; });
    return m;
  })();

  var DISCOURSE_WORDS = (function () {
    var m = Object.create(null);
    ('so well now and but or if first next then finally yes no okay ok meanwhile however therefore also besides because ' +
     'since while when what why how look listen wait hmm eh anyway again still yet thus hence moreover instead perhaps ' +
     'maybe sure fine great cool right wrong true false note btw').split(' ').forEach(function (w) { m[w] = true; });
    return m;
  })();

  var MARKER_RE = /^(so|okay|ok|well|now|alright|anyway|anyhow|let's|lets|next up|first|second|third|finally|moving on|speaking of|by the way|another thing|also|what about|but what|how about|let's talk|lets talk|let me ask|i want to talk|we're going to talk|before we wrap|to wrap up|last question|one more question|quick question|i'm curious|im curious|tell me|walk me through|today)\b/i;

  var STRONG_RE = /\b(i|we|my|me|mine|never|always|actually|honestly|believe|believed|secret|truth|nobody|everyone|problem|surprised|surprising|learned|lesson|harder|easier|money|dollars|pounds|percent|free|start|started|stop|stopped|change|changed|changed|enough|matters|wasted|survive|mistake)\b/i;
  var META_SENT_RE = /\b(welcome back|welcome to|thanks for listening|thanks for watching|that's it for this|see you next|today my guest|my guest today|on today's episode)\b/i;
  var NUMBER_RE = /\b\d/;

  var TITLE_SMALL = (function () {
    var m = Object.create(null);
    ('a an the and or but of to in on for with at by from as into about per via').split(' ').forEach(function (w) { m[w] = true; });
    return m;
  })();

  /* ---------------- built-in sample transcript (fictional) ---------------- */

  var SAMPLE_TRANSCRIPT = [
    '[SAMPLE TRANSCRIPT - fictional demo content that ships with Podcast Show Notes. Nothing here is real.]',
    '[Mic Check - Episode 42: "The Rooftop Harvest" - Host: Maya Chen - Guest: Dr. Sam Okafor, urban agriculture researcher]',
    '',
    '[00:00:04] MAYA: Welcome back to Mic Check, the show where we sit down with people who are quietly rebuilding how cities work. I\'m Maya Chen, and today my guest is Dr. Sam Okafor, an urban agriculture researcher who has spent the last decade mapping every serious rooftop farm he could find. Sam, welcome to the show.',
    '[00:00:38] SAM: Thanks, Maya. Happy to be here. And I\'ll say the thing I always say: a roof is the most wasted piece of real estate in any city. It rains on it, the sun bakes it, and nobody eats anything from it.',
    '[00:01:02] MAYA: Let\'s talk numbers first. When you survey a rooftop farm, how much food are we actually talking about?',
    '[00:01:24] SAM: A well-run 2,000 square foot rooftop produces around 8,000 pounds of vegetables a year. That\'s real food - salad greens, tomatoes, herbs - for roughly a hundred households, growing 60 feet above the street.',
    '[00:02:05] MAYA: What about water? My first thought is that rooftops must dry out fast.',
    '[00:02:28] SAM: They do, which is why the smart farms harvest rainwater. The good ones capture most of what falls on them and cut city water use by half compared with a ground-level garden the same size.',
    '[00:03:10] MAYA: Okay, let\'s talk money, because this is where most projects die. What does it cost to build one of these?',
    '[00:03:34] SAM: A basic build runs about 40 dollars per square foot, so call it 80,000 dollars for a mid-size roof. The honest answer is that almost nobody makes that back selling lettuce. The farms that survive combine a restaurant contract, a CSA, and city funding, because they are really selling three things: food, stormwater savings, and community space.',
    '[00:04:30] MAYA: Let\'s talk policy. You advise city councils. What should a city that wants this actually do?',
    '[00:04:55] SAM: Zoning is the big one. In most cities a rooftop farm is legally neither a farm nor a building, so it falls into a bureaucratic gap. Three cities fixed this with a simple rooftop-agriculture permit, and applications jumped within a year. Make the permit cheap, make it fast, and add a small stormwater credit, because every green roof saves the drainage system money.',
    '[00:05:50] MAYA: If someone listening wants to start small this weekend, what do you tell them?',
    '[00:06:12] SAM: Start with containers, not construction. Six buckets, one bag of soil, and dwarf tomatoes will teach you more in one season than any brochure. And join a community garden first, because the growers there will save you from every beginner mistake I made myself.',
    '[00:06:58] MAYA: Sam, this has been great. Where can people find your work?',
    '[00:07:18] SAM: My blog is Urban Soil Notes, and the city farm guide is free on my university page. Come say hi - I answer every email myself.',
    '[00:07:45] MAYA: That\'s it for this episode of Mic Check. If it made you look at your own roof differently, send it to a friend, and we\'ll see you next week.'
  ].join('\n');

  /* ---------------- tiny helpers ---------------- */

  function $(id) { return document.getElementById(id); }

  function el(tag, cls, text) {
    var n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text !== undefined && text !== null) n.textContent = String(text); // XSS-safe by construction
    return n;
  }

  function debounce(fn, ms) {
    var t = null;
    return function () {
      var args = arguments, self = this;
      if (t) clearTimeout(t);
      t = setTimeout(function () { fn.apply(self, args); }, ms);
    };
  }

  function fmtInt(n) { try { return Number(n).toLocaleString('en-US'); } catch (e) { return String(n); } }

  function setOf(arr) {
    var m = Object.create(null);
    for (var i = 0; i < arr.length; i++) m[arr[i]] = true;
    return m;
  }

  function countWords(s) {
    var m = String(s == null ? '' : s).trim().match(/\S+/g);
    return m ? m.length : 0;
  }

  function fmtTime(sec) {
    if (sec == null || !isFinite(sec)) return '';
    sec = Math.max(0, Math.round(sec));
    var h = Math.floor(sec / 3600);
    var m = Math.floor((sec % 3600) / 60);
    var s = sec % 60;
    var mm = h > 0 ? String(m).padStart(2, '0') : String(m);
    return (h > 0 ? h + ':' + mm : mm) + ':' + String(s).padStart(2, '0');
  }

  function titleCase(s) {
    return String(s || '').split(/\s+/).filter(Boolean).map(function (w, i) {
      var lower = w.toLowerCase();
      if (i > 0 && TITLE_SMALL[lower]) return lower;
      return w.charAt(0).toUpperCase() + w.slice(1);
    }).join(' ');
  }

  function clampStr(s, max) {
    s = String(s == null ? '' : s);
    if (s.length <= max) return s;
    var cut = s.slice(0, max);
    var sp = cut.lastIndexOf(' ');
    if (sp > max * 0.6) cut = cut.slice(0, sp);
    return cut.replace(/[\s,;:.\-]+$/, '') + '\u2026';
  }

  function slugify(s) {
    return String(s || 'episode').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'episode';
  }

  /* ---------------- timestamp parsing ---------------- */

  var TS_ONLY_RE = /^\s*\(?(\d{1,2}):(\d{2})(?::(\d{2}))?(?:[.,](\d{1,3}))?\)?\s*$/;

  function parseTs(s) {
    if (typeof s !== 'string') return null;
    var m = TS_ONLY_RE.exec(s);
    if (!m) return null;
    var h, mm, ss;
    if (m[3] != null) { h = parseInt(m[1], 10); mm = parseInt(m[2], 10); ss = parseInt(m[3], 10); }
    else { h = 0; mm = parseInt(m[1], 10); ss = parseInt(m[2], 10); }
    if (mm > 59 || ss > 59) return null;
    var ms = m[4] ? parseFloat('0.' + m[4]) : 0;
    return h * 3600 + mm * 60 + ss + ms;
  }

  var CUE_RE = /(\d{1,2}:\d{2}(?::\d{2})?(?:[.,]\d{1,3})?)\s*-->\s*(\d{1,2}:\d{2}(?::\d{2})?(?:[.,]\d{1,3})?)/;
  var LINE_TS_RE = /^\s*[\[(]?\s*(\d{1,2}:\d{2}(?::\d{2})?(?:[.,]\d{1,3})?)\s*[\])]?\s*[:\-]?\s*(.*)$/;

  /* ---------------- transcript parsing ---------------- */

  function parseTranscript(raw) {
    var text = String(raw == null ? '' : raw).replace(/\r\n?/g, '\n');
    var trimmed = text.trim();
    if (!trimmed) return { segments: [], hasTimestamps: false, format: 'empty' };

    if (trimmed.indexOf('-->') !== -1) {
      return { segments: parseCues(trimmed), hasTimestamps: true, format: /^WEBVTT/i.test(trimmed) ? 'vtt' : 'srt' };
    }
    var r = parseTimestampedLines(trimmed);
    if (r.ts >= 2) return { segments: r.list, hasTimestamps: true, format: 'timestamped-text' };
    return { segments: parsePlain(trimmed), hasTimestamps: false, format: 'plain-text' };
  }

  function parseCues(text) {
    var blocks = text.split(/\n{2,}/);
    var segs = [];
    for (var i = 0; i < blocks.length; i++) {
      var lines = blocks[i].split('\n').map(function (l) { return l.trim(); }).filter(Boolean);
      if (!lines.length) continue;
      var j = /^WEBVTT/i.test(lines[0]) ? 1 : 0;
      if (j >= lines.length) continue;
      var cueIdx = -1;
      for (var k = j; k < lines.length; k++) {
        if (lines[k].indexOf('-->') !== -1) { cueIdx = k; break; }
      }
      if (cueIdx === -1) continue; // WEBVTT header, NOTE, STYLE, REGION blocks all land here
      var m = CUE_RE.exec(lines[cueIdx]);
      if (!m) continue;
      var start = parseTs(m[1]);
      var end = parseTs(m[2]);
      var cueText = lines.slice(cueIdx + 1).join(' ')
        .replace(/<[^>]*>/g, ' ')   // strip VTT inline tags like <v Host> or <00:00.500>
        .replace(/\s+/g, ' ').trim();
      if (!cueText) continue;
      segs.push({ start: start, end: end, text: cueText });
    }
    segs.sort(function (a, b) {
      return (a.start == null ? 1e12 : a.start) - (b.start == null ? 1e12 : b.start);
    });
    return segs;
  }

  function parseTimestampedLines(text) {
    var lines = text.split('\n');
    var list = [], tsCount = 0, cur = null;
    for (var i = 0; i < lines.length; i++) {
      var line = lines[i].trim();
      if (!line) { cur = null; continue; }
      var m = LINE_TS_RE.exec(line);
      if (m && m[1]) {
        var start = parseTs(m[1]);
        var rest = String(m[2] || '').trim();
        if (line.charAt(0) === '[' && rest.charAt(rest.length - 1) === ']') {
          rest = rest.slice(0, -1).trim(); // e.g. "[00:00 Intro]"
        }
        if (start != null) {
          cur = { start: start, end: null, text: rest };
          list.push(cur);
          tsCount++;
          if (!rest) continue;
          continue;
        }
      }
      if (/^\[[^\]]*\]$/.test(line) || /^\([^()]*\)$/.test(line)) continue; // bracketed meta note, no timestamp
      if (cur) { cur.text = (cur.text ? cur.text + ' ' : '') + line; }
      else { cur = { start: null, end: null, text: line }; list.push(cur); }
    }
    list.forEach(function (s) { s.text = s.text.replace(/\s+/g, ' ').trim(); });
    return { list: list.filter(function (s) { return s.text; }), ts: tsCount };
  }

  function parsePlain(text) {
    var paras = text.split(/\n{2,}/).map(function (p) { return p.replace(/\s+/g, ' ').trim(); }).filter(Boolean);
    if (!paras.length) return [];
    return paras.map(function (p) { return { start: null, end: null, text: p }; });
  }

  /* ---------------- sentences & speakers ---------------- */

  var ABBREV_RE = /(^|\s)(Mr|Mrs|Ms|Dr|Prof|St|Sr|Jr|vs|etc|approx|Fig|e\.g|i\.e)\.$/i;

  function splitSentences(text) {
    var cleaned = String(text || '').replace(/\s+/g, ' ').trim();
    if (!cleaned) return [];
    var chars = cleaned.split('');
    var out = [], buf = '';
    for (var i = 0; i < chars.length; i++) {
      var c = chars[i];
      buf += c;
      if ((c === '.' || c === '!' || c === '?') && (i + 1 >= chars.length || /\s/.test(chars[i + 1]))) {
        if (c === '.' && ABBREV_RE.test(buf)) continue; // "Dr." etc. - keep going
        out.push(buf.trim());
        buf = '';
      }
    }
    if (buf.trim()) out.push(buf.trim());
    return out.filter(Boolean);
  }

  function detectSpeaker(sentence) {
    var m = /^([A-Z][A-Za-z0-9 .'\u2019\-]{0,28}):\s+(.+)$/.exec(sentence);
    if (!m) return null;
    var name = m[1].trim();
    if (name.length < 2 || name.length > 25) return null;
    if (DISCOURSE_WORDS[name.toLowerCase()]) return null;
    var rest = m[2];
    if (!rest || rest.length < 2) return null;
    return { name: name, prefixLen: sentence.length - rest.length };
  }

  function buildSentences(parsed) {
    var segs = parsed.segments;
    var out = [];
    for (var i = 0; i < segs.length; i++) {
      var seg = segs[i];
      var sents = splitSentences(seg.text);
      for (var j = 0; j < sents.length; j++) {
        var raw = sents[j];
        if (!raw) continue;
        var sp = detectSpeaker(raw);
        var clean = sp ? raw.slice(sp.prefixLen).trim() : raw.trim();
        if (!clean) continue;
        out.push({ text: clean, speaker: sp ? sp.name : '', time: seg.start, words: countWords(clean) });
      }
    }
    interpolateTimes(out);
    if (!out.length) return out;
    var anyKnown = false;
    for (i = 0; i < out.length; i++) { if (out[i].time != null) { anyKnown = true; break; } }
    if (!anyKnown) {
      var total = 0;
      for (i = 0; i < out.length; i++) total += Math.max(1, out[i].words);
      var dur = total / WPM * 60;
      var acc = 0;
      for (i = 0; i < out.length; i++) {
        out[i].time = dur * acc / total;
        acc += Math.max(1, out[i].words);
      }
    }
    return out;
  }

  function interpolateTimes(sents) {
    var n = sents.length, i;
    var cum = [0];
    for (i = 0; i < n; i++) cum.push(cum[i] + Math.max(1, sents[i].words));
    var knownIdx = [];
    for (i = 0; i < n; i++) if (sents[i].time != null) knownIdx.push(i);
    if (!knownIdx.length) return;
    var pi = -1;
    for (i = 0; i < n; i++) {
      if (sents[i].time != null) continue;
      while (pi + 1 < knownIdx.length && knownIdx[pi + 1] < i) pi++;
      var p = pi >= 0 ? knownIdx[pi] : -1;
      var q = (pi + 1 < knownIdx.length) ? knownIdx[pi + 1] : -1;
      if (p >= 0 && q >= 0) {
        var f = (cum[i] - cum[p]) / Math.max(1, cum[q] - cum[p]);
        sents[i].time = sents[p].time + f * (sents[q].time - sents[p].time);
      } else if (q >= 0) {
        sents[i].time = Math.max(0, sents[q].time - (cum[q] - cum[i]) * (60 / WPM));
      } else if (p >= 0) {
        sents[i].time = sents[p].time + (cum[i] - cum[p]) * (60 / WPM);
      }
    }
  }

  /* ---------------- vocabulary: keywords & phrases ---------------- */

  function tokenize(s) {
    return String(s || '').toLowerCase().replace(/[^a-z0-9'\u2019\s-]/g, ' ')
      .split(/\s+/).filter(function (w) { return w.replace(/['\u2019-]/g, '').length > 0; });
  }

  function hasLetters(w) { return /[a-z]/.test(w); }

  function collectSpeakerNames(parsed) {
    var names = Object.create(null);
    parsed.segments.forEach(function (seg) {
      splitSentences(seg.text).forEach(function (raw) {
        var sp = detectSpeaker(raw);
        if (sp) names[sp.name.toLowerCase()] = true;
      });
    });
    return names;
  }

  function buildVocab(sents, speakerNames) {
    speakerNames = speakerNames || Object.create(null);
    var wordFreq = Object.create(null);
    var wordMid = Object.create(null);
    var phraseFreq = Object.create(null);
    var phraseMid = Object.create(null);
    var n = sents.length;
    var lo = Math.floor(n * 0.15);
    var hi = Math.ceil(n * 0.85);

    function addPhrase(words, idx) {
      if (words.length < 2) return;
      for (var i = 0; i < words.length; i++) {
        var w = words[i];
        if (w.length < 3 || !hasLetters(w) || STOPWORDS[w] || speakerNames[w]) return;
      }
      if (STOPWORDS[words[0]] || STOPWORDS[words[words.length - 1]]) return;
      var nonStop = 0;
      for (i = 0; i < words.length; i++) if (!STOPWORDS[words[i]]) nonStop++;
      if (nonStop < 2) return;
      var key = words.join(' ');
      phraseFreq[key] = (phraseFreq[key] || 0) + 1;
      if (idx >= lo && idx <= hi) phraseMid[key] = (phraseMid[key] || 0) + 1;
    }

    for (var i = 0; i < n; i++) {
      var toks = sents[i].text.toLowerCase().match(/[a-z0-9'\u2019]+/g) || [];
      for (var j = 0; j < toks.length; j++) {
        var w = toks[j];
        if (w.length >= 3 && hasLetters(w) && !STOPWORDS[w] && !speakerNames[w]) {
          wordFreq[w] = (wordFreq[w] || 0) + 1;
          if (i >= lo && i <= hi) wordMid[w] = (wordMid[w] || 0) + 1;
        }
        if (j + 1 < toks.length) addPhrase([w, toks[j + 1]], i);
        if (j + 2 < toks.length) addPhrase([w, toks[j + 1], toks[j + 2]], i);
      }
    }

    var phrases = Object.keys(phraseFreq).map(function (key) {
      var ws = key.split(' ');
      var base = (phraseFreq[key] - 1) * (1 + 0.5 * (ws.length - 2));
      // Demote phrases that only ever appear in the intro/outro (show-name boilerplate).
      return { key: key, words: ws, freq: phraseFreq[key], score: base * (phraseMid[key] > 0 ? 1 : 0.45) };
    }).filter(function (p) { return p.freq >= 2; });

    phrases.sort(function (a, b) { return b.score - a.score || b.freq - a.freq; });

    // Prefer longer phrases over their contained shorter versions when equally frequent.
    var chosen = [];
    for (i = 0; i < phrases.length && chosen.length < 8; i++) {
      var p = phrases[i];
      var redundant = false;
      for (var k = 0; k < chosen.length; k++) {
        var c = chosen[k];
        if (c.key.indexOf(p.key) !== -1 && c.freq >= p.freq) { redundant = true; break; }
        if (p.key.indexOf(c.key) !== -1 && p.freq >= c.freq) { chosen.splice(k, 1); k--; }
      }
      if (!redundant) chosen.push(p);
    }

    var keywords = Object.keys(wordFreq).sort(function (a, b) {
      var ma = wordMid[a] > 0 ? 1 : 0, mb = wordMid[b] > 0 ? 1 : 0;
      return mb - ma || wordFreq[b] - wordFreq[a] || a.localeCompare(b);
    }).slice(0, 24);

    return { phrases: chosen, keywords: keywords, wordFreq: wordFreq, wordMid: wordMid };
  }

  /* ---------------- sentence scoring & diversity ---------------- */

  function wordSetOf(s) { return setOf(tokenize(s)); }

  function jaccard(a, b) {
    var inter = 0, union = 0, k;
    for (k in a) { union++; if (b[k]) inter++; }
    for (k in b) { if (!a[k]) union++; }
    return union ? inter / union : 0;
  }

  function pickDiverse(items, max, thresh) {
    thresh = thresh || 0.55;
    var kept = [];
    for (var i = 0; i < items.length && kept.length < max; i++) {
      var s = items[i];
      var set = wordSetOf(s.text);
      var ok = true;
      for (var j = 0; j < kept.length; j++) {
        if (jaccard(kept[j].set, set) >= thresh) { ok = false; break; }
      }
      if (ok) kept.push({ item: s, set: set });
    }
    return kept.map(function (k) { return k.item; });
  }

  function scoreSentences(sents, vocab) {
    var topKw = vocab.keywords.slice(0, 12);
    var maxFreq = (topKw.length && vocab.wordFreq[topKw[0]]) || 1;
    for (var i = 0; i < sents.length; i++) {
      var s = sents[i];
      if (s.words < 5) { s.scoreNote = -1; s.scoreQuote = -1; continue; }
      var uniq = setOf(tokenize(s.text));
      var cov = 0;
      for (var k = 0; k < topKw.length; k++) if (uniq[topKw[k]]) cov += (vocab.wordFreq[topKw[k]] / maxFreq);
      var lenScore = (s.words >= 8 && s.words <= 28) ? 1 : (s.words >= 6 && s.words <= 34 ? 0.55 : 0.2);
      var posBonus = i < sents.length * 0.25 ? 0.35 : 0;
      var numBonus = NUMBER_RE.test(s.text) ? 0.4 : 0;
      var isQ = /\?\s*$/.test(s.text);
      var metaPenalty = META_SENT_RE.test(s.text) ? 1.5 : 0;
      s.scoreNote = cov * 2 + lenScore + posBonus + numBonus - (isQ ? 0.6 : 0) - metaPenalty;
      var strong = (s.text.match(STRONG_RE) || []).length;
      s.scoreQuote = strong * 1.3 + numBonus + (isQ ? 0.3 : 0) + lenScore * 0.8 + (s.speaker ? 0.3 : 0);
    }
  }

  /* ---------------- chapters ---------------- */

  var TRIM_TRAILING = (function () {
    var m = Object.create(null);
    ('this that these those a an the to and or of for with is are was were it at in on from as but if then so').split(' ').forEach(function (w) { m[w] = true; });
    return m;
  })();

  function chapterFirstSentenceTitle(cs) {
    var first = cs[0];
    if (!first) return '';
    var t = first.text.trim().replace(/[.!?]+\s*$/, '');
    var words = t.split(/\s+/);
    if (words.length < 3) return '';
    // Prefer a clean clause cut at punctuation inside the first few words.
    var best = '';
    var upto = Math.min(8, words.length - 1);
    for (var i = 3; i <= upto; i++) {
      var cand = words.slice(0, i).join(' ');
      if (/[,;:]\s*$/.test(cand)) best = cand.replace(/[,;:]+\s*$/, '');
    }
    if (best) return clampStr(best, 52);
    if (words.length <= 9) return clampStr(t, 52);
    var cut = words.slice(0, 8);
    while (cut.length > 3 && TRIM_TRAILING[cut[cut.length - 1].toLowerCase()]) cut.pop();
    return clampStr(cut.join(' ').replace(/[,;:]+\s*$/, ''), 52);
  }

  function chapterMetaTitle(text, idx, total) {
    if (idx === 0 && /\bwelcome\b|introduce/i.test(text)) return 'Welcome & Introductions';
    if (idx === total - 1 && /that's it|thanks for (listening|watching)|see you (next|soon)|wrap up|outro/i.test(text)) {
      return 'Outro & Where to Find Us';
    }
    return '';
  }

  function topPhraseFor(cs, vocab, usedKeys) {
    var text = cs.map(function (s) { return s.text; }).join(' ').toLowerCase();
    for (var i = 0; i < vocab.phrases.length; i++) {
      var p = vocab.phrases[i];
      if (usedKeys[p.key]) continue;
      if (text.indexOf(p.key) !== -1) return p.key;
    }
    return '';
  }

  function topKeywordsFor(cs, vocab, n) {
    var local = Object.create(null);
    cs.forEach(function (s) {
      tokenize(s.text).forEach(function (w) {
        if (w.length >= 3 && hasLetters(w) && !STOPWORDS[w] && vocab.wordFreq[w]) local[w] = (local[w] || 0) + vocab.wordFreq[w];
      });
    });
    return Object.keys(local).sort(function (a, b) { return local[b] - local[a]; }).slice(0, n);
  }

  function buildChapters(sents, parsed, vocab) {
    var n = sents.length;
    if (!n) return [];
    var estMode = !parsed.hasTimestamps;

    var gaps = [];
    for (var i = 1; i < n; i++) {
      if (sents[i].time != null && sents[i - 1].time != null) {
        var g = sents[i].time - sents[i - 1].time;
        if (g > 0.05) gaps.push(g);
      }
    }
    gaps.sort(function (a, b) { return a - b; });
    var medianGap = gaps.length ? gaps[Math.floor(gaps.length / 2)] : 0;
    var pauseThreshold = Math.max(2.5, medianGap * 3);

    var breaks = [0];
    var sinceWords = sents[0].words;
    var chapterStartTime = sents[0].time;

    for (i = 1; i < n; i++) {
      var s = sents[i];
      var sinceSec = (s.time != null && chapterStartTime != null) ? s.time - chapterStartTime : null;
      var force = estMode ? sinceWords >= 400 : (sinceSec != null && sinceSec >= 360);
      var enough = estMode ? sinceWords >= 60 : (sinceWords >= 40 && (sinceSec == null || sinceSec >= 45));
      var pauseBefore = (i > 0 && s.time != null && sents[i - 1].time != null &&
        (s.time - sents[i - 1].time) > pauseThreshold && sinceWords >= 40);
      var markerStart = MARKER_RE.test(s.text);
      var questionStart = /\?\s*$/.test(s.text) && s.speaker;
      var isQuestionEnd = /\?\s*$/.test(s.text) && !s.speaker && s.words <= 16;

      if (!force && sinceWords < (estMode ? 60 : 40)) {
        sinceWords += s.words;
        continue;
      }
      if (force || enough && (markerStart || questionStart || isQuestionEnd) || pauseBefore || (enough && markerStart)) {
        breaks.push(i);
        sinceWords = s.words;
        chapterStartTime = s.time;
      } else {
        sinceWords += s.words;
      }
    }

    var usedKeys = Object.create(null);
    var chapters = [];
    for (i = 0; i < breaks.length; i++) {
      var startIdx = breaks[i];
      var endIdx = (i + 1 < breaks.length ? breaks[i + 1] : n) - 1;
      var cs = sents.slice(startIdx, endIdx + 1);
      var text = cs.map(function (s) { return s.text; }).join(' ');
      var words = 0;
      cs.forEach(function (s) { words += s.words; });
      var startSec = cs[0].time;
      var endSec = (i + 1 < breaks.length) ? sents[breaks[i + 1]].time
        : (startSec != null ? startSec + words / WPM * 60 : null);

      var title = chapterMetaTitle(text, i, breaks.length);
      if (!title) title = chapterFirstSentenceTitle(cs);
      if (!title) {
        var ph = topPhraseFor(cs, vocab, usedKeys);
        if (ph) { usedKeys[ph] = true; title = titleCase(ph); }
      }
      if (!title) {
        var kws = topKeywordsFor(cs, vocab, 2);
        title = kws.length ? titleCase(kws.join(' & ')) : clampStr(cs[0].text, 48);
      }

      chapters.push({
        startSec: startSec,
        endSec: endSec,
        title: title,
        label: fmtTime(startSec),
        endLabel: fmtTime(endSec),
        estimated: estMode
      });
    }
    return chapters;
  }

  /* ---------------- local (extractive) generation ---------------- */

  function buildTitles(vocab, fields) {
    var ph = vocab.phrases;
    var kw = vocab.keywords;
    var t1 = ph.length ? titleCase(ph[0].key)
      : (kw.length >= 2 ? titleCase(kw[0] + ' ' + kw[1])
      : (fields.title ? titleCase(fields.title) : 'Your Next Episode'));
    var t2 = ph.length > 1 ? titleCase(ph[1].key)
      : (kw.length >= 2 ? titleCase(kw[0] + ' & ' + kw[1]) : 'the Bigger Picture');
    var guest = (fields.guest || '').trim();
    var working = (fields.title || '').trim();
    var list = [];
    function push(s) {
      s = String(s || '').replace(/\s+/g, ' ').trim();
      if (s && list.indexOf(s) === -1) list.push(s);
    }
    if (guest) push(guest + ' on ' + t1);
    if (working) push(clampStr(working, 80));
    push('Rethinking ' + t1);
    push('Why ' + t1 + ' Matters');
    if (t2 && t2 !== t1) push('From ' + t1 + ' to ' + t2);
    push(t1 + ', Explained');
    push('The Truth About ' + t1);
    push(t1 + ': What Actually Works');
    if (guest) push('A Conversation with ' + guest + ' about ' + t1.toLowerCase());
    return list.slice(0, 5);
  }

  function buildSummary(sents, fields, vocab) {
    var guest = (fields.guest || '').trim();
    var t1 = vocab.phrases.length ? vocab.phrases[0].key : vocab.keywords.slice(0, 2).join(' ');
    var parts = [];
    if (guest) parts.push('A conversation with ' + guest + (t1 ? ' about ' + t1 : '') + '.');
    var ranked = sents.filter(function (s) { return s.scoreNote > 0; })
      .sort(function (a, b) { return b.scoreNote - a.scoreNote; });
    var chosen = pickDiverse(ranked, 2, 0.6);
    chosen.sort(function (a, b) { return sents.indexOf(a) - sents.indexOf(b); });
    var used = chosen.map(function (s) { return sents.indexOf(s); });
    chosen.forEach(function (s) { parts.push(clampStr(s.text, 200)); });
    var summary = parts.join(' ').replace(/\s+/g, ' ').trim();
    if (!summary) summary = sents.length ? clampStr(sents[0].text, 200) : '';
    return { text: clampStr(summary, 460), used: used };
  }

  function buildNotes(sents, summaryObj) {
    var usedSet = setOf(summaryObj.used);
    var ranked = [];
    for (var i = 0; i < sents.length; i++) {
      if (sents[i].scoreNote > 0 && usedSet[i] !== true) ranked.push(sents[i]);
    }
    ranked.sort(function (a, b) { return b.scoreNote - a.scoreNote; });
    var picked = pickDiverse(ranked, 7, 0.55);
    picked.sort(function (a, b) { return sents.indexOf(a) - sents.indexOf(b); });
    return picked.map(function (s) { return clampStr(s.text, 180); });
  }

  function buildQuotes(sents) {
    var ranked = sents.filter(function (s) {
      return s.words >= 6 && s.words <= 32 && s.scoreQuote > 0.5;
    }).sort(function (a, b) { return b.scoreQuote - a.scoreQuote; });
    var picked = pickDiverse(ranked, 3, 0.5);
    if (!picked.length) {
      var fallback = sents.filter(function (s) { return s.words >= 6 && s.words <= 32; });
      picked = fallback.slice(0, Math.min(3, fallback.length));
    }
    picked.sort(function (a, b) { return sents.indexOf(a) - sents.indexOf(b); });
    return picked.map(function (s) {
      return {
        text: clampStr(s.text, 220),
        speaker: s.speaker || '',
        time: s.time != null ? fmtTime(s.time) : ''
      };
    });
  }

  function buildHashtags(vocab) {
    var out = [];
    function add(words) {
      var tag = words.map(function (w) {
        return w.charAt(0).toUpperCase() + w.slice(1);
      }).join('').replace(/[^A-Za-z0-9]/g, '');
      if (tag.length < 4 || tag.length > 22) return;
      var full = '#' + tag;
      var dup = out.some(function (existing) {
        var a = existing.toLowerCase().slice(1), b = full.toLowerCase().slice(1);
        return a === b || a.indexOf(b) !== -1 || b.indexOf(a) !== -1;
      });
      if (!dup && out.length < 2) out.push(full);
    }
    vocab.phrases.slice(0, 4).forEach(function (p) { add(p.key.split(' ')); });
    vocab.keywords.slice(0, 12).forEach(function (k) { add([k]); });
    out.push('#Podcast');
    return out.slice(0, 3);
  }

  function pickTakeaway(notes, quotes) {
    if (!notes.length) return '';
    var qSets = quotes.map(function (q) { return wordSetOf(q.text); });
    for (var i = 0; i < notes.length; i++) {
      var s = wordSetOf(notes[i]);
      var dup = false;
      for (var j = 0; j < qSets.length; j++) {
        if (jaccard(qSets[j], s) >= 0.4) { dup = true; break; }
      }
      if (!dup) return notes[i];
    }
    return notes[0];
  }

  function enforce280(s) {
    if (s.length <= 280) return s;
    var parts = s.split('\n');
    // Keep hashtags and CTA; progressively trim the longest content line instead.
    while (s.length > 280) {
      var bi = -1, bl = 0;
      for (var i = 0; i < parts.length; i++) {
        if (parts[i].length > bl && parts[i].length > 40) { bl = parts[i].length; bi = i; }
      }
      if (bi === -1) break;
      var overflow = s.length - 277;
      parts[bi] = clampStr(parts[bi], Math.max(40, bl - overflow));
      s = parts.join('\n');
    }
    if (s.length > 280) s = clampStr(s, 277);
    return s;
  }

  function buildSocial(result, fields, vocab) {
    var tone = TONES[fields.tone] || TONES.friendly;
    var guest = (fields.guest || '').trim();
    var titleLine = result.titles[0] || (fields.title || 'New episode');
    var hashtags = buildHashtags(vocab);
    var q = result.quotes.length ? result.quotes[0] : null;
    var takeaway = pickTakeaway(result.notes, result.quotes) || result.summary;
    var withGuest = guest ? ' \u2014 with ' + guest : '';

    // X / Twitter (hard limit 280 chars)
    var xLines = [];
    if (q) {
      xLines.push('"' + clampStr(q.text, 120) + '"' + (q.speaker ? ' \u2014 ' + q.speaker : ''));
    } else {
      xLines.push('New episode: ' + titleLine);
    }
    xLines.push('');
    xLines.push(titleLine + withGuest);
    xLines.push(clampStr(takeaway, 120));
    xLines.push('');
    xLines.push(tone.cta + ': [episode link]');
    xLines.push(hashtags.join(' '));
    var x = enforce280(xLines.join('\n'));

    // LinkedIn
    var liLines = [titleLine + withGuest, '', clampStr(result.summary, 320), '', 'In this episode:'];
    result.notes.slice(0, 3).forEach(function (nline) { liLines.push('- ' + nline); });
    liLines = liLines.concat(['', tone.q, '', tone.cta + ': [link to your episode]', '', hashtags.join(' ')]);
    var linkedin = liLines.join('\n');

    // Instagram caption
    var igLines = [clampStr(q ? '"' + q.text + '"' : titleLine, 110), ''];
    igLines.push(clampStr(takeaway, 150), '');
    if (guest) igLines.push('Featuring ' + guest + '.', '');
    igLines.push('Full episode \u2014 link in bio.', '', hashtags.join(' '));
    var instagram = igLines.join('\n');

    // YouTube description block
    var ytLines = [titleLine, '', result.summary, ''];
    if (result.chapters.length) {
      ytLines.push('Chapters:');
      result.chapters.forEach(function (c) {
        ytLines.push(c.label + ' ' + c.title + (c.estimated ? ' (estimated)' : ''));
      });
      ytLines.push('');
    }
    if (guest) { ytLines.push('Guest: ' + guest, ''); }
    ytLines.push(hashtags.join(' '));
    var youtube = ytLines.join('\n');

    return { x: x, linkedin: linkedin, instagram: instagram, youtube: youtube };
  }

  function generateLocal(fields, parsed) {
    var sents = buildSentences(parsed);
    if (!sents.length) throw new Error('No usable sentences were found in this transcript.');
    var vocab = buildVocab(sents, collectSpeakerNames(parsed));
    scoreSentences(sents, vocab);
    var chapters = buildChapters(sents, parsed, vocab);
    var titles = buildTitles(vocab, fields);
    var summaryObj = buildSummary(sents, fields, vocab);
    var notes = buildNotes(sents, summaryObj);
    var quotes = buildQuotes(sents);
    var result = {
      mode: 'local',
      modeLabel: 'Free local mode (extractive \u2014 no AI, no network calls)',
      titles: titles,
      summary: summaryObj.text,
      chapters: chapters,
      notes: notes,
      quotes: quotes,
      social: null,
      estimatedTimes: !parsed.hasTimestamps,
      truncatedFrom: 0,
      generatedAt: new Date()
    };
    result.social = buildSocial(result, fields, vocab);
    return result;
  }

  /* ---------------- AI mode ---------------- */

  function truncateChars(s, max) {
    if (s.length <= max) return { text: s, truncated: false, original: s.length };
    var cut = s.slice(0, max);
    var sp = cut.lastIndexOf(' ');
    if (sp > max * 0.7) cut = cut.slice(0, sp);
    return { text: cut, truncated: true, original: s.length };
  }

  function buildAiMessages(fields, transcriptText, wasTruncated) {
    var tone = TONES[fields.tone] || TONES.friendly;
    var sys =
      'You are an expert podcast producer and show-notes writer. Reply with ONLY one valid JSON object ' +
      '(no markdown fences, no commentary) with exactly these keys: ' +
      '{"titles":[5 strings],"summary":"2-3 sentence episode summary","chapters":[{"time":"M:SS or H:MM:SS","title":"short chapter title"}],' +
      '"notes":[6-9 concise show-notes bullet strings],"quotes":[{"text":"near-verbatim line from the transcript","speaker":"","time":"M:SS or empty string"}],' +
      '"social":{"x":"a post of at most 280 characters","linkedin":"a LinkedIn post","instagram":"an Instagram caption","youtube":"a YouTube description block with a Chapters list"}}. ' +
      'Chapters must follow transcript order with real timestamps when present; if the transcript has no timestamps, distribute estimated positions evenly and still fill "time". ' +
      'Quotes must be verbatim or near-verbatim lines from the transcript. Write in a ' + tone.label + ' tone' +
      (fields.audience ? ' for an audience of ' + fields.audience : '') + '. No trailing commas.';
    var meta = [];
    if (fields.title) meta.push('Working title/topic: ' + fields.title);
    if (fields.guest) meta.push('Guest: ' + fields.guest);
    if (fields.audience) meta.push('Audience: ' + fields.audience);
    meta.push('Tone: ' + tone.label);
    if (wasTruncated) meta.push('NOTE: the transcript below was truncated to its first ' + AI_TRUNCATE_CHARS + ' characters.');
    var user = meta.join('\n') + '\n\nTRANSCRIPT:\n' + transcriptText;
    return [{ role: 'system', content: sys }, { role: 'user', content: user }];
  }

  var currentAbort = null;

  function callAi(providerKey, model, apiKey, messages) {
    var prov = PROVIDERS[providerKey];
    var body = { model: model, messages: messages, temperature: 0.7, max_tokens: 4096 };
    if (prov.jsonMode) body.response_format = { type: 'json_object' };
    var ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
    currentAbort = ctrl;
    var timer = ctrl ? setTimeout(function () { ctrl.abort(); }, AI_TIMEOUT_MS) : null;
    return fetch(prov.url, {
      method: 'POST',
      headers: { 'Authorization': 'Bearer ' + apiKey, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: ctrl ? ctrl.signal : undefined
    }).then(function (res) {
      if (timer) clearTimeout(timer);
      return res.text().then(function (txt) { return { ok: res.ok, status: res.status, text: txt }; });
    }).catch(function (err) {
      if (timer) clearTimeout(timer);
      throw err;
    });
  }

  function extractJsonText(content) {
    var s = String(content || '').replace(/```(?:json)?/gi, '').trim();
    var a = s.indexOf('{');
    var b = s.lastIndexOf('}');
    if (a === -1 || b === -1 || b <= a) return null;
    return s.slice(a, b + 1);
  }

  function normalizeAiResult(obj, provLabel, model) {
    var missing = [];
    if (!obj || typeof obj !== 'object') missing.push('the JSON object itself');
    var titles = (obj && Array.isArray(obj.titles)) ? obj.titles
      .filter(function (t) { return typeof t === 'string' && t.trim(); })
      .map(function (t) { return t.trim(); }).slice(0, 5) : [];
    if (titles.length < 3) missing.push('titles (need at least 3)');
    var summary = (obj && typeof obj.summary === 'string') ? obj.summary.trim() : '';
    if (!summary) missing.push('summary');

    var chapters = [];
    if (obj && Array.isArray(obj.chapters)) {
      obj.chapters.forEach(function (c) {
        if (!c || typeof c !== 'object') return;
        var t = typeof c.title === 'string' ? c.title.trim() : '';
        if (!t) return;
        var sec = parseTs(String(c.time == null ? '' : c.time).trim().replace(/^\u2248\s*/, ''));
        chapters.push({ startSec: sec, endSec: null, title: t, label: sec != null ? fmtTime(sec) : '', endLabel: '', estimated: sec == null });
      });
    }
    if (!chapters.length) missing.push('chapters');

    var notes = (obj && Array.isArray(obj.notes)) ? obj.notes
      .filter(function (x) { return typeof x === 'string' && x.trim(); })
      .map(function (x) { return clampStr(x.trim(), 300); }) : [];
    if (notes.length < 3) missing.push('show-notes bullets (need at least 3)');

    var quotes = [];
    if (obj && Array.isArray(obj.quotes)) {
      obj.quotes.forEach(function (qq) {
        if (!qq || typeof qq !== 'object') return;
        var text = typeof qq.text === 'string' ? qq.text.trim() : '';
        if (!text) return;
        var sec = parseTs(String(qq.time == null ? '' : qq.time).trim());
        quotes.push({ text: clampStr(text, 300), speaker: typeof qq.speaker === 'string' ? qq.speaker.trim() : '', time: sec != null ? fmtTime(sec) : '' });
      });
    }
    if (!quotes.length) missing.push('quotable moments (need at least 1)');

    var social = (obj && obj.social && typeof obj.social === 'object') ? obj.social : null;
    if (!social) missing.push('social posts');

    if (missing.length) {
      var e = new Error('AI_VALIDATION');
      e.missing = missing;
      throw e;
    }

    return {
      mode: 'ai',
      modeLabel: 'AI mode \u2014 ' + model + ' via ' + provLabel,
      titles: titles,
      summary: summary,
      chapters: chapters,
      notes: notes.slice(0, 9),
      quotes: quotes.slice(0, 4),
      social: {
        x: typeof social.x === 'string' ? social.x : '',
        linkedin: typeof social.linkedin === 'string' ? social.linkedin : '',
        instagram: typeof social.instagram === 'string' ? social.instagram : '',
        youtube: typeof social.youtube === 'string' ? social.youtube : ''
      },
      estimatedTimes: chapters.every(function (c) { return c.estimated; }),
      truncatedFrom: 0,
      generatedAt: new Date()
    };
  }

  function friendlyAiError(err, providerKey, model) {
    var prov = PROVIDERS[providerKey];
    if (err && err.name === 'AbortError') {
      return {
        title: 'Request timed out or was cancelled',
        detail: 'No complete response arrived within ' + Math.round(AI_TIMEOUT_MS / 1000) + ' seconds. Free models can be slow with long transcripts.',
        hint: 'Try again, or run local mode first \u2014 your previous results stay on screen either way.'
      };
    }
    if (err instanceof TypeError) {
      return {
        title: 'Could not reach ' + prov.label,
        detail: 'The browser could not complete the request \u2014 usually a network issue, an ad-blocker/extension, or CORS blocking the call. Nothing was sent anywhere except the attempt to ' + prov.label + ' itself.',
        hint: 'Check your connection, disable blockers for this page, and confirm ' + prov.url + ' is reachable.'
      };
    }
    var status = err && err.status;
    if (status === 401 || status === 403) {
      return {
        title: 'Your key was rejected (HTTP ' + status + ')',
        detail: prov.label + ' did not accept the key. Double-check that you copied the full key for the right account and that it is active.',
        hint: 'Your key is only ever sent to ' + prov.label + ' from this browser \u2014 it is not stored unless you ticked "remember".'
      };
    }
    if (status === 429) {
      return {
        title: 'Rate limited (HTTP 429)',
        detail: prov.label + ' refused the request for now. Free tiers have quotas that change often \u2014 check your provider\u2019s current free limits.',
        hint: 'Wait a little and retry, or try a smaller/faster model.'
      };
    }
    if (status === 404) {
      return {
        title: 'Model not found (HTTP 404)',
        detail: '"' + model + '" was not accepted by ' + prov.label + '. Model names change \u2014 check the provider\u2019s current model list (' + prov.docsHint + ') and edit the model field.',
        hint: 'The model field is free-text on purpose so you can paste any current model ID.'
      };
    }
    if (status === 400) {
      return {
        title: 'Bad request (HTTP 400)',
        detail: 'The provider rejected the request \u2014 often an unknown model name or a request that is too large. Provider said: ' + clampStr(String(err.body || ''), 160),
        hint: 'Check the model name first, then try a shorter transcript.'
      };
    }
    if (status) {
      return {
        title: 'Provider error (HTTP ' + status + ')',
        detail: clampStr(String(err.body || ''), 200) || 'The provider returned an error without a readable body.',
        hint: 'This is on the provider side \u2014 your key was in the Authorization header only.'
      };
    }
    if (err && err.message === 'BAD_ENVELOPE') {
      return {
        title: 'Unexpected reply from ' + prov.label,
        detail: 'The endpoint responded, but not with the expected JSON envelope. This usually means the model name or endpoint is wrong.',
        hint: 'Check the model name and provider, then retry.'
      };
    }
    if (err && err.message === 'NO_JSON') {
      return {
        title: 'The model did not return valid JSON',
        detail: 'The reply arrived but no JSON object could be found in it.',
        hint: 'Retry once \u2014 free models occasionally ramble. If it keeps happening, switch models.'
      };
    }
    if (err && err.message === 'AI_VALIDATION') {
      return {
        title: 'The model reply was incomplete',
        detail: 'Missing or unusable sections: ' + err.missing.join(', ') + '.',
        hint: 'Free models sometimes skip fields. Retry, or pick a different model \u2014 your previous results are still on screen.'
      };
    }
    return {
      title: 'Something went wrong in AI mode',
      detail: clampStr(String(err && err.message || err), 200),
      hint: 'Your local-mode results (if any) are unaffected \u2014 nothing left your browser except this one request.'
    };
  }

  /* ---------------- markdown ---------------- */

  function buildMarkdown(result, fields) {
    if (!result) return '';
    var L = [];
    L.push('# ' + (result.titles[0] || 'Episode show notes'));
    L.push('');
    L.push('> Generated with Podcast Show Notes \u2014 ' + result.modeLabel +
      (result.generatedAt ? ' \u2014 ' + result.generatedAt.toISOString().slice(0, 10) : '') +
      (result.estimatedTimes ? ' \u2014 chapter positions are estimates' : ''));
    L.push('');
    if (fields.title) L.push('**Working title/topic:** ' + fields.title);
    if (fields.guest) L.push('**Guest:** ' + fields.guest);
    if (fields.audience) L.push('**Audience:** ' + fields.audience);
    if (fields.title || fields.guest || fields.audience) L.push('');
    if (result.truncatedFrom) L.push('_Note: AI mode saw only the first ' + fmtInt(result.truncatedFrom) + ' characters of the transcript._');

    L.push('## Episode summary', '', result.summary, '');
    L.push('## Title options', '');
    result.titles.forEach(function (t, i) { L.push((i + 1) + '. ' + t); });
    L.push('');
    L.push('## Chapters', '');
    if (result.chapters.length) {
      result.chapters.forEach(function (c) {
        L.push('- **' + (c.label || '\u2014') + (c.estimated ? ' (est.)' : '') + '** \u2014 ' + c.title);
      });
    } else {
      L.push('- (no chapters available)');
    }
    L.push('');
    L.push('## Show notes', '');
    result.notes.forEach(function (n) { L.push('- ' + n); });
    L.push('');
    L.push('## Quotable moments', '');
    if (result.quotes.length) {
      result.quotes.forEach(function (q) {
        L.push('- "' + q.text + '"' + (q.speaker ? ' \u2014 ' + q.speaker : '') + (q.time ? ' (' + q.time + ')' : ''));
      });
    } else {
      L.push('- (no strong quotes found)');
    }
    L.push('');
    L.push('## Social copy', '');
    L.push('### X (Twitter)', '', result.social.x, '');
    L.push('### LinkedIn', '', result.social.linkedin, '');
    L.push('### Instagram', '', result.social.instagram, '');
    L.push('### YouTube description', '', result.social.youtube, '');
    return L.join('\n').replace(/\n{3,}/g, '\n\n').trim() + '\n';
  }

  /* ---------------- UI state ---------------- */

  var E = {};
  var currentResult = null;
  var currentFields = null;

  function getMode() {
    var r = document.querySelector('input[name="mode"]:checked');
    return r ? r.value : 'local';
  }

  function getFields() {
    return {
      title: E.epTitle.value.trim(),
      guest: E.guest.value.trim(),
      audience: E.audience.value.trim(),
      tone: E.tone.value
    };
  }

  function setStatus(msg, isError) {
    E.status.textContent = msg || '';
    E.status.className = 'status' + (isError ? ' is-error' : '');
  }

  function toast(msg) {
    E.toast.textContent = msg;
    E.toast.classList.remove('hidden');
    clearTimeout(toast._t);
    toast._t = setTimeout(function () { E.toast.classList.add('hidden'); }, 2200);
  }

  function showLoading(text) {
    E.loadingText.textContent = text || 'Working\u2026';
    E.loading.classList.remove('hidden');
    E.empty.classList.add('hidden');
    E.cancelBtn.classList.toggle('hidden', getMode() !== 'ai');
    E.generateBtn.disabled = true;
  }

  function hideLoading() {
    E.loading.classList.add('hidden');
    E.generateBtn.disabled = false;
    if (!currentResult) E.empty.classList.remove('hidden');
  }

  function showError(title, detail, hint) {
    E.errorTitle.textContent = title;
    E.errorDetail.textContent = detail;
    E.errorHint.textContent = hint || '';
    E.errorBox.classList.remove('hidden');
    E.empty.classList.add('hidden');
  }

  function hideError() { E.errorBox.classList.add('hidden'); }

  /* ---------------- stats, warnings, persistence ---------------- */

  function updateStats() {
    var raw = E.transcript.value;
    var words = countWords(raw);
    var chars = raw.length;
    var durLabel;
    if (!words) {
      durLabel = 'speaking time not estimated yet';
    } else {
      var parsed = parseTranscript(raw);
      var maxT = 0;
      parsed.segments.forEach(function (s) {
        var t = (s.end != null) ? s.end : s.start;
        if (t != null && t > maxT) maxT = t;
      });
      if (parsed.hasTimestamps && maxT > 0) {
        durLabel = '~' + fmtTime(maxT) + ' spoken (from timestamps)';
      } else {
        durLabel = '~' + fmtTime(words / WPM * 60) + ' spoken (estimate at ' + WPM + ' wpm)';
      }
    }
    E.stats.textContent = fmtInt(words) + ' words \u00b7 ' + fmtInt(chars) + ' characters \u00b7 ' + durLabel;

    if (words > LONG_WARN_WORDS) {
      E.longWarning.textContent = 'Long transcript: ' + fmtInt(words) + ' words. Local mode handles it fully in your browser. In AI mode it will be cut to the first ~' + fmtInt(AI_TRUNCATE_CHARS) + ' characters \u2014 you\u2019ll see a note when that happens.';
      E.longWarning.classList.remove('hidden');
    } else {
      E.longWarning.classList.add('hidden');
    }
    updateTruncationNote();
  }

  function updateTruncationNote() {
    var chars = E.transcript.value.length;
    if (getMode() === 'ai' && chars > AI_TRUNCATE_CHARS) {
      E.truncationNote.textContent = 'Heads-up: AI mode will send only the first ~' + fmtInt(AI_TRUNCATE_CHARS) + ' of ' + fmtInt(chars) + ' characters (a visible note appears in your results).';
      E.truncationNote.classList.remove('hidden');
    } else {
      E.truncationNote.textContent = '';
      E.truncationNote.classList.add('hidden');
    }
  }

  function saveState() {
    try {
      localStorage.setItem(LS_STATE, JSON.stringify({
        v: 1,
        transcript: E.transcript.value,
        fields: { title: E.epTitle.value, guest: E.guest.value, audience: E.audience.value, tone: E.tone.value },
        mode: getMode(),
        provider: E.provider.value,
        model: E.model.value,
        rememberKey: E.rememberKey.checked
      }));
    } catch (e) { /* storage full/blocked - autosave is best-effort */ }
  }

  function persistKey() {
    try {
      if (E.rememberKey.checked && E.apiKey.value) localStorage.setItem(LS_KEY, E.apiKey.value);
      else localStorage.removeItem(LS_KEY);
    } catch (e) { /* best-effort */ }
  }

  function loadState() {
    var data = null;
    try { data = JSON.parse(localStorage.getItem(LS_STATE) || 'null'); } catch (e) { data = null; }
    if (data && data.v === 1) {
      if (typeof data.transcript === 'string') E.transcript.value = data.transcript;
      if (data.fields) {
        if (typeof data.fields.title === 'string') E.epTitle.value = data.fields.title;
        if (typeof data.fields.guest === 'string') E.guest.value = data.fields.guest;
        if (typeof data.fields.audience === 'string') E.audience.value = data.fields.audience;
        if (data.fields.tone && TONES[data.fields.tone]) E.tone.value = data.fields.tone;
      }
      if (data.provider && PROVIDERS[data.provider]) E.provider.value = data.provider;
      if (typeof data.model === 'string' && data.model) E.model.value = data.model;
      if (data.mode === 'ai') E.modeAi.checked = true; else E.modeLocal.checked = true;
      if (data.rememberKey) E.rememberKey.checked = true;
    }
    var remembered = null;
    try { remembered = localStorage.getItem(LS_KEY); } catch (e) { remembered = null; }
    if (remembered) {
      E.apiKey.value = remembered;
      E.rememberKey.checked = true;
    }
    syncModeUi();
  }

  function buildExportObject() {
    return {
      app: 'podcast-show-notes',
      version: 1,
      exportedAt: new Date().toISOString(),
      transcript: E.transcript.value,
      fields: getFields(),
      settings: { mode: getMode(), provider: E.provider.value, model: E.model.value }
      // NOTE: the API key is deliberately never exported.
    };
  }

  function importProject(obj) {
    if (!obj || typeof obj !== 'object' || obj.app !== 'podcast-show-notes') {
      throw new Error('This does not look like a Podcast Show Notes export (missing app identifier).');
    }
    if (typeof obj.transcript === 'string') E.transcript.value = obj.transcript;
    if (obj.fields) {
      if (typeof obj.fields.title === 'string') E.epTitle.value = obj.fields.title;
      if (typeof obj.fields.guest === 'string') E.guest.value = obj.fields.guest;
      if (typeof obj.fields.audience === 'string') E.audience.value = obj.fields.audience;
      if (obj.fields.tone && TONES[obj.fields.tone]) E.tone.value = obj.fields.tone;
    }
    if (obj.settings) {
      if (obj.settings.provider && PROVIDERS[obj.settings.provider]) E.provider.value = obj.settings.provider;
      if (typeof obj.settings.model === 'string' && obj.settings.model) E.model.value = obj.settings.model;
      if (obj.settings.mode === 'ai') E.modeAi.checked = true; else E.modeLocal.checked = true;
    }
    syncModeUi();
    updateStats();
    saveState();
  }

  /* ---------------- copy & download ---------------- */

  function copyText(text, done) {
    var finish = function (ok) {
      toast(ok ? 'Copied to clipboard' : 'Copy blocked \u2014 select the text and copy manually');
      if (typeof done === 'function') done(ok);
    };
    if (navigator.clipboard && navigator.clipboard.writeText && window.isSecureContext) {
      return navigator.clipboard.writeText(text).then(function () { finish(true); }, function () {
        finish(legacyCopy(text));
      });
    }
    finish(legacyCopy(text));
    return Promise.resolve(legacyCopy(text));
  }

  function legacyCopy(text) {
    try {
      var ta = document.createElement('textarea');
      ta.value = text;
      ta.setAttribute('readonly', '');
      ta.style.position = 'fixed';
      ta.style.top = '-1000px';
      document.body.appendChild(ta);
      ta.select();
      ta.setSelectionRange(0, text.length);
      var ok = document.execCommand && document.execCommand('copy');
      document.body.removeChild(ta);
      return !!ok;
    } catch (e) { return false; }
  }

  function downloadText(filename, text) {
    var blob = new Blob([text], { type: 'text/markdown;charset=utf-8' });
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    setTimeout(function () {
      URL.revokeObjectURL(url);
      if (a.parentNode) a.parentNode.removeChild(a);
    }, 1200);
  }

  /* ---------------- rendering ---------------- */

  function makeSection(titleText, subText, copyString) {
    var sec = el('section', 'result-section');
    var head = el('div', 'section-head');
    head.appendChild(el('h3', null, titleText));
    var cp = el('button', 'btn btn-ghost btn-small copy-btn', 'Copy');
    cp.type = 'button';
    cp.addEventListener('click', function () { copyText(copyString); });
    head.appendChild(cp);
    sec.appendChild(head);
    if (subText) sec.appendChild(el('p', 'section-sub', subText));
    return sec;
  }

  function renderResults(result, fields) {
    currentResult = result;
    currentFields = fields;
    E.results.textContent = '';
    E.results.classList.remove('hidden');
    E.empty.classList.add('hidden');
    hideError();
    hideLoading();

    var note = 'Generated with ' + result.modeLabel +
      (result.generatedAt ? ' \u00b7 ' + result.generatedAt.toLocaleTimeString() : '');
    if (result.truncatedFrom) {
      note += ' \u00b7 NOTE: the transcript was truncated to its first ' + fmtInt(result.truncatedFrom) + ' characters for AI mode \u2014 material near the end may be missing.';
    }
    E.modeNote.textContent = note;
    E.modeNote.classList.remove('hidden');

    // Titles
    var ol = el('ol', 'titles-list');
    result.titles.forEach(function (t) { ol.appendChild(el('li', null, t)); });
    var secTitles = makeSection('Title options', 'Pick one, or mix and match.', result.titles.map(function (t, i) { return (i + 1) + '. ' + t; }).join('\n'));
    secTitles.appendChild(ol);
    E.results.appendChild(secTitles);

    // Summary
    var secSummary = makeSection('Episode summary', '', result.summary);
    secSummary.appendChild(el('p', 'summary-text', result.summary));
    E.results.appendChild(secSummary);

    // Chapters
    var chapSub = result.estimatedTimes
      ? 'No timestamps found in the transcript \u2014 positions are estimates based on word counts (~' + WPM + ' wpm).'
      : 'From timestamps in your transcript.';
    var ul = el('ul');
    result.chapters.forEach(function (c) {
      var li = el('li', 'chapter-row');
      var time = el('span', 'chapter-time', (c.label || '\u2014') + (c.estimated ? ' (est.)' : ''));
      li.appendChild(time);
      li.appendChild(el('span', 'chapter-title', c.title));
      ul.appendChild(li);
    });
    var secChapters = makeSection('Chapters', chapSub,
      result.chapters.map(function (c) { return (c.label || '\u2014') + (c.estimated ? ' (est.)' : '') + ' \u2014 ' + c.title; }).join('\n'));
    secChapters.appendChild(ul);
    E.results.appendChild(secChapters);

    // Show notes
    var ulNotes = el('ul');
    result.notes.forEach(function (nline) { ulNotes.appendChild(el('li', null, nline)); });
    var secNotes = makeSection('Show notes', '', result.notes.map(function (nline) { return '- ' + nline; }).join('\n'));
    secNotes.appendChild(ulNotes);
    E.results.appendChild(secNotes);

    // Quotes
    var qWrap = el('div');
    result.quotes.forEach(function (q) {
      var bq = el('blockquote', 'quote-block');
      bq.appendChild(el('p', 'quote-text', '\u201c' + q.text + '\u201d'));
      var attrib = ' \u2014 ' + (q.speaker || 'from the episode') + (q.time ? ' (' + q.time + ')' : '');
      bq.appendChild(el('p', 'quote-attrib', attrib));
      qWrap.appendChild(bq);
    });
    var secQuotes = makeSection('Quotable moments', '',
      result.quotes.map(function (q) {
        return '"' + q.text + '"' + (q.speaker ? ' \u2014 ' + q.speaker : '') + (q.time ? ' (' + q.time + ')' : '');
      }).join('\n'));
    secQuotes.appendChild(qWrap);
    E.results.appendChild(secQuotes);

    // Social
    var sWrap = el('div');
    [
      ['X / Twitter', result.social.x],
      ['LinkedIn', result.social.linkedin],
      ['Instagram caption', result.social.instagram],
      ['YouTube description', result.social.youtube]
    ].forEach(function (pair) {
      var card = el('div', 'social-card');
      var head = el('div', 'social-card-head');
      head.appendChild(el('span', 'social-name', pair[0]));
      var cp = el('button', 'btn btn-ghost btn-small copy-btn', 'Copy');
      cp.type = 'button';
      cp.addEventListener('click', function () { copyText(pair[1]); });
      head.appendChild(cp);
      card.appendChild(head);
      card.appendChild(el('p', 'social-text', pair[1]));
      sWrap.appendChild(card);
    });
    var socialCopyText = 'X / TWITTER\n\n' + result.social.x + '\n\n---\n\nLINKEDIN\n\n' + result.social.linkedin +
      '\n\n---\n\nINSTAGRAM\n\n' + result.social.instagram + '\n\n---\n\nYOUTUBE DESCRIPTION\n\n' + result.social.youtube;
    var secSocial = makeSection('Ready-to-post social copy', 'Each post has its own Copy button.', socialCopyText);
    secSocial.appendChild(sWrap);
    E.results.appendChild(secSocial);

    E.copyAllBtn.disabled = false;
    E.downloadBtn.disabled = false;
  }

  /* ---------------- flows ---------------- */

  function runLocal(parsed) {
    hideError();
    var fields = getFields();
    showLoading('Extracting highlights locally\u2026');
    E.cancelBtn.classList.add('hidden');
    setTimeout(function () {
      var t0 = Date.now();
      try {
        var result = generateLocal(fields, parsed);
        renderResults(result, fields);
        setStatus('Done in ' + (Date.now() - t0) + ' ms \u2014 generated locally, extractive mode (not AI). Nothing left your browser.');
      } catch (err) {
        hideLoading();
        showError('Local generation failed', String(err && err.message || err),
          'This usually means the transcript has no usable text. Try the sample to see what works.');
        setStatus('Local generation failed \u2014 see the error above.', true);
      }
    }, 30);
  }

  function runAi(parsed) {
    hideError();
    var fields = getFields();
    var providerKey = E.provider.value;
    var prov = PROVIDERS[providerKey];
    var model = E.model.value.trim() || prov.defaultModel;
    var apiKey = E.apiKey.value.trim();
    if (!apiKey) {
      showError('No API key', 'AI mode needs your own ' + prov.label + ' key. Paste it in the AI settings above \u2014 it is sent only to ' + prov.label + ', straight from this browser.',
        'No key handy? Free local mode still works with one click.');
      setStatus('Add your ' + prov.label + ' key first, or switch to free local mode.', true);
      return;
    }
    var trunc = truncateChars(E.transcript.value, AI_TRUNCATE_CHARS);
    var messages = buildAiMessages(fields, trunc.text, trunc.truncated);
    var resultBase = { truncatedFrom: trunc.truncated ? trunc.original : 0 };
    showLoading('Generating with ' + prov.label + ' (' + model + ')\u2026');
    setStatus('');
    callAi(providerKey, model, apiKey, messages).then(function (r) {
      if (!r.ok) {
        var e = new Error('HTTP ' + r.status);
        e.status = r.status;
        e.body = r.text;
        throw e;
      }
      var data = null;
      try { data = JSON.parse(r.text); } catch (e2) { throw new Error('BAD_ENVELOPE'); }
      var content = data && data.choices && data.choices[0] && data.choices[0].message &&
        typeof data.choices[0].message.content === 'string' ? data.choices[0].message.content : '';
      var jsonText = extractJsonText(content);
      if (!jsonText) throw new Error('NO_JSON');
      var obj = null;
      try { obj = JSON.parse(jsonText); } catch (e3) { throw new Error('NO_JSON'); }
      var result = normalizeAiResult(obj, prov.label, model);
      result.truncatedFrom = resultBase.truncatedFrom;
      if (!result.chapters.some(function (c) { return !c.estimated; })) result.estimatedTimes = true;
      renderResults(result, fields);
      setStatus('Done \u2014 generated with ' + prov.label + ' (' + model + '). The key was sent only to ' + prov.label + '.');
    }).catch(function (err) {
      hideLoading();
      if (currentResult) {
        // keep previous results visible, just surface the error above them
        E.empty.classList.add('hidden');
        E.results.classList.remove('hidden');
      }
      var f = friendlyAiError(err, providerKey, model);
      showError(f.title, f.detail, f.hint);
      setStatus('AI generation failed \u2014 see the error above. Previous results are kept.', true);
    });
  }

  function generate() {
    var raw = E.transcript.value;
    var parsed = parseTranscript(raw);
    if (!parsed.segments.length) {
      setStatus('Add a transcript first \u2014 paste one, upload a file, or load the sample.', true);
      E.transcript.focus();
      return;
    }
    if (getMode() === 'ai') runAi(parsed); else runLocal(parsed);
  }

  /* ---------------- wiring ---------------- */

  function syncModeUi() {
    var ai = getMode() === 'ai';
    E.aiSettings.classList.toggle('hidden', !ai);
    E.modeCardLocal.classList.toggle('selected', !ai);
    E.modeCardAi.classList.toggle('selected', ai);
    updateTruncationNote();
  }

  function readUploadedFile(file) {
    if (!file) return;
    if (file.size > 8 * 1024 * 1024) {
      setStatus('That file is over 8 MB \u2014 this tool is built for transcripts, which are far smaller.', true);
      return;
    }
    var reader = new FileReader();
    reader.onload = function () {
      E.transcript.value = String(reader.result || '');
      updateStats();
      saveState();
      setStatus('Loaded "' + file.name + '" \u2014 ' + fmtInt(countWords(E.transcript.value)) + ' words. Hit Generate when ready.');
    };
    reader.onerror = function () {
      setStatus('Could not read that file. Try pasting the text instead.', true);
    };
    reader.readAsText(file);
  }

  function init() {
    E.transcript = $('transcript');
    E.fileInput = $('file-input');
    E.btnSample = $('btn-sample');
    E.btnClear = $('btn-clear');
    E.stats = $('stats');
    E.longWarning = $('long-warning');
    E.epTitle = $('ep-title');
    E.guest = $('guest');
    E.audience = $('audience');
    E.tone = $('tone');
    E.modeLocal = $('mode-local');
    E.modeAi = $('mode-ai');
    E.modeCardLocal = E.modeLocal.closest('.mode-card');
    E.modeCardAi = E.modeAi.closest('.mode-card');
    E.aiSettings = $('ai-settings');
    E.provider = $('provider');
    E.model = $('model');
    E.apiKey = $('api-key');
    E.rememberKey = $('remember-key');
    E.truncationNote = $('truncation-note');
    E.generateBtn = $('btn-generate');
    E.status = $('status');
    E.exportBtn = $('btn-export-json');
    E.importInput = $('import-json');
    E.resetBtn = $('btn-reset');
    E.copyAllBtn = $('btn-copy-all');
    E.downloadBtn = $('btn-download-md');
    E.modeNote = $('mode-note');
    E.empty = $('empty-state');
    E.loading = $('loading-state');
    E.loadingText = $('loading-text');
    E.cancelBtn = $('btn-cancel');
    E.errorBox = $('error-box');
    E.errorTitle = $('error-title');
    E.errorDetail = $('error-detail');
    E.errorHint = $('error-hint');
    E.results = $('results');
    E.toast = $('toast');

    loadState();
    updateStats();

    var saveD = debounce(function () { saveState(); }, 400);

    E.transcript.addEventListener('input', debounce(function () {
      updateStats();
      saveD();
    }, 180));
    [E.epTitle, E.guest, E.audience].forEach(function (inp) {
      inp.addEventListener('input', saveD);
    });
    E.tone.addEventListener('change', saveD);
    E.model.addEventListener('input', saveD);

    E.modeLocal.addEventListener('change', function () { syncModeUi(); saveState(); });
    E.modeAi.addEventListener('change', function () { syncModeUi(); saveState(); });

    E.provider.addEventListener('change', function () {
      var def = PROVIDERS[E.provider.value].defaultModel;
      var knownDefaults = setOf([PROVIDERS.groq.defaultModel, PROVIDERS.zai.defaultModel]);
      if (knownDefaults[E.model.value.trim()]) E.model.value = def;
      saveState();
    });

    E.apiKey.addEventListener('input', function () {
      if (E.rememberKey.checked) persistKey();
    });
    E.rememberKey.addEventListener('change', function () {
      persistKey();
      saveState();
    });

    E.btnSample.addEventListener('click', function () {
      E.transcript.value = SAMPLE_TRANSCRIPT;
      updateStats();
      saveState();
      setStatus('Sample transcript loaded (fictional demo content). Hit Generate \u2014 local mode needs no key.');
    });

    E.btnClear.addEventListener('click', function () {
      if (E.transcript.value && !window.confirm('Clear the transcript? (Project fields and settings stay.)')) return;
      E.transcript.value = '';
      updateStats();
      saveState();
      setStatus('Transcript cleared.');
    });

    E.fileInput.addEventListener('change', function () {
      readUploadedFile(E.fileInput.files && E.fileInput.files[0]);
      E.fileInput.value = '';
    });

    E.generateBtn.addEventListener('click', generate);

    E.cancelBtn.addEventListener('click', function () {
      if (currentAbort) currentAbort.abort();
    });

    E.copyAllBtn.addEventListener('click', function () {
      if (!currentResult) return;
      copyText(buildMarkdown(currentResult, currentFields || getFields()));
    });

    E.downloadBtn.addEventListener('click', function () {
      if (!currentResult) return;
      var md = buildMarkdown(currentResult, currentFields || getFields());
      var base = slugify(currentResult.titles[0] || 'episode');
      downloadText(base + '-show-notes.md', md);
    });

    E.exportBtn.addEventListener('click', function () {
      var obj = buildExportObject();
      downloadText('podcast-show-notes-project.json', JSON.stringify(obj, null, 2));
      setStatus('Project exported as JSON (no API key included, ever).');
    });

    E.importInput.addEventListener('change', function () {
      var f = E.importInput.files && E.importInput.files[0];
      E.importInput.value = '';
      if (!f) return;
      var reader = new FileReader();
      reader.onload = function () {
        try {
          importProject(JSON.parse(String(reader.result || 'null')));
          setStatus('Project imported. The API key is never part of exports.');
        } catch (err) {
          setStatus('Import failed: ' + String(err && err.message || err), true);
        }
      };
      reader.onerror = function () { setStatus('Could not read that file.', true); };
      reader.readAsText(f);
    });

    E.resetBtn.addEventListener('click', function () {
      if (!window.confirm('Reset the project? This clears the transcript, fields and settings (a remembered API key stays on this device).')) return;
      try { localStorage.removeItem(LS_STATE); } catch (e) { /* ignore */ }
      E.transcript.value = '';
      E.epTitle.value = '';
      E.guest.value = '';
      E.audience.value = '';
      E.tone.value = 'friendly';
      E.modeLocal.checked = true;
      E.provider.value = 'groq';
      E.model.value = PROVIDERS.groq.defaultModel;
      E.results.textContent = '';
      E.results.classList.add('hidden');
      E.modeNote.classList.add('hidden');
      hideError();
      currentResult = null;
      currentFields = null;
      E.copyAllBtn.disabled = true;
      E.downloadBtn.disabled = true;
      E.empty.classList.remove('hidden');
      syncModeUi();
      updateStats();
      setStatus('Project reset.');
    });

    // Test/automation hooks (harmless: same-page access only, no secrets).
    window.PSN = {
      version: '1.0.0',
      parseTranscript: parseTranscript,
      generateLocal: generateLocal,
      buildMarkdown: buildMarkdown,
      buildExportObject: buildExportObject,
      importProject: importProject,
      copyText: copyText,
      SAMPLE: SAMPLE_TRANSCRIPT
    };
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
