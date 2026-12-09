window.MarkoloSearch = (() => {
  'use strict';
  const normalize = value => String(value ?? '').normalize('NFKC').toLowerCase()
    .replace(/[٠-٩]/g, c => String(c.charCodeAt(0) - 1632)).replace(/[۰-۹]/g, c => String(c.charCodeAt(0) - 1776))
    .replace(/[\u064b-\u065f\u0670ـ]/g, '').replace(/[أإآٱ]/g, 'ا').replace(/ى/g, 'ي').replace(/ة/g, 'ه')
    .replace(/[^a-z0-9\u0621-\u064a\u067e\u0686\u06a4\u06af.]+/g, ' ').trim();
  const forms = [
    ['tablet', /^(?:tab(?:let)?s?|قرص|اقراص|حبوب|حبه|حبات)$/],
    ['capsule', /^(?:cap(?:sule)?s?|كبسول|كبسوله|كبسولات)$/],
    ['vial', /^(?:vials?|فيال|فيالات)$/], ['ampoule', /^(?:amp(?:oule)?s?|امبول|امبوله|امبولات)$/],
    ['syrup', /^(?:syr(?:up)?|شراب)$/], ['cream', /^(?:creams?|كريم)$/],
    ['ointment', /^(?:oint(?:ment)?|مرهم)$/], ['drops', /^(?:drops?|قطره|قطرات)$/]
  ];
  const units = /^(?:mg|mcg|g|ml|iu|ملغ|مغ|غم|ملغم|مايكروغرام|ميكروغرام|غرام|مل|وحده)$/;
  const mappedUnit = value => ({ ملغ: 'mg', مغ: 'mg', ملغم: 'mg', غم: 'g', غرام: 'g', مل: 'ml', مايكروغرام: 'mcg', ميكروغرام: 'mcg' }[value] || value);
  function parts(value) {
    const words = normalize(value).replace(/([a-z\u0621-\u064a])(\d)/g, '$1 $2').replace(/(\d)([a-z\u0621-\u064a])/g, '$1 $2').split(/\s+/).filter(Boolean);
    const numbers = [], names = [], shapes = [];
    words.forEach((word, i) => {
      if (/^\d+(?:\.\d+)?$/.test(word)) numbers.push({ value: +word, unit: units.test(words[i + 1] || '') ? mappedUnit(words[i + 1]) : '' });
      else if (forms.some(([id, re]) => { if (!re.test(word)) return false; shapes.push(id); return true; })) return;
      else if (!units.test(word)) names.push(word);
    });
    return { names, numbers, shapes };
  }
  function phonetic(value) {
    const map = { ا: 'a', ب: 'b', پ: 'b', ت: 't', ث: 's', ج: 'k', چ: 'k', ح: 'h', خ: 'kh', د: 'd', ذ: 's', ر: 'r', ز: 's', س: 's', ش: 'sh', ص: 's', ض: 'd', ط: 't', ظ: 's', ع: 'a', غ: 'k', ف: 'f', ڤ: 'f', ق: 'k', ك: 'k', گ: 'k', ل: 'l', م: 'm', ن: 'n', ه: 'h', و: 'w', ي: 'y', ء: '' };
    return normalize(value).replace(/[\u0621-\u06af]/g, c => map[c] ?? c)
      .replace(/ph/g, 'f').replace(/sh|ch/g, 's').replace(/x/g, 'ks').replace(/[cqgj]/g, 'k')
      .replace(/p/g, 'b').replace(/v/g, 'f').replace(/z/g, 's').replace(/[aeiouwy\s.]/g, '').replace(/(.)\1+/g, '$1');
  }
  function distance(a, b) {
    let previous = Array.from({ length: b.length + 1 }, (_, i) => i);
    for (let i = 1; i <= a.length; i++) {
      const next = [i];
      for (let j = 1; j <= b.length; j++) next[j] = Math.min(next[j - 1] + 1, previous[j] + 1, previous[j - 1] + Number(a[i - 1] !== b[j - 1]));
      previous = next;
    }
    return previous[b.length];
  }
  // Written and dictated Iraqi Arabic blurs these letters (شراء/شراق، حاسب/حاسوب، خصم/قسم)،
  // and a keyboard slips on the neighbouring ones. Same-class swaps are cheap, the rest are not.
  const CONFUSED = ['ءأإآائؤةهحخغعق', 'قكغ', 'صض', 'طظ', 'ثص', 'ذض', 'زسص', 'بتنن', 'وىي', 'فڤق', 'لمن'];
  const CLASS = new Map();
  for (const group of CONFUSED) for (const ch of group) {
    if (!CLASS.has(ch)) CLASS.set(ch, new Set());
    for (const other of group) if (other !== ch) CLASS.get(ch).add(other);
  }
  const WEAK = /[ءأإآائؤوةهیي]/;
  // Everyday Iraqi function words. They are not system words, and a one-letter gap to one must stay a gap.
  const COMMON = new Set('كيف شلون اسوي سوي تسوي اعمل عمل اريد ابغى ابي بدي نريد شنو ليش متى كم اليوم امس الحين هسه من الى على في عن له لها لها هذا هاي هذي ذا بديك لك عند بعد قبل كاعد بس مو لا نعم طيب تمام بس اوك لو او و او ثم بعد'.split(/\s+/));
  function slip(a, b) {
    let previous = Array.from({ length: b.length + 1 }, (_, i) => i);
    for (let i = 1; i <= a.length; i++) {
      const next = [i * (WEAK.test(a[i - 1]) ? .5 : 1)];
      for (let j = 1; j <= b.length; j++) {
        const left = next[j - 1] + (WEAK.test(b[j - 1]) ? .5 : 1), above = previous[j] + (WEAK.test(a[i - 1]) ? .5 : 1);
        const swap = a[i - 1] === b[j - 1] ? 0 : (CLASS.get(a[i - 1])?.has(b[j - 1]) ? .5 : 1);
        next[j] = Math.min(left, above, previous[j - 1] + swap);
      }
      previous = next;
    }
    return previous[b.length];
  }
  const PREFIX = /^(?:ال|و|ف|ب|ك|ل|ما|لا|لي|هلي)/, SUFFIX = /(?:ها|هم|هن|نا|كم|كن|ات|ين|يه|ه|ها)$/, ROOT = /(?:ها|هم|نا|ات|ين)$/;
  function variants(word) {
    const out = new Set([word]);
    if (word.length > 4 && PREFIX.test(word)) out.add(word.replace(PREFIX, ''));
    if (word.length > 4 && SUFFIX.test(word)) out.add(word.replace(SUFFIX, ''));
    if (word.length > 5) out.add(word.replace(ROOT, ''));
    return [...out].filter(w => w.length >= 3);
  }
  // A typed or dictated sentence is matched against the pharmacy's own words: pages, lessons, actions.
  // Words that turn one of the system's own phrases into a question about it; when nothing else is left, the sentence is the lesson.
  const ASK = new Set('كيف شلون اسوي سوي تسوي اعمل اعمل بدي اريد ابغى ابي نريد بغيت علمني علمني تعلم نتعلم وريني ورييني دلني دلي اشرح شرح اشرحي فسر بين خطوات خطوة ساعد مساعدة ممكن محتاج حاجة خليني'.split(/\s+/).filter(Boolean));
  function repair(text, terms) {
    const list = (Array.isArray(terms) ? terms : []).map(entry => (typeof entry === 'string' ? entry : entry?.term) || '')
      .map(term => ({ raw: term, norm: normalize(term), words: normalize(term).split(/\s+/).filter(Boolean) }))
      .filter(entry => entry.norm);
    const vocabulary = new Map(), labels = new Map(), spellings = new Map();
    for (const entry of list) {
      labels.set(entry.norm, entry.raw);
      const rawWords = String(entry.raw).split(/[^A-Za-z0-9\u0600-\u06FF]+/g).filter(Boolean);
      entry.words.forEach((word, i) => {
        const spelling = rawWords[i];
        if (spelling && normalize(spelling) === word && !spellings.has(word)) spellings.set(word, spelling);
        if (!vocabulary.has(word)) vocabulary.set(word, []);
        if (!vocabulary.get(word).includes(entry.norm)) vocabulary.get(word).push(entry.norm);
      });
    }
    const named = norms => [...new Set(norms)].map(norm => labels.get(norm) || norm);
    // A single near-miss is not an ambiguity; only genuine forks are worth telling the model about.
    const flag = (word, norms) => { const options = named(norms); if (options.length > 1 && near.length < 3) near.push({ word, options: options.slice(0, 4) }); };
    const source = normalize(text), tokens = source.split(/\s+/).filter(Boolean);
    if (!tokens.length || !vocabulary.size) return { text: source, normalized: source, fixes: [], near: [], phrases: [], stems: [], stray: [] };
    const fixed = [...tokens], fixes = [], near = [];
    tokens.forEach((token, index) => {
      if (/^\d+(?:\.\d+)?$/.test(token) || /^[a-z0-9.]+$/.test(token) || vocabulary.has(token) || COMMON.has(token)) return;
      const forms = variants(token), scored = new Map();
      for (const word of vocabulary.keys()) {
        let best = Infinity;
        for (const form of forms) {
          const length = Math.max(form.length, word.length);
          if (length < 3 || Math.abs(form.length - word.length) > 2) continue;
          const cost = form === word ? 0 : slip(form, word);
          if (cost < best) best = cost;
        }
        if (best <= (token.length >= 6 ? 1.5 : 1)) scored.set(word, best);
      }
      const ranked = [...scored].sort((a, b) => a[1] - b[1] || a[0].length - b[0].length);
      if (!ranked.length) return;
      const [bestWord, bestCost] = ranked[0];
      const tied = ranked.filter(([, cost]) => cost <= bestCost + .25);
      // Only a same-class letter slip rewrites the word; anything wider, or a tie, becomes a question.
      if (tied.length > 1 || bestCost >= 1) {
        const options = ranked.filter(([, cost]) => cost <= bestCost + .5).map(([word]) => vocabulary.get(word) || []);
        flag(token, options.flat());
        return;
      }
      fixed[index] = bestWord;
      fixes.push({
        from: token, to: spellings.get(bestWord) || bestWord, cost: bestCost,
        phrases: named((vocabulary.get(bestWord) || []).slice(0, 3))
      });
    });
    const normalized = fixed.join(' '), present = new Set(fixed);
    // A phrase is "present" when every one of its words survived in the sentence.
    const matched = list.filter(entry => entry.words.length > 1 && entry.words.every(word => present.has(word)));
    const phrases = matched.map(entry => entry.raw).slice(0, 6);
    // The leftovers decide whether the sentence is only a question about that phrase, or something more that needs the model.
    const covered = new Set(matched.flatMap(entry => entry.words));
    const settled = normalized.split(/\s+/).filter(Boolean);
    const stray = [...new Set(settled.filter(token => !COMMON.has(token) && !ASK.has(token) && !/^\d+(?:[.,]\d+)?$/.test(token) && !covered.has(token)))].map(token => spellings.get(token) || labels.get(token) || token).slice(0, 8);
    const stems = [...new Set(tokens.filter(token => ASK.has(token)))].slice(0, 6);
    // A shared word without a full phrase means two real flows are still possible.
    if (!phrases.length) tokens.forEach(token => {
      const routes = (vocabulary.get(token) || []).filter(norm => norm.includes(' '));
      if (routes.length > 1) near.push({ word: spellings.get(token) || token, options: named(routes).slice(0, 4) });
    });
    return { text: source, normalized, fixes, near, phrases: [...new Map(phrases.map(raw => [normalize(raw), raw])).values()], stems, stray };
  }
  const ARTerse = { a: 'ا', b: 'ب', c: 'ك', d: 'د', e: '', f: 'ف', g: 'غ', h: 'ه', i: 'ي', j: 'ج', k: 'ك', l: 'ل', m: 'م', n: 'ن', o: 'و', p: 'ب', q: 'ك', r: 'ر', s: 'س', t: 'ت', u: 'و', v: 'ف', w: 'و', x: 'كس', y: 'ي', z: 'ز' };
  const ARPairs = { sh: 'ش', ch: 'تش', ph: 'ف', th: 'ث', ck: 'ك', qu: 'ك', ee: 'ي', oo: 'و', ou: 'و', ai: 'اي', ea: 'ي' };
  // English brand names get the Arabic spelling a pharmacist would write, so typed Arabic matches exactly.
  function latinToArabic(word) {
    const clean = String(word || '').toLowerCase();
    if (!/^[a-z]{3,}$/.test(clean)) return '';
    let out = '';
    for (let i = 0; i < clean.length; i++) {
      const pair = clean.slice(i, i + 2);
      if (ARPairs[pair]) { out += ARPairs[pair]; i++; continue; }
      if (clean[i] === clean[i - 1]) continue;
      out += ARTerse[clean[i]] ?? '';
    }
    return out.length >= 3 ? out : '';
  }
  function search(query, products, limit = 30, aliasMap) {
    const normalized = normalize(query), wanted = parts(query);
    if (!normalized) return { matches: [], total: 0, limited: false };
    const learned = aliasMap && typeof aliasMap === 'object' ? Object.keys(aliasMap) : [];
    const found = [];
    for (const product of products) {
      if (product.deleted) continue;
      if ((product.barcodes || []).some(code => String(code) === normalized)) { found.push({ product, kind: 'barcode', score: 120 }); continue; }
      if (!wanted.names.length) continue;
      const detail = parts([product.brandName, product.dose, product.form].filter(Boolean).join(' ')), dose = parts(product.dose);
      const strengths = dose.numbers.length ? dose.numbers : detail.numbers;
      if (wanted.numbers.some(n => !strengths.some(d => d.value === n.value && (!n.unit || n.unit === d.unit)))) continue;
      if (wanted.shapes.some(shape => !detail.shapes.includes(shape))) continue;
      // A spelling the pharmacist confirmed once outranks any fuzzy guess.
      if (learned.some(key => aliasMap[key] === product.id && (key === normalized || (normalized.length >= 3 && key.startsWith(normalized))))) { found.push({ product, kind: 'learned', score: 110 }); continue; }
      const aliases = [product.brandName, product.scientificName, product.arabicName, product.brandNameAr,
        ...(Array.isArray(product.aliases) ? product.aliases.filter(a => typeof a === 'string') : [])].filter(Boolean);
      let best = null;
      for (const alias of aliases) {
        const words = parts(alias).names;
        const pool = [...words, ...words.map(latinToArabic).filter(Boolean)];
        const exact = wanted.names.every(name => pool.includes(name));
        const prefix = wanted.names.every(name => name.length >= 3 && pool.some(word => word.startsWith(name)));
        const sounds = pool.map(phonetic).filter(Boolean);
        const similar = wanted.names.every(name => {
          const key = phonetic(name);
          return key.length >= 3 && sounds.some(candidate => candidate === key || (key.length >= 5 && candidate.length >= 5 && distance(key, candidate) <= 1));
        });
        const kind = exact ? 'exact' : prefix ? 'prefix' : similar ? 'phonetic' : null;
        const score = exact ? 100 : prefix ? 80 : similar ? 60 : 0;
        if (kind && (!best || score > best.score)) best = { product, kind, score };
      }
      if (best) found.push(best);
    }
    found.sort((a, b) => b.score - a.score || String(a.product.brandName).localeCompare(String(b.product.brandName)));
    return { matches: found.slice(0, limit), total: found.length, limited: found.length > limit };
  }
  // One candidate wins only when nothing else is nearly as close; ties are returned for a question.
  function candidateCost(key, candidate) {
    if (candidate.startsWith(key)) return .25;
    if (candidate.length >= 3 && key.startsWith(candidate) && candidate.split(' ').length > 1) return .35;
    const words = candidate.split(/\s+/);
    // A multi-word route is matched by its distinguishing word: «ارجاع» → «إرجاع شراء».
    return Math.min(...words.map((word, i) => slip(key, word) + i * .25));
  }
  function closest(word, candidates) {
    const key = normalize(word);
    if (!key) return { match: null, options: [] };
    const scored = (Array.isArray(candidates) ? candidates : [])
      .map(value => ({ value, key: normalize(value) })).filter(entry => entry.key)
      .map(entry => ({ value: entry.value, cost: candidateCost(key, entry.key) }))
      .sort((a, b) => a.cost - b.cost || a.value.length - b.value.length);
    if (!scored.length) return { match: null, options: [] };
    const best = scored[0];
    if (best.cost > 1) return { match: null, options: [] };
    const tied = scored.filter(entry => entry.cost <= best.cost + .25);
    return { match: tied.length === 1 ? best.value : null, options: tied.slice(0, 3).map(entry => entry.value) };
  }
  return { search, normalize, repair, closest };
})();
