/* 독서기록장 — 책을 기록하고, 서가·기록장·통계로 보여 준다. */
(() => {
  'use strict';

  /* ── Reference data ─────────────────────────────────────────── */

  // 한국십진분류법(KDC) 주류. 책등 아래 라벨과 분류별 통계에 쓴다.
  const KDC = [
    { code: '000', name: '총류', hint: '컴퓨터·백과·일반' },
    { code: '100', name: '철학', hint: '철학·심리·윤리' },
    { code: '200', name: '종교', hint: '' },
    { code: '300', name: '사회과학', hint: '사회·경제·교육' },
    { code: '400', name: '자연과학', hint: '수학·물리·생명' },
    { code: '500', name: '기술과학', hint: '의학·공학·생활' },
    { code: '600', name: '예술', hint: '미술·음악·만화' },
    { code: '700', name: '언어', hint: '' },
    { code: '800', name: '문학', hint: '소설·시·에세이' },
    { code: '900', name: '역사', hint: '역사·지리·전기' },
  ];
  const KDC_NAME = Object.fromEntries(KDC.map((k) => [k.code, k.name]));

  // 책등 색. 글자색은 배경과의 대비를 계산해 골랐다.
  const CLOTH = [
    { name: '솔잎색', bg: '#27483f', fg: '#f3efe2' },
    { name: '쪽빛', bg: '#1f3352', fg: '#f0ede4' },
    { name: '팥색', bg: '#7a2a2a', fg: '#f6ece0' },
    { name: '치자색', bg: '#c9962e', fg: '#1d1a12' },
    { name: '청록색', bg: '#2a676b', fg: '#f4f7f1' },
    { name: '가지색', bg: '#5a3d63', fg: '#f3ecf0' },
    { name: '감빛', bg: '#ab4a27', fg: '#fbf1e6' },
    { name: '회청색', bg: '#5c6c7c', fg: '#f7f7f4' },
    { name: '미색', bg: '#d8cdb4', fg: '#2a261c' },
    { name: '먹색', bg: '#2b2b30', fg: '#eceae4' },
    { name: '분홍색', bg: '#c98a9a', fg: '#2a1a1f' },
    { name: '쑥색', bg: '#8a9a5b', fg: '#1c2110' },
  ];

  const STATUS = { done: '다 읽음', reading: '읽는 중', want: '읽고 싶은 책' };
  const VIEWS = ['shelf', 'log', 'stats'];
  const LS_BOOKS = 'reading-log.books.v1';
  const LS_SETTINGS = 'reading-log.settings.v1';
  const LS_DRAFT = 'reading-log.draft.v1';
  let THIS_YEAR = new Date().getFullYear();
  // Opened on its own, outside Claude: everything is kept in this browser, and the page
  // may hand the browser a file itself.
  const STANDALONE = !(window.claude && typeof window.claude.use === 'function');

  /* ── Small helpers ──────────────────────────────────────────── */

  const $ = (sel, root = document) => root.querySelector(sel);
  const nf = new Intl.NumberFormat('ko-KR');
  const pad2 = (n) => String(n).padStart(2, '0');

  // Build an element. Text always goes in as text nodes, never as markup.
  function h(tag, attrs, ...kids) {
    const el = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (v == null || v === false) continue;
      if (k === 'class') el.className = v;
      else if (k === 'text') el.textContent = v;
      else if (k === 'style') for (const [p, val] of Object.entries(v)) el.style.setProperty(p, String(val));
      else if (k === 'data') for (const [p, val] of Object.entries(v)) el.dataset[p] = String(val);
      else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
      else el.setAttribute(k, v === true ? '' : String(v));
    }
    for (const kid of kids.flat(Infinity)) {
      if (kid == null || kid === false || kid === '') continue;
      el.append(kid);
    }
    return el;
  }

  const dateStr = (d) => `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
  const todayStr = () => dateStr(new Date());
  const isDate = (s) => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s);
  const utc = (s) => Date.UTC(+s.slice(0, 4), +s.slice(5, 7) - 1, +s.slice(8, 10));
  const daysBetween = (a, b) => Math.round((utc(b) - utc(a)) / 864e5);
  const shiftDays = (s, n) => {
    const d = new Date(utc(s) + n * 864e5);
    return `${d.getUTCFullYear()}-${pad2(d.getUTCMonth() + 1)}-${pad2(d.getUTCDate())}`;
  };
  const fmtDate = (s) => (isDate(s) ? s.replace(/-/g, '.') : '');
  const monthDay = (s) => `${+s.slice(5, 7)}.${+s.slice(8, 10)}`;

  function toInt(value, min, max) {
    const s = String(value).trim();
    if (!/^\d+$/.test(s)) return null;
    const n = parseInt(s, 10);
    return n >= min && n <= max ? n : null;
  }

  function hash(str) {
    let x = 2166136261;
    for (let i = 0; i < str.length; i++) {
      x ^= str.charCodeAt(i);
      x = Math.imul(x, 16777619);
    }
    return x >>> 0;
  }

  // Hand the browser a file to save (standalone only; inside Claude the downloads capability does this).
  function saveFile(filename, text, type) {
    const url = URL.createObjectURL(new Blob([text], { type }));
    const a = h('a', { href: url, download: filename, hidden: true });
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 30000);
  }

  const newId = () =>
    (window.crypto && crypto.randomUUID ? crypto.randomUUID() : 'b' + Date.now().toString(36) + Math.random().toString(36).slice(2, 10));

  /* ── Book shape ─────────────────────────────────────────────── */

  // Anything read from storage passes through here, so a damaged record cannot break rendering.
  function cleanBook(raw, id) {
    raw = raw && typeof raw === 'object' ? raw : {};
    const str = (v) => (typeof v === 'string' ? v : '');
    const num = (v) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? Math.round(v) : null);
    let rating = typeof raw.rating === 'number' && Number.isFinite(raw.rating) ? Math.round(raw.rating * 2) / 2 : 0;
    rating = Math.min(5, Math.max(0, rating));
    const quotes = Array.isArray(raw.quotes)
      ? raw.quotes
          .filter((q) => q && typeof q.text === 'string' && q.text.trim())
          .map((q) => ({ text: q.text, page: num(q.page) }))
      : [];
    return {
      id,
      title: str(raw.title),
      author: str(raw.author),
      publisher: str(raw.publisher),
      cls: KDC_NAME[raw.cls] ? raw.cls : '',
      status: STATUS[raw.status] ? raw.status : 'done',
      start: isDate(raw.start) ? raw.start : '',
      end: isDate(raw.end) ? raw.end : '',
      pages: num(raw.pages) || null,
      page: num(raw.page),
      rating,
      oneLine: str(raw.oneLine),
      review: str(raw.review),
      quotes,
      color: Number.isInteger(raw.color) && raw.color >= 0 && raw.color < CLOTH.length ? raw.color : null,
      createdAt: typeof raw.createdAt === 'number' ? raw.createdAt : 0,
      updatedAt: typeof raw.updatedAt === 'number' ? raw.updatedAt : 0,
    };
  }

  // The stored document: everything but the id (which is the document's name).
  function bookDoc(book) {
    const { id, example, ...doc } = book;
    return doc;
  }

  function cleanGoals(g) {
    const out = {};
    if (g && typeof g === 'object') {
      for (const [y, n] of Object.entries(g)) {
        if (/^\d{4}$/.test(y) && Number.isInteger(n) && n > 0 && n < 1000) out[y] = n;
      }
    }
    return out;
  }

  const clothOf = (book) => CLOTH[book.color != null ? book.color : hash(book.id) % CLOTH.length];
  const progressPct = (b) => (b.pages && b.page != null ? Math.min(100, Math.round((b.page / b.pages) * 100)) : null);

  function progressText(b) {
    const bits = [];
    const pct = progressPct(b);
    if (pct != null) bits.push(`${pct}%`, `${nf.format(b.page)} / ${nf.format(b.pages)}쪽`);
    else if (b.page != null) bits.push(`${nf.format(b.page)}쪽까지 읽음`);
    else bits.push('읽은 쪽을 아직 적지 않았어요');
    const today = todayStr();
    if (b.start && b.start <= today) bits.push(`${daysBetween(b.start, today) + 1}일째`);
    return bits.join(' · ');
  }

  function describe(b) {
    const bits = [b.title || '제목 없음'];
    if (b.author) bits.push(b.author);
    bits.push(STATUS[b.status]);
    if (b.status === 'done' && b.rating) bits.push(`별점 ${b.rating}점`);
    return bits.join(', ');
  }

  /* ── Example books (shown only while nothing is recorded) ───── */

  let EXAMPLES = null;
  function exampleBooks() {
    const t = todayStr();
    const list = [
      {
        key: 'sky', title: '하늘과 바람과 별과 시', author: '윤동주', cls: '800', status: 'done',
        start: shiftDays(t, -168), end: shiftDays(t, -160), pages: 160, rating: 5, color: 1,
        oneLine: '부끄러움을 아는 사람의 시는 오래 남는다.',
        review: '「서시」부터 「별 헤는 밤」까지 소리 내어 읽었다. 짧은 시인데도 한 편을 읽고 나면 한참 다음 장으로 넘어가지 못했다.\n\n시가 쓰인 때를 떠올리면 담담한 문장들이 더 무겁게 읽힌다.',
        quotes: [{ text: '죽는 날까지 하늘을 우러러\n한 점 부끄럼이 없기를,\n잎새에 이는 바람에도\n나는 괴로워했다.' }],
      },
      {
        key: 'prince', title: '어린 왕자', author: '생텍쥐페리', cls: '800', status: 'done',
        start: shiftDays(t, -118), end: shiftDays(t, -115), pages: 140, rating: 4.5, color: 3,
        oneLine: '어릴 때 읽은 책과 지금 읽은 책이 같은 책이 아니었다.',
        review: '여우가 나오는 장을 가장 오래 붙들고 있었다. 길들인다는 말이 예전에는 예쁘게만 들렸는데, 이번에는 책임이라는 말이 먼저 보였다.',
        quotes: [{ text: '가장 중요한 것은 눈에 보이지 않아.' }],
      },
      {
        key: 'baekbeom', title: '백범일지', author: '김구', cls: '900', status: 'done',
        start: shiftDays(t, -80), end: shiftDays(t, -52), pages: 460, rating: 5, color: 9,
        oneLine: '한 사람의 일기가 곧 한 시대의 기록이다.',
        review: '두꺼워서 한 달 가까이 걸렸다. 앞부분의 어린 시절 이야기가 뜻밖에 솔직해서 끝까지 읽을 수 있었다.',
        quotes: [{ text: '나는 우리나라가 세계에서 가장 아름다운 나라가 되기를 원한다.' }],
      },
      {
        key: 'wings', title: '날개', author: '이상', cls: '800', status: 'done',
        start: shiftDays(t, -24), end: shiftDays(t, -21), pages: 96, rating: 4, color: 2,
        oneLine: '첫 문장에서 이미 다 말하고 시작하는 소설.',
        review: '',
        quotes: [{ text: '날개야 다시 돋아라.\n날자. 날자. 날자. 한 번만 더 날자꾸나.' }],
      },
      {
        key: 'demian', title: '데미안', author: '헤르만 헤세', cls: '800', status: 'reading',
        start: shiftDays(t, -9), pages: 240, page: 152, color: 0,
        quotes: [{ text: '새는 알에서 나오려고 투쟁한다. 알은 세계이다.' }],
      },
      { key: 'origin', title: '종의 기원', author: '찰스 다윈', cls: '400', status: 'want', pages: 650, color: 11 },
      { key: 'analects', title: '논어', author: '공자', cls: '100', status: 'want', color: 8 },
    ];
    return list.map((o, i) => ({ ...cleanBook({ ...o, createdAt: i + 1 }, 'example-' + o.key), example: true }));
  }

  /* ── Store: account storage when the page has it, this browser otherwise ── */

  let readyResolve;
  const store = {
    mode: 'connecting', // 'connecting' | 'db' | 'local'
    why: '',            // why local: 'file' | 'unavailable' | 'slow' | 'readonly'
    loaded: false,      // a definitive read has answered
    late: false,        // still no definitive read after 10 s
    dead: false,        // the listener ended with an error
    books: [],
    goals: {},
    settingsKnown: false,
    col: null,
    settingsRef: null,
    localLeft: [],      // records found in this browser while the account store is in use
    unsubscribe: null,
    ready: null,
  };
  store.ready = new Promise((r) => { readyResolve = r; });

  function lsGet(key, fallback) {
    try {
      const v = localStorage.getItem(key);
      return v ? JSON.parse(v) : fallback;
    } catch (e) {
      return fallback;
    }
  }
  function lsSet(key, value) {
    try {
      localStorage.setItem(key, JSON.stringify(value));
      return true;
    } catch (e) {
      return false;
    }
  }
  function loadLocal() {
    const arr = lsGet(LS_BOOKS, []);
    return Array.isArray(arr) ? arr.filter((b) => b && typeof b.id === 'string').map((b) => cleanBook(b, b.id)) : [];
  }
  const packLocal = (books) => books.map((b) => ({ id: b.id, ...bookDoc(b) }));

  let warnedLocal = false;
  let askedToKeep = false;
  function persistLocal() {
    if (!lsSet(LS_BOOKS, packLocal(store.books))) {
      if (!warnedLocal) {
        warnedLocal = true;
        toast('이 브라우저에 저장할 수 없어요. 페이지를 닫으면 방금 적은 기록이 사라집니다.');
      }
      return;
    }
    // Once there is something to lose, ask the browser not to clear this site's storage on its own.
    if (STANDALONE && !askedToKeep && store.books.length) {
      askedToKeep = true;
      try {
        const s = navigator.storage;
        if (s && s.persisted && s.persist) s.persisted().then((kept) => kept || s.persist()).catch(() => {});
      } catch (e) { /* not offered by this browser */ }
    }
  }

  function startLocal(why) {
    store.mode = 'local';
    store.why = why;
    store.loaded = true;
    store.books = loadLocal();
    const s = lsGet(LS_SETTINGS, null);
    store.goals = cleanGoals(s && s.goals);
    store.settingsKnown = true;
    readyResolve();
    render();
  }

  function startDb(db, uid) {
    let col, settingsRef;
    try {
      // Each viewer's own subtree: private to them.
      col = db.collection('data/users/' + uid + '/shelf/books');
      settingsRef = db.doc('data/users/' + uid + '/settings');
    } catch (e) {
      if (store.mode === 'connecting') startLocal('unavailable');
      return;
    }
    Object.assign(store, {
      mode: 'db', why: '', col, settingsRef,
      loaded: false, late: false, dead: false,
      books: [], goals: {}, settingsKnown: false,
      localLeft: loadLocal(),
    });
    readyResolve();
    const timer = setTimeout(() => {
      if (!store.loaded && !store.dead) { store.late = true; render(); }
    }, 10000);

    const offBooks = col.onSnapshot(
      (snap) => {
        if (store.mode !== 'db') return;
        store.books = snap.docs.map((d) => cleanBook(d.data(), d.id));
        if (!snap.metadata.fromCache) {
          clearTimeout(timer);
          store.loaded = true;
          store.late = false;
        }
        render();
      },
      () => {
        clearTimeout(timer);
        store.dead = true;
        render();
      },
    );
    const offSettings = settingsRef.onSnapshot(
      (snap) => {
        if (store.mode !== 'db') return;
        const data = snap.exists ? snap.data() : null;
        store.goals = cleanGoals(data && data.goals);
        if (!snap.metadata.fromCache) store.settingsKnown = true;
        render();
      },
      () => {},
    );
    store.unsubscribe = () => {
      clearTimeout(timer);
      for (const off of [offBooks, offSettings]) if (typeof off === 'function') off();
    };
    render();
  }

  let downloads = null;
  function connect() {
    const c = window.claude;
    if (!c || typeof c.use !== 'function') return startLocal('file');
    // If the account store has not answered in 10 s, work in this browser meanwhile.
    const slow = setTimeout(() => { if (store.mode === 'connecting') startLocal('slow'); }, 10000);
    Promise.all([c.use('db'), c.use('user')])
      .then(async ([db, user]) => {
        const uid = db && user ? await user.id() : null;
        clearTimeout(slow);
        if (db && uid) startDb(db, uid);
        else if (store.mode === 'connecting') startLocal('unavailable');
        else { store.why = 'unavailable'; render(); }
      })
      .catch(() => {
        clearTimeout(slow);
        if (store.mode === 'connecting') startLocal('unavailable');
      });
    Promise.resolve(c.use('downloads'))
      .then((d) => { downloads = d || null; paintExportButton(); })
      .catch(() => {});
  }

  const getBook = (id) => store.books.find((b) => b.id === id) || null;

  async function whenReady() {
    if (store.mode === 'connecting') await store.ready;
  }

  // A transient failure gets one retry after a short random wait.
  async function dbWrite(fn) {
    try {
      return await fn();
    } catch (e) {
      if (!e || e.code !== 'unavailable') throw e;
      await new Promise((r) => setTimeout(r, 400 + Math.random() * 600));
      return await fn();
    }
  }

  function explain(e, what) {
    const code = e && e.code;
    if (code === 'quota_exceeded') return '저장 공간이 가득 찼어요. 필요 없는 기록을 지운 뒤 다시 시도해 주세요.';
    if (code === 'resource_exhausted') return '요청이 너무 잦아요. 잠시 뒤에 다시 시도해 주세요.';
    return `${what} 못했어요. 잠시 뒤에 다시 시도해 주세요.`;
  }

  async function createBook(book) {
    await whenReady();
    if (store.mode === 'db') {
      try {
        await dbWrite(() => store.col.doc(book.id).set(bookDoc(book)));
        return true;
      } catch (e) {
        // A viewer who may not write to the store keeps their records in this browser instead.
        if (e && e.code === 'invalid_argument' && store.books.length === 0) {
          if (store.unsubscribe) store.unsubscribe();
          store.mode = 'local';
          store.why = 'readonly';
          store.loaded = true;
          store.localLeft = [];
          store.books = loadLocal();
          const s = lsGet(LS_SETTINGS, null);
          store.goals = cleanGoals(s && s.goals);
          store.settingsKnown = true;
        } else {
          toast(explain(e, '저장하지'));
          return false;
        }
      }
    }
    store.books = [...store.books.filter((b) => b.id !== book.id), book];
    persistLocal();
    render();
    return true;
  }

  async function patchBook(id, patch) {
    await whenReady();
    if (store.mode === 'db') {
      try {
        await dbWrite(() => store.col.doc(id).update(patch));
        return true;
      } catch (e) {
        toast(e && e.code === 'invalid_argument' ? '이 기록을 찾을 수 없어요. 다른 기기에서 지웠을 수 있어요.' : explain(e, '저장하지'));
        return false;
      }
    }
    if (!store.books.some((b) => b.id === id)) {
      toast('이 기록을 찾을 수 없어요. 다른 탭에서 지웠을 수 있어요.');
      return false;
    }
    store.books = store.books.map((b) => (b.id === id ? { ...b, ...patch } : b));
    persistLocal();
    render();
    return true;
  }

  async function removeBook(id) {
    await whenReady();
    if (store.mode === 'db') {
      try {
        await dbWrite(() => store.col.doc(id).delete());
        return true;
      } catch (e) {
        toast(explain(e, '삭제하지'));
        return false;
      }
    }
    store.books = store.books.filter((b) => b.id !== id);
    persistLocal();
    render();
    return true;
  }

  async function saveGoal(year, n) {
    await whenReady();
    const goals = { ...store.goals };
    if (n) goals[year] = n;
    else delete goals[year];
    if (store.mode === 'db') {
      if (!store.settingsKnown) {
        toast('설정을 아직 불러오는 중이에요. 잠시 뒤에 다시 시도해 주세요.');
        return false;
      }
      try {
        await dbWrite(() => store.settingsRef.set({ goals }));
        return true;
      } catch (e) {
        toast(explain(e, '목표를 저장하지'));
        return false;
      }
    }
    store.goals = goals;
    lsSet(LS_SETTINGS, { goals });
    render();
    return true;
  }

  // Move records kept in this browser into the account store, one write at a time.
  let migrating = false;
  async function migrateLocal() {
    if (migrating || store.mode !== 'db') return;
    migrating = true;
    const left = store.localLeft.slice();
    let moved = 0;
    for (const b of left) {
      if (!store.books.some((x) => x.id === b.id)) {
        try {
          await dbWrite(() => store.col.doc(b.id).set(bookDoc(b)));
        } catch (e) {
          toast(explain(e, '기록을 옮기지'));
          break;
        }
      }
      moved++;
    }
    store.localLeft = left.slice(moved);
    lsSet(LS_BOOKS, packLocal(store.localLeft));
    migrating = false;
    if (moved) toast(`${moved}권을 내 계정으로 옮겼어요.`);
    render();
  }

  /* ── UI state ───────────────────────────────────────────────── */

  const ui = { view: 'shelf', q: '', status: 'all', sort: 'recent', year: THIS_YEAR, table: false, recordId: null, confirmDelete: false };
  const form = { id: null, initial: '', quoteSeq: 0 };
  let restore = null;

  function current() {
    const waiting = store.mode === 'connecting' || (store.mode === 'db' && !store.loaded && !store.dead && store.books.length === 0);
    const example = !waiting && store.loaded && !store.dead && store.books.length === 0;
    if (example && !EXAMPLES) EXAMPLES = exampleBooks();
    return { books: example ? EXAMPLES : store.books, example, waiting };
  }

  function matchQuery(b) {
    if (!ui.q) return true;
    return [b.title, b.author, b.publisher, b.oneLine, b.review, ...b.quotes.map((q) => q.text)].join('\n').toLowerCase().includes(ui.q);
  }

  // Keep keyboard focus on the same item when a list is rebuilt.
  function grabFocus() {
    const a = document.activeElement;
    return a && a.dataset && a.dataset.fk ? { el: a, fk: a.dataset.fk } : null;
  }
  function giveFocus(g) {
    if (!g || g.el.isConnected) return;
    const el = document.querySelector(`[data-fk="${CSS.escape(g.fk)}"]`);
    if (el) el.focus({ preventScroll: true });
  }

  let raf = 0;
  let paintedDay = '';
  function render(sync) {
    if (sync) {
      if (raf) cancelAnimationFrame(raf);
      raf = 0;
      paint();
    } else if (!raf) {
      raf = requestAnimationFrame(() => { raf = 0; paint(); });
    }
  }

  function paint() {
    // The year can turn while the page stays open: the new year then gets its own shelf.
    paintedDay = todayStr();
    const year = new Date().getFullYear();
    if (year !== THIS_YEAR) {
      if (ui.year === THIS_YEAR) ui.year = year;
      THIS_YEAR = year;
    }
    const cur = current();
    paintMasthead(cur);
    paintNotices(cur);
    paintFilters(cur);
    if (ui.view === 'shelf') paintShelf(cur);
    else if (ui.view === 'log') paintLog(cur);
    else paintStats(cur);
    paintRecord(cur);
    paintFoot();
    maybeRestore(cur);
  }

  /* ── Masthead, notices, filters, footer ─────────────────────── */

  function paintMasthead({ books, example, waiting }) {
    const head = $('#tally-head');
    const sub = $('#tally-sub');
    const goalBox = $('#goal-line');
    // The line under the heading only introduces the page, while it shows examples.
    sub.hidden = !example;
    if (waiting) {
      head.textContent = '기록을 불러오는 중이에요';
      sub.textContent = '';
      goalBox.hidden = true;
      return;
    }
    if (example) {
      head.textContent = '읽은 책을 한 권씩 꽂아 보세요';
      sub.textContent = '책등은 쪽수만큼 두꺼워집니다. 책마다 별점과 감상, 인상 깊은 구절을 남길 수 있어요.';
      goalBox.hidden = true;
      return;
    }
    const y = String(THIS_YEAR);
    const done = books.filter((b) => b.status === 'done' && b.end.slice(0, 4) === y);
    if (done.length) head.replaceChildren('올해 ', h('span', { class: 'num', text: String(done.length) }), '권을 읽었어요');
    else head.textContent = '올해는 아직 다 읽은 책이 없어요';

    sub.textContent = '';

    const goal = store.goals[y];
    const meter = $('#mast-meter');
    goalBox.hidden = false;
    meter.hidden = !goal;
    if (goal) {
      const pct = Math.min(100, Math.round((done.length / goal) * 100));
      meter.firstElementChild.style.width = pct + '%';
      meter.setAttribute('aria-valuenow', String(pct));
      $('#mast-goal-text').textContent =
        done.length >= goal ? `올해 목표 ${goal}권을 채웠어요` : `올해 목표 ${goal}권 중 ${done.length}권`;
      $('#mast-goal-link').textContent = '목표 바꾸기';
    } else {
      $('#mast-goal-text').textContent = '';
      $('#mast-goal-link').textContent = '올해 목표 정하기';
    }
  }

  let noticeSig = '';
  function paintNotices({ example }) {
    const items = [];
    if (store.mode === 'db' && store.dead) {
      items.push({ k: 'dead', text: '지금은 기록 저장소에 연결할 수 없어요. 보이는 내용이 최신이 아닐 수 있고, 새로 적은 내용은 저장되지 않을 수 있습니다.' });
    } else if (store.mode === 'db' && store.late && !store.loaded) {
      items.push({ k: 'late', text: '기록을 아직 다 불러오지 못했어요. 보이는 내용이 최신이 아닐 수 있습니다.' });
    }
    if (store.mode === 'local' && store.why !== 'file') {
      items.push({
        k: 'local-' + store.why,
        text: store.why === 'readonly'
          ? '이 계정으로는 저장소에 기록할 수 없어, 지금 적는 내용은 이 브라우저에만 저장됩니다.'
          : '계정 저장소에 연결하지 못했어요. 지금 적는 내용은 이 브라우저에만 저장됩니다.',
      });
    }
    if (store.mode === 'db' && store.localLeft.length) {
      items.push({
        k: 'left-' + store.localLeft.length,
        text: `이 브라우저에만 저장된 기록 ${store.localLeft.length}권이 있어요.`,
        action: { label: '내 계정으로 옮기기', run: migrateLocal },
      });
    }
    if (example) {
      items.push({
        k: 'example', tone: 'example',
        text: '아직 기록한 책이 없어요. 아래 책들은 예시이고, 첫 책을 기록하면 사라집니다.',
        action: { label: '첫 책 기록하기', run: () => openForm(null) },
      });
    }
    const sig = items.map((i) => i.k).join('|');
    if (sig === noticeSig) return;
    noticeSig = sig;
    $('#notices').replaceChildren(
      ...items.map((it) =>
        h('div', { class: 'notice' + (it.tone ? ' ' + it.tone : '') },
          h('p', { text: it.text }),
          it.action && h('button', { type: 'button', class: 'btn btn-small' + (it.tone ? ' btn-primary' : ''), text: it.action.label, onclick: it.action.run }),
        ),
      ),
    );
  }

  function paintFilters({ books }) {
    const counts = { all: 0, done: 0, reading: 0, want: 0 };
    for (const b of books) {
      if (!matchQuery(b)) continue;
      counts.all++;
      counts[b.status]++;
    }
    for (const btn of document.querySelectorAll('#status-seg button')) {
      btn.setAttribute('aria-pressed', String(btn.dataset.status === ui.status));
      btn.querySelector('span').textContent = String(counts[btn.dataset.status]);
    }
    $('#filters').hidden = ui.view === 'stats';
  }

  function paintFoot() {
    $('#store-note').textContent =
      store.mode === 'db'
        ? '기록은 내 계정에 저장되고, 이 페이지를 함께 보는 다른 사람에게는 보이지 않습니다.'
        : store.mode === 'local'
          ? STANDALONE
            ? '책을 기록하면 바로 이 브라우저에 저장되고, 사이트를 닫았다 다시 열어도 그대로 있어요. 다른 기기나 브라우저에서는 보이지 않고, 브라우저의 사이트 데이터를 지우면 함께 사라지니 가끔 백업 파일로 사본을 받아 두세요.'
            : '기록은 이 브라우저에만 저장됩니다. 다른 기기나 브라우저에서는 보이지 않아요.'
          : '';
    $('#backup-tools').hidden = !(STANDALONE && store.mode === 'local');
    $('#backup-save').disabled = store.books.length === 0;
  }

  /* ── Shelf ──────────────────────────────────────────────────── */

  const narrow = window.matchMedia('(max-width: 560px)');
  let slotH = narrow.matches ? 184 : 216;
  let risen = false;

  const SPINE_SIZES = [14, 13, 12, 11];
  const SPINE_LINE = 1.32; // line-height of .spine-title: one column of title is this × font-size wide
  const SPINE_PAD = 12;    // clear cloth beside the title, both sides together
  const SPINE_MAX = 78;    // widest a spine may grow to hold a long title
  const NOW_SLOT = 168;
  const fitCache = new Map();
  let fitBox = null;

  // One- and two-digit numbers stand upright in vertical text, as on a printed spine.
  const titleNodes = (text) =>
    text.split(/(\d+)/).filter(Boolean).map((part) => (/^\d{1,2}$/.test(part) ? h('span', { class: 'tcy', text: part }) : part));

  // Vertical type cannot be sized by arithmetic: how far each letter advances depends on
  // the font that actually loaded. So titles are laid out off-screen exactly as a spine
  // sets them and their real size is read back. One layout pass covers every job.
  function measure(jobs) {
    if (!fitBox) {
      fitBox = h('div', { class: 'fit', 'aria-hidden': 'true' });
      document.body.append(fitBox);
    }
    const els = jobs.map((j) => (j.author
      ? h('span', { class: 'spine-author', text: j.text })
      : h('span', { class: 'spine-title', style: { '--fs': j.fs + 'px', '--avail': j.avail + 'px' } }, titleNodes(j.text))));
    fitBox.replaceChildren(...els);
    const out = els.map((el) => {
      const r = el.getBoundingClientRect();
      return { across: Math.ceil(r.width - 0.01), along: Math.ceil(r.height - 0.01) };
    });
    fitBox.replaceChildren();
    return out;
  }

  // What is settled about a spine before its title is fitted: thickness from the page
  // count, and a height that varies a little from book to book.
  function spineBase(book, slot, tall) {
    const hgt = Math.round(slot * (tall ? 0.92 : 0.8 + ((hash(book.id) % 1000) / 1000) * 0.14));
    const w0 = Math.max(32, Math.min(72, book.pages ? Math.round(22 + book.pages / 13) : 38));
    const author = book.author.trim();
    const title = book.title.trim() || '제목 없음';
    // Height left for the title: top and bottom padding, the call-number label, some slack.
    const avail = hgt - 12 - 7 - (book.cls || author ? 34 : 0) - 6;
    return { hgt, w0, avail, title, author, key: [hgt, w0, avail, title, author].join('\u0001') };
  }

  // The longest opening of a title that still fits the widest spine at the smallest size.
  function clampTitle(title, size, avail) {
    const chars = Array.from(title);
    const cut = (n) => chars.slice(0, n).join('').trim() + '…';
    const fits = (n) => measure([{ text: cut(n), fs: size, avail }])[0].across + SPINE_PAD <= SPINE_MAX;
    let lo = 1;
    let hi = Math.max(1, chars.length - 1);
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (fits(mid)) lo = mid;
      else hi = mid - 1;
    }
    return cut(lo);
  }

  // The title in the fewest columns, then in the largest type, that fits the spine as
  // it is; failing that, a wider spine; failing that, the title is cut short.
  function solveFit(b, sized, authorBox) {
    const cols = (i) => Math.max(1, Math.round(sized[i].across / (SPINE_SIZES[i] * SPINE_LINE)));
    const best = (from, room) => {
      let pick = -1;
      for (let i = from; i < sized.length; i++) {
        if (sized[i].across + SPINE_PAD <= room && (pick < 0 || cols(i) < cols(pick))) pick = i;
      }
      return pick;
    };
    let w = b.w0;
    let pick = best(0, b.w0);
    if (pick < 0) {
      pick = best(1, SPINE_MAX);
      if (pick >= 0) w = sized[pick].across + SPINE_PAD;
    }
    if (pick < 0) {
      const size = SPINE_SIZES[SPINE_SIZES.length - 1];
      return { hgt: b.hgt, w: SPINE_MAX, fs: size, avail: b.avail, text: clampTitle(b.title, size, b.avail), showAuthor: false };
    }
    // The author's name goes on the spine only under a one-column title with room to spare.
    const showAuthor = cols(pick) === 1 && !!b.author && authorBox.along >= 8 && authorBox.along <= 72
      && sized[pick].along + authorBox.along + 14 <= b.avail;
    return { hgt: b.hgt, w, fs: SPINE_SIZES[pick], avail: b.avail, text: b.title, showAuthor };
  }

  // Fit every spine about to be drawn in one go. items: [{ book, slot, tall }]
  function primeFits(items) {
    if (fitCache.size > 4000) fitCache.clear();
    const todo = new Map();
    for (const it of items) {
      const b = spineBase(it.book, it.slot, it.tall);
      if (!fitCache.has(b.key)) todo.set(b.key, b);
    }
    if (!todo.size) return;
    const bases = [...todo.values()];
    const per = SPINE_SIZES.length + 1;
    const jobs = [];
    for (const b of bases) {
      for (const size of SPINE_SIZES) jobs.push({ text: b.title, fs: size, avail: b.avail });
      jobs.push({ text: b.author || '.', author: true });
    }
    const sizes = measure(jobs);
    bases.forEach((b, i) => fitCache.set(b.key, solveFit(b, sizes.slice(i * per, i * per + per - 1), sizes[i * per + per - 1])));
  }

  function spineGeom(book, slot, tall) {
    const b = spineBase(book, slot, tall);
    if (!fitCache.has(b.key)) primeFits([{ book, slot, tall }]);
    return fitCache.get(b.key);
  }

  function labelEl(book) {
    const initial = book.author.trim().charAt(0);
    if (!book.cls && !initial) return null;
    return h('span', { class: 'spine-label', 'aria-hidden': 'true' }, book.cls && h('span', { text: book.cls }), initial && h('span', { text: initial }));
  }

  function dressSpine(el, book, g) {
    el.style.setProperty('--w', g.w + 'px');
    el.style.setProperty('--h', g.hgt + 'px');
    el.replaceChildren(...[
      h('span', { class: 'spine-title', style: { '--fs': g.fs + 'px', '--avail': g.avail + 'px' } }, titleNodes(g.text)),
      g.showAuthor && h('span', { class: 'spine-author', text: book.author.trim() }),
      labelEl(book),
    ].filter(Boolean));
  }

  function spineEl(book, index, slot, tall) {
    const cloth = clothOf(book);
    const pct = progressPct(book);
    const cls = 'spine' + (book.status === 'want' ? ' ghost' : '') + (book.status === 'reading' ? ' reading' : '');
    const el = h('button', {
      type: 'button', class: cls, title: book.title, 'aria-label': describe(book),
      data: { fk: 'spine-' + book.id },
      style: { '--c': cloth.bg, '--t': cloth.fg, '--i': Math.min(index, 40), '--p': (pct || 0) / 100 },
      onclick: () => openRecord(book.id),
    });
    el.fit = { book, slot: slot || slotH, tall: !!tall };
    dressSpine(el, book, spineGeom(book, el.fit.slot, el.fit.tall));
    return el;
  }

  // Web fonts can arrive after spines are on screen; fit them again in place when they do.
  function refitSpines() {
    fitCache.clear();
    const els = Array.from(document.querySelectorAll('.spine')).filter((el) => el.fit);
    if (!els.length) return;
    primeFits(els.map((el) => el.fit));
    for (const el of els) dressSpine(el, el.fit.book, spineGeom(el.fit.book, el.fit.slot, el.fit.tall));
  }

  // Hold the first shelf back for a moment until the spine typeface is in, so spines
  // are not fitted twice in front of the reader.
  let fontGate = 'idle';
  function fontsPending(books) {
    if (fontGate === 'open') return false;
    if (fontGate === 'waiting') return true;
    fontGate = 'open';
    const fonts = document.fonts;
    if (!fonts || typeof fonts.load !== 'function' || typeof fonts.check !== 'function') return false;
    const text = books.map((b) => b.title).join(' ').slice(0, 2000) || '가';
    try {
      if (fonts.check('600 14px Hahmlet', text)) return false;
    } catch (e) {
      return false;
    }
    fontGate = 'waiting';
    const open = () => {
      if (fontGate === 'open') return;
      fontGate = 'open';
      render();
    };
    fonts.load('600 14px Hahmlet', text).then(open, open);
    setTimeout(open, 900);
    return true;
  }

  const slotOf = (el) => h('div', { class: 'slot' }, el);

  function bay(title, sub, kids, example) {
    return h('section', { class: 'bay' },
      h('div', { class: 'bay-head' }, h('h2', { text: title }), sub && h('p', { text: sub }), example && h('span', { class: 'chip ex', text: '예시' })),
      h('div', { class: 'shelf', style: { '--slot': slotH + 'px' } }, kids),
    );
  }

  function addSlot() {
    return slotOf(
      h('button', { type: 'button', class: 'spine add', 'aria-label': '책 기록하기', data: { fk: 'spine-add' }, onclick: () => openForm(null) },
        h('span', { class: 'spine-plus', 'aria-hidden': 'true', text: '＋' }),
        h('span', { class: 'spine-title', text: '책 꽂기' }),
      ),
    );
  }

  function skeletonBay() {
    const sizes = [[34, .9], [46, .82], [30, .94], [52, .86], [38, .8], [42, .92]];
    return h('section', { class: 'bay', 'aria-busy': 'true' },
      h('div', { class: 'bay-head' }, h('p', { text: '기록을 불러오는 중…' })),
      h('div', { class: 'shelf', style: { '--slot': slotH + 'px' } },
        sizes.map(([w, r]) => slotOf(h('div', { class: 'spine skel', 'aria-hidden': 'true', style: { '--w': w + 'px', '--h': Math.round(slotH * r) + 'px' } }))),
      ),
    );
  }

  function paintShelf({ books, example, waiting }) {
    const root = $('#shelves');
    const nowWrap = $('#now-wrap');
    if (waiting || fontsPending(books)) {
      nowWrap.hidden = true;
      root.replaceChildren(skeletonBay());
      return;
    }
    const focus = grabFocus();
    const hit = books.filter(matchQuery);
    const show = (s) => ui.status === 'all' || ui.status === s;
    primeFits(hit.filter((b) => show(b.status)).map((book) => (book.status === 'reading' ? { book, slot: NOW_SLOT, tall: true } : { book, slot: slotH })));

    const reading = show('reading')
      ? hit.filter((b) => b.status === 'reading').sort((a, b) => b.start.localeCompare(a.start) || b.createdAt - a.createdAt)
      : [];
    paintNow(reading, example);
    nowWrap.hidden = reading.length === 0;
    $('#now-sub').textContent = `${reading.length}권` + (example ? ' · 예시' : '');

    const bays = [];
    let index = 0;
    if (show('done')) {
      const groups = new Map();
      for (const b of hit) {
        if (b.status !== 'done') continue;
        const y = b.end ? b.end.slice(0, 4) : '';
        if (!groups.has(y)) groups.set(y, []);
        groups.get(y).push(b);
      }
      const addYear = ui.q ? null : String(THIS_YEAR);
      if (addYear && !groups.has(addYear)) groups.set(addYear, []);
      const years = [...groups.keys()].sort((a, b) => (a === '' ? 1 : b === '' ? -1 : b.localeCompare(a)));
      for (const y of years) {
        const list = groups.get(y).sort((a, b) => a.end.localeCompare(b.end) || a.createdAt - b.createdAt);
        const pages = list.reduce((s, b) => s + (b.pages || 0), 0);
        const sub = list.length ? `${list.length}권` + (pages ? ` · ${nf.format(pages)}쪽` : '') : '아직 꽂힌 책이 없어요';
        const kids = list.map((b) => slotOf(spineEl(b, index++)));
        if (y === addYear) kids.push(addSlot());
        bays.push(bay(y ? `${y}년` : '읽은 날을 적지 않은 책', sub, kids, example && list.length > 0));
      }
    }
    if (show('want')) {
      const want = hit.filter((b) => b.status === 'want').sort((a, b) => a.createdAt - b.createdAt);
      if (want.length) bays.push(bay('읽고 싶은 책', `${want.length}권`, want.map((b) => slotOf(spineEl(b, index++))), example));
    }
    if (!bays.length && !reading.length) {
      const typed = $('#q').value.trim();
      bays.push(h('p', { class: 'empty', text: typed ? `“${typed}”에 맞는 책이 없어요.` : '이 상태의 책이 아직 없어요.' }));
    }
    root.replaceChildren(...bays);
    if (!risen && index) {
      risen = true;
      root.classList.add('rise');
      setTimeout(() => root.classList.remove('rise'), 1500);
    }
    giveFocus(focus);
  }

  // Reading-now cards are updated in place so a page number being typed is never lost.
  function paintNow(list, example) {
    const root = $('#now');
    const seen = new Set();
    list.forEach((book, i) => {
      seen.add(book.id);
      let card = Array.from(root.children).find((el) => el.dataset.id === book.id);
      if (!card) card = buildNowCard(book.id);
      fillNowCard(card, book, example);
      if (root.children[i] !== card) root.insertBefore(card, root.children[i] || null);
    });
    for (const el of Array.from(root.children)) if (!seen.has(el.dataset.id)) el.remove();
  }

  function buildNowCard(id) {
    const input = h('input', { type: 'number', inputmode: 'numeric', min: '0', id: 'now-page-' + id, class: 'now-input', autocomplete: 'off' });
    const save = h('button', { type: 'submit', class: 'btn btn-small', text: '쪽수 기록' });
    const pageForm = h('form', { class: 'now-form', novalidate: true }, h('label', { for: input.id, text: '읽은 쪽' }), input, save);
    const finish = h('button', { type: 'button', class: 'btn btn-small btn-quiet', text: '다 읽었어요', onclick: () => finishBook(id) });
    const card = h('article', { class: 'now-card', data: { id } },
      h('div', { class: 'now-bay' }),
      h('div', { class: 'now-body' },
        h('button', { type: 'button', class: 'now-title', data: { fk: 'now-title-' + id }, onclick: () => openRecord(id) }),
        h('p', { class: 'now-meta' }),
        h('div', { class: 'meter', role: 'progressbar', 'aria-valuemin': '0', 'aria-valuemax': '100' }, h('span')),
        h('p', { class: 'now-progress' }),
        h('div', { class: 'now-actions' }, pageForm, finish),
      ),
    );
    pageForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      const book = getBook(id);
      if (!book) return;
      let n = toInt(input.value, 0, 99999);
      if (n == null) {
        toast('읽은 쪽을 숫자로 적어 주세요.');
        input.focus();
        return;
      }
      if (book.pages && n > book.pages) n = book.pages;
      if (n === book.page) {
        toast('이미 기록한 쪽수예요.');
        return;
      }
      save.disabled = true;
      const ok = await patchBook(id, { page: n, updatedAt: Date.now() });
      save.disabled = false;
      if (!ok) return;
      input.value = String(n);
      if (book.pages && n >= book.pages) toast('마지막 쪽까지 읽으셨네요.', { label: '완독으로 표시', run: () => finishBook(id) });
      else toast(`${nf.format(n)}쪽까지 읽었다고 기록했어요.`);
    });
    return card;
  }

  function fillNowCard(card, book, example) {
    $('.now-bay', card).replaceChildren(spineEl(book, 0, NOW_SLOT, true));
    $('.now-title', card).textContent = book.title || '제목 없음';
    const meta = [book.author, book.publisher].filter(Boolean).join(' · ');
    $('.now-meta', card).textContent = meta;
    $('.now-meta', card).hidden = !meta;
    const pct = progressPct(book);
    const meter = $('.meter', card);
    meter.hidden = pct == null;
    if (pct != null) {
      meter.firstElementChild.style.width = pct + '%';
      meter.setAttribute('aria-valuenow', String(pct));
      meter.setAttribute('aria-label', `${book.title} 진행률`);
    }
    $('.now-progress', card).textContent = progressText(book);
    const input = $('.now-input', card);
    if (document.activeElement !== input) input.value = book.page != null ? String(book.page) : '';
    if (book.pages) input.max = String(book.pages);
    else input.removeAttribute('max');
    $('.now-actions', card).hidden = !!example;
  }

  async function finishBook(id) {
    const b = getBook(id);
    if (!b) return;
    const patch = { status: 'done', end: todayStr(), updatedAt: Date.now() };
    if (b.pages) patch.page = b.pages;
    if (b.start && b.start > patch.end) patch.start = patch.end;
    if (await patchBook(id, patch)) toast('완독으로 표시했어요. 별점과 감상을 남겨 보세요.', { label: '기록 쓰기', run: () => openForm(id) });
  }

  async function startBook(id) {
    const b = getBook(id);
    if (!b) return;
    if (await patchBook(id, { status: 'reading', start: todayStr(), updatedAt: Date.now() })) toast('읽는 중인 책으로 옮겼어요.');
  }

  /* ── Ledger ─────────────────────────────────────────────────── */

  const starsEl = (v, label) => h('span', { class: 'stars', role: 'img', 'aria-label': label || `별점 ${v}점`, style: { '--v': v } });

  function sortBooks(list) {
    const rank = { reading: 0, done: 1, want: 2 };
    const recent = (a, b) => rank[a.status] - rank[b.status] || b.end.localeCompare(a.end) || b.createdAt - a.createdAt;
    const by = {
      recent,
      oldest: (a, b) => {
        const ra = a.status === 'done' ? 0 : rank[a.status] + 1;
        const rb = b.status === 'done' ? 0 : rank[b.status] + 1;
        return ra - rb || (a.end || '9999').localeCompare(b.end || '9999') || a.createdAt - b.createdAt;
      },
      title: (a, b) => a.title.localeCompare(b.title, 'ko') || recent(a, b),
      rating: (a, b) => b.rating - a.rating || recent(a, b),
    };
    return list.slice().sort(by[ui.sort] || recent);
  }

  // Finished books are numbered in the order they were read.
  function numbering(books) {
    const done = books
      .filter((b) => b.status === 'done')
      .sort((a, b) => (a.end || '9999').localeCompare(b.end || '9999') || a.createdAt - b.createdAt);
    return new Map(done.map((b, i) => [b.id, i + 1]));
  }

  function paintLog({ books, example, waiting }) {
    const body = $('#log-body');
    const emptyEl = $('#log-empty');
    const focus = grabFocus();
    const rows = waiting ? [] : sortBooks(books.filter((b) => matchQuery(b) && (ui.status === 'all' || ui.status === b.status)));
    const numbers = numbering(books);
    body.replaceChildren(
      ...rows.map((b) => {
        const date = b.status === 'done' ? fmtDate(b.end) || '날짜 없음' : b.status === 'reading' ? '읽는 중' : '–';
        const check =
          b.status === 'done'
            ? h('span', { class: 'seal sm', role: 'img', 'aria-label': '다 읽음', text: '완독' })
            : b.status === 'reading'
              ? h('span', { class: 'pill reading', text: progressPct(b) != null ? `${progressPct(b)}%` : '읽는 중' })
              : h('span', { class: 'pill want', text: '예정' });
        const by = [b.author, b.publisher].filter(Boolean).join(' · ');
        return h('tr', { onclick: (e) => { if (!e.target.closest('button')) openRecord(b.id); } },
          h('td', { class: 'c-no', text: numbers.has(b.id) ? String(numbers.get(b.id)) : '–' }),
          h('td', { class: 'c-date', text: date }),
          h('td', null,
            h('button', { type: 'button', class: 'row-title', data: { fk: 'row-' + b.id }, text: b.title || '제목 없음', onclick: () => openRecord(b.id) }),
            by && h('span', { class: 'row-author', text: by }),
          ),
          h('td', { class: 'c-cls', text: b.cls ? `${b.cls} ${KDC_NAME[b.cls]}` : '–' }),
          h('td', { class: 'c-rate' }, b.status === 'done' && b.rating ? [starsEl(b.rating), h('span', { class: 'rate-num', 'aria-hidden': 'true', text: b.rating.toFixed(1) })] : '–'),
          h('td', { class: 'c-one', text: b.oneLine }),
          h('td', { class: 'c-check' }, check),
        );
      }),
    );
    $('.table-wrap', $('#view-log')).hidden = rows.length === 0;
    emptyEl.hidden = rows.length > 0;
    if (!rows.length) {
      const typed = $('#q').value.trim();
      emptyEl.textContent = waiting ? '기록을 불러오는 중…' : typed ? `“${typed}”에 맞는 기록이 없어요.` : '이 상태의 기록이 아직 없어요.';
    }
    $('#sort').value = ui.sort;
    $('#export-btn').disabled = example || waiting || !books.length;
    giveFocus(focus);
  }

  function paintExportButton() {
    $('#export-btn').textContent = downloads || STANDALONE ? 'CSV로 내보내기' : '표 복사';
  }

  function exportRows(books) {
    const head = ['제목', '지은이', '출판사', '분류', '상태', '읽기 시작한 날', '다 읽은 날', '전체 쪽수', '읽은 쪽', '별점', '한 줄 평', '감상', '인상 깊은 구절'];
    const rows = sortBooks(books).map((b) => [
      b.title, b.author, b.publisher,
      b.cls ? `${b.cls} ${KDC_NAME[b.cls]}` : '',
      STATUS[b.status],
      b.status === 'want' ? '' : b.start,
      b.status === 'done' ? b.end : '',
      b.pages != null ? b.pages : '',
      b.status === 'reading' && b.page != null ? b.page : '',
      b.status === 'done' && b.rating ? b.rating : '',
      b.oneLine, b.review,
      b.quotes.map((q) => q.text + (q.page != null ? ` (${q.page}쪽)` : '')).join(' / '),
    ]);
    return [head, ...rows];
  }

  async function exportLog() {
    const { books, example } = current();
    if (example || !books.length) return;
    const rows = exportRows(books);
    if (downloads || STANDALONE) {
      const cell = (v) => {
        const s = String(v);
        return /[",\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
      };
      const csv = '\ufeff' + rows.map((r) => r.map(cell).join(',')).join('\r\n');
      const filename = `독서기록장-${todayStr()}.csv`;
      if (!downloads) {
        saveFile(filename, csv, 'text/csv;charset=utf-8');
        toast('CSV 파일로 내보냈어요.');
        return;
      }
      try {
        await downloads.save({ filename, data: csv });
        toast('CSV 파일로 내보냈어요.');
      } catch (e) {
        const code = e && e.code;
        if (code === 'declined') return;
        toast(code === 'rate_limited' ? '저장 확인 창이 이미 열려 있어요.' : '파일로 내보내지 못했어요.');
      }
      return;
    }
    const tsv = rows.map((r) => r.map((v) => String(v).replace(/[\t\r\n]+/g, ' ')).join('\t')).join('\n');
    try {
      await navigator.clipboard.writeText(tsv);
      toast('기록을 표로 복사했어요. 스프레드시트에 붙여 넣을 수 있어요.');
    } catch (e) {
      toast('복사하지 못했어요.');
    }
  }

  /* ── Backup file (standalone) ───────────────────────────────── */

  function saveBackup() {
    if (!store.books.length) return;
    const data = { app: 'reading-log', version: 1, savedAt: new Date().toISOString(), books: packLocal(store.books), goals: store.goals };
    saveFile(`독서기록장-백업-${todayStr()}.json`, JSON.stringify(data, null, 2), 'application/json');
    toast(`기록 ${nf.format(store.books.length)}권을 백업 파일로 저장했어요.`);
  }

  // Records from a backup are added to what is here; nothing already here is removed.
  // Where both hold the same record, the one edited later is kept.
  async function loadBackup(file) {
    if (!file || store.mode !== 'local') return;
    let data = null;
    try {
      if (file.size <= 20 * 1024 * 1024) data = JSON.parse(await file.text());
    } catch (e) {
      data = null;
    }
    const list = data && Array.isArray(data.books) ? data.books : null;
    if (!list) {
      toast('독서기록장 백업 파일이 아니에요.');
      return;
    }
    const byId = new Map(store.books.map((b) => [b.id, b]));
    let added = 0;
    let updated = 0;
    for (const raw of list) {
      if (!raw || typeof raw !== 'object' || typeof raw.id !== 'string' || !raw.id || raw.id.length > 100) continue;
      const book = cleanBook(raw, raw.id);
      const mine = byId.get(book.id);
      if (!mine) added++;
      else if (book.updatedAt > mine.updatedAt) updated++;
      else continue;
      byId.set(book.id, book);
    }
    const goals = { ...cleanGoals(data.goals), ...store.goals };
    store.books = [...byId.values()];
    store.goals = goals;
    persistLocal();
    lsSet(LS_SETTINGS, { goals });
    render();
    if (!added && !updated) toast('백업에 있는 기록은 이미 모두 들어 있어요.');
    else toast([added && `백업에서 ${nf.format(added)}권을 불러왔어요.`, updated && `${nf.format(updated)}권은 더 최근에 고친 내용으로 바꿨어요.`].filter(Boolean).join(' '));
  }

  /* ── Stats ──────────────────────────────────────────────────── */

  function statYears(books) {
    const ys = new Set([THIS_YEAR]);
    for (const b of books) if (b.status === 'done' && b.end) ys.add(+b.end.slice(0, 4));
    return [...ys].sort((a, b) => a - b);
  }

  const emptyNote = (text) => h('p', { class: 'empty', text });

  function vizTable(head, rows) {
    return h('table', { class: 'viz-table' },
      h('thead', null, h('tr', null, head.map((t, i) => h('th', { scope: 'col', class: i ? 'n' : '', text: t })))),
      h('tbody', null, rows.map((r) => h('tr', null, r.map((c, i) => h('td', { class: i ? 'n' : '', text: c }))))),
    );
  }

  const tip = $('#tip');
  function bindTip(el, get) {
    const show = () => showTip(el, get());
    el.addEventListener('pointerenter', show);
    el.addEventListener('focus', show);
    el.addEventListener('pointerleave', hideTip);
    el.addEventListener('blur', hideTip);
  }
  function showTip(el, { value, label, lines }) {
    tip.replaceChildren(
      h('strong', { text: value }),
      h('span', { text: label }),
      lines && lines.length
        ? h('ul', null, lines.slice(0, 4).map((t) => h('li', { text: t })), lines.length > 4 && h('li', { class: 'more', text: `외 ${lines.length - 4}권` }))
        : null,
    );
    tip.hidden = false;
    const r = ($('i', el) || el).getBoundingClientRect();
    const t = tip.getBoundingClientRect();
    const x = Math.max(8, Math.min(r.left + r.width / 2 - t.width / 2, window.innerWidth - t.width - 8));
    let y = r.top - t.height - 8;
    if (y < 8) y = r.bottom + 8;
    tip.style.left = x + 'px';
    tip.style.top = y + 'px';
  }
  function hideTip() {
    tip.hidden = true;
  }

  function paintStats({ books, example, waiting }) {
    hideTip();
    const years = statYears(books);
    if (!years.includes(ui.year)) ui.year = THIS_YEAR;
    const at = years.indexOf(ui.year);
    $('#year-label').textContent = `${ui.year}년`;
    $('#year-prev').disabled = at <= 0;
    $('#year-next').disabled = at >= years.length - 1;
    const toggle = $('#table-toggle');
    toggle.setAttribute('aria-pressed', String(ui.table));
    toggle.textContent = ui.table ? '차트로 보기' : '표로 보기';

    const y = String(ui.year);
    const done = books.filter((b) => b.status === 'done' && b.end.slice(0, 4) === y);

    // Headline figures
    const paged = done.filter((b) => b.pages);
    const pages = paged.reduce((s, b) => s + b.pages, 0);
    const rated = done.filter((b) => b.rating > 0);
    const spans = done.filter((b) => b.start && b.end >= b.start).map((b) => daysBetween(b.start, b.end) + 1);
    const tile = (label, value, unit, note) =>
      h('div', { class: 'tile' },
        h('span', { class: 'tile-label', text: label }),
        h('span', { class: 'tile-value' }, value, unit && h('small', { text: unit })),
        note && h('span', { class: 'tile-note', text: note }),
      );
    $('#tiles').replaceChildren(
      tile('다 읽은 책', String(done.length), '권', example ? '예시 책 기준' : ''),
      tile('읽은 쪽수', paged.length ? nf.format(pages) : '–', paged.length ? '쪽' : '', paged.length > 0 && paged.length < done.length ? `쪽수를 적은 ${paged.length}권 기준` : ''),
      tile('평균 별점', rated.length ? (rated.reduce((s, b) => s + b.rating, 0) / rated.length).toFixed(1) : '–', '', rated.length > 0 && rated.length < done.length ? `별점을 준 ${rated.length}권 기준` : ''),
      tile('한 권 읽는 기간', spans.length ? String(Math.round(spans.reduce((s, n) => s + n, 0) / spans.length)) : '–', spans.length ? '일' : '', spans.length > 0 && spans.length < done.length ? `시작한 날을 적은 ${spans.length}권 기준` : ''),
    );

    // Goal: always counts the viewer's own books, never the examples.
    const mine = example ? 0 : done.length;
    const goal = store.goals[y];
    $('#goal-title').textContent = `${ui.year}년 목표`;
    const goalInput = $('#goal-input');
    if (document.activeElement !== goalInput) goalInput.value = goal ? String(goal) : '';
    const blocked = waiting || (store.mode === 'db' && !store.settingsKnown);
    goalInput.disabled = blocked;
    $('#goal-save').disabled = blocked;
    const meter = $('#goal-meter');
    meter.hidden = !goal;
    if (goal) {
      const pct = Math.min(100, Math.round((mine / goal) * 100));
      meter.firstElementChild.style.width = pct + '%';
      meter.setAttribute('aria-valuenow', String(pct));
      $('#goal-text').textContent = mine >= goal ? `목표 ${goal}권을 채웠어요. 지금까지 ${mine}권 읽었습니다.` : `${goal}권 중 ${mine}권 읽었어요. ${goal - mine}권 남았습니다.`;
    } else {
      $('#goal-text').textContent = '목표 권수를 정해 두면 책을 다 읽을 때마다 여기가 채워집니다.';
    }

    paintMonths($('#chart-months'), done, ui.year);
    paintClasses($('#chart-class'), done);
    paintRatings($('#chart-rating'), done);
  }

  function paintMonths(root, done, year) {
    const months = Array.from({ length: 12 }, (_, i) => ({ m: i + 1, n: 0, pages: 0, titles: [] }));
    for (const b of done) {
      const m = months[+b.end.slice(5, 7) - 1];
      m.n++;
      m.pages += b.pages || 0;
      m.titles.push(b.title || '제목 없음');
    }
    const max = Math.max(...months.map((m) => m.n));
    if (!max) return root.replaceChildren(emptyNote(`${year}년에 다 읽은 책이 아직 없어요.`));
    if (ui.table) {
      return root.replaceChildren(vizTable(['월', '완독', '쪽수'], months.map((m) => [`${m.m}월`, `${m.n}권`, m.pages ? `${nf.format(m.pages)}쪽` : '–'])));
    }
    const step = max <= 5 ? 1 : max <= 10 ? 2 : max <= 25 ? 5 : 10;
    const top = Math.max(2, step * Math.ceil(max / step));
    const ticks = [];
    for (let v = 0; v <= top; v += step) ticks.push(v);
    let labelAt = 0;
    months.forEach((m, i) => { if (m.n === max) labelAt = i; });
    const focus = grabFocus();
    root.replaceChildren(
      h('div', { class: 'cols', role: 'group', 'aria-label': `${year}년 월별 완독 권수` },
        h('div', { class: 'cols-y', 'aria-hidden': 'true' },
          h('span', { class: 'sizer', text: String(top) }),
          ticks.map((v) => h('span', { style: { '--p': (v / top) * 100 }, text: String(v) })),
        ),
        h('div', { class: 'cols-plot' },
          h('div', { class: 'cols-grid', 'aria-hidden': 'true' }, ticks.slice(1).map((v) => h('i', { style: { '--p': (v / top) * 100 } }))),
          months.map((m, i) => {
            const col = h('button', { type: 'button', class: 'col', 'aria-label': `${m.m}월 ${m.n}권`, data: { fk: 'col-' + i }, style: { '--p': (m.n / top) * 100 } },
              h('i'),
              i === labelAt && h('b', { 'aria-hidden': 'true', text: String(m.n) }),
            );
            bindTip(col, () => ({ value: `${m.n}권`, label: `${year}년 ${m.m}월`, lines: m.titles }));
            return col;
          }),
        ),
        h('div', { class: 'cols-x', 'aria-hidden': 'true' }, months.map((m) => h('span', { text: String(m.m) }))),
      ),
    );
    giveFocus(focus);
  }

  function hbars(rows, total, label) {
    const max = Math.max(...rows.map((r) => r.n));
    return h('div', { class: 'hbars', role: 'group', 'aria-label': label },
      rows.map((r) => {
        const row = h('div', { class: 'hbar', tabindex: '0', 'aria-label': `${r.name} ${r.n}권`, data: { fk: 'bar-' + label + '-' + r.name } },
          h('span', { class: 'hbar-name', text: r.name }),
          h('span', { class: 'hbar-track' }, h('i', { style: { '--p': max ? (r.n / max) * 100 : 0 } }), h('b', { text: String(r.n) })),
        );
        bindTip(row, () => ({ value: `${r.n}권`, label: `${r.name} · 전체의 ${total ? Math.round((r.n / total) * 100) : 0}%` }));
        return row;
      }),
    );
  }

  function paintClasses(root, done) {
    const counts = new Map();
    for (const b of done) counts.set(b.cls, (counts.get(b.cls) || 0) + 1);
    const rows = [...counts]
      .map(([code, n]) => ({ code, n, name: code ? `${code} ${KDC_NAME[code]}` : '분류 없음' }))
      .sort((a, b) => (a.code === '' ? 1 : b.code === '' ? -1 : b.n - a.n || a.code.localeCompare(b.code)));
    if (!rows.length) return root.replaceChildren(emptyNote('아직 표시할 책이 없어요.'));
    if (ui.table) return root.replaceChildren(vizTable(['분류', '완독'], rows.map((r) => [r.name, `${r.n}권`])));
    const focus = grabFocus();
    root.replaceChildren(hbars(rows, done.length, '분류별 완독 권수'));
    giveFocus(focus);
  }

  function paintRatings(root, done) {
    const rated = done.filter((b) => b.rating > 0);
    if (!rated.length) return root.replaceChildren(emptyNote('아직 별점을 준 책이 없어요.'));
    const bands = [
      ['★ 5.0', (r) => r === 5],
      ['★ 4.0–4.5', (r) => r >= 4 && r < 5],
      ['★ 3.0–3.5', (r) => r >= 3 && r < 4],
      ['★ 2.0–2.5', (r) => r >= 2 && r < 3],
      ['★ 0.5–1.5', (r) => r < 2],
    ];
    const rows = bands.map(([name, test]) => ({ name, n: rated.filter((b) => test(b.rating)).length }));
    const unrated = done.length - rated.length;
    const note = unrated ? h('p', { class: 'card-note', text: `별점을 주지 않은 ${unrated}권은 빠져 있어요.` }) : null;
    if (ui.table) return root.replaceChildren(vizTable(['별점', '완독'], rows.map((r) => [r.name, `${r.n}권`])), note || '');
    const focus = grabFocus();
    root.replaceChildren(hbars(rows, rated.length, '별점 분포'), note || '');
    giveFocus(focus);
  }

  /* ── Record sheet ───────────────────────────────────────────── */

  function openRecord(id) {
    ui.recordId = id;
    ui.confirmDelete = false;
    const dlg = $('#record');
    if (!dlg.open) dlg.showModal();
    paintRecord(current());
    const scroll = $('.rec-scroll', dlg);
    if (scroll) scroll.scrollTop = 0;
  }

  function paintRecord({ books, example }) {
    const dlg = $('#record');
    if (!dlg.open) return;
    const book = books.find((b) => b.id === ui.recordId);
    if (!book) {
      dlg.close();
      return;
    }
    const body = $('#record-body');
    const focus = grabFocus();
    const old = $('.rec-scroll', body);
    const scrollTop = old ? old.scrollTop : 0;
    const cloth = clothOf(book);
    const done = book.status === 'done';
    const button = (text, cls, fk, run) => h('button', { type: 'button', class: cls, data: { fk }, text, onclick: run });

    const top = h('div', { class: 'rec-top' },
      book.cls && h('span', { class: 'chip', text: `${book.cls} ${KDC_NAME[book.cls]}` }),
      h('span', { class: 'chip', text: STATUS[book.status] }),
      example && h('span', { class: 'chip ex', text: '예시' }),
      h('button', { type: 'button', class: 'icon-btn', 'aria-label': '닫기', data: { fk: 'rec-close' }, onclick: () => dlg.close() }, h('span', { class: 'icon-x', 'aria-hidden': 'true' })),
    );

    const by = [book.author, book.publisher, book.pages ? `${nf.format(book.pages)}쪽` : ''].filter(Boolean).join(' · ');
    const scroll = h('div', { class: 'rec-scroll' },
      h('div', { class: 'rec-head' + (done ? ' has-seal' : ''), style: { '--c': cloth.bg } },
        h('h2', { id: 'record-title', text: book.title || '제목 없음' }),
        by && h('p', { class: 'rec-by', text: by }),
        done && h('div', { class: 'seal', role: 'img', 'aria-label': '다 읽음' }, h('span', { text: '완독' }), book.end && h('small', { text: monthDay(book.end) })),
      ),
    );

    const showStart = book.status !== 'want' && book.start;
    const showEnd = done && book.end;
    if (showStart || showEnd) {
      scroll.append(
        h('div', { class: 'stamps' },
          showStart && h('div', { class: 'stamp start' }, h('small', { text: '읽기 시작한 날' }), h('b', { text: fmtDate(book.start) })),
          showEnd && h('div', { class: 'stamp end' }, h('small', { text: '다 읽은 날' }), h('b', { text: fmtDate(book.end) })),
          showStart && showEnd && book.end >= book.start && h('span', { class: 'stamp-note', text: `${daysBetween(book.start, book.end) + 1}일 동안 읽음` }),
        ),
      );
    }
    if (done && book.rating) scroll.append(h('div', { class: 'rec-rating' }, starsEl(book.rating), h('span', { 'aria-hidden': 'true', text: book.rating.toFixed(1) })));
    if (book.status === 'reading') {
      const pct = progressPct(book);
      scroll.append(
        h('div', { class: 'rec-progress' },
          pct != null && h('div', { class: 'meter', role: 'progressbar', 'aria-label': '진행률', 'aria-valuemin': '0', 'aria-valuemax': '100', 'aria-valuenow': String(pct) }, h('span', { style: { width: pct + '%' } })),
          h('p', { text: progressText(book) }),
        ),
      );
    }
    const hasNotes = book.status !== 'want' && (book.oneLine || book.review || book.quotes.length);
    if (book.status !== 'want') {
      if (book.oneLine) scroll.append(h('p', { class: 'rec-one', text: book.oneLine }));
      if (book.review) {
        scroll.append(h('h3', { text: '감상' }), h('div', { class: 'rec-review' }, book.review.split(/\n{2,}/).map((p) => h('p', { text: p }))));
      }
      if (book.quotes.length) {
        scroll.append(
          h('h3', { text: '인상 깊은 구절' }),
          h('ul', { class: 'rec-quotes' }, book.quotes.map((q) => h('li', null, h('q', { text: q.text }), q.page != null && h('cite', { text: `${q.page}쪽` })))),
        );
      }
      if (!hasNotes && !example) scroll.append(h('p', { class: 'rec-empty', text: '아직 남긴 감상이 없어요. ‘수정’에서 한 줄 평과 감상, 인상 깊은 구절을 적을 수 있어요.' }));
    }

    const actions = h('div', { class: 'rec-actions' });
    if (example) {
      actions.append(
        h('p', { class: 'rec-note', text: '예시 기록이라 고칠 수 없어요.' }),
        button('내 책 기록하기', 'btn btn-primary', 'rec-own', () => { dlg.close(); openForm(null); }),
      );
    } else if (ui.confirmDelete) {
      actions.append(
        h('p', { class: 'rec-note', text: '이 기록을 삭제할까요?' }),
        button('취소', 'btn', 'rec-del-no', () => { ui.confirmDelete = false; paintRecord(current()); focusKey('rec-del'); }),
        button('삭제', 'btn btn-danger', 'rec-del-yes', () => deleteBook(book.id)),
      );
    } else {
      if (book.status === 'want') actions.append(button('읽기 시작', 'btn btn-primary', 'rec-start', () => startBook(book.id)));
      if (book.status === 'reading') actions.append(button('다 읽었어요', 'btn btn-primary', 'rec-finish', () => finishBook(book.id)));
      actions.append(
        button('수정', 'btn', 'rec-edit', () => openForm(book.id)),
        button('삭제', 'btn btn-quiet push', 'rec-del', () => { ui.confirmDelete = true; paintRecord(current()); focusKey('rec-del-no'); }),
      );
    }

    body.replaceChildren(top, scroll, actions);
    scroll.scrollTop = scrollTop;
    giveFocus(focus);
  }

  function focusKey(fk) {
    const el = document.querySelector(`[data-fk="${fk}"]`);
    if (el) el.focus();
  }

  async function deleteBook(id) {
    const copy = getBook(id);
    if (!copy) return;
    if (!(await removeBook(id))) return;
    if ($('#record').open) $('#record').close();
    toast('기록을 삭제했어요.', { label: '되돌리기', run: () => createBook(copy) });
  }

  /* ── Form ───────────────────────────────────────────────────── */

  const F = (id) => document.getElementById(id);
  const formStatus = () => (F('f-status-reading').checked ? 'reading' : F('f-status-want').checked ? 'want' : 'done');

  function blankForm(preset) {
    return {
      title: '', author: '', publisher: '', cls: '', pages: '', status: 'done',
      start: '', end: todayStr(), page: '', rating: '0', oneLine: '', review: '', quotes: [], color: 'auto',
      ...(preset || {}),
    };
  }

  function bookToForm(b) {
    return {
      title: b.title, author: b.author, publisher: b.publisher, cls: b.cls,
      pages: b.pages != null ? String(b.pages) : '',
      status: b.status, start: b.start, end: b.end,
      page: b.page != null ? String(b.page) : '',
      rating: String(b.rating), oneLine: b.oneLine, review: b.review,
      quotes: b.quotes.map((q) => ({ text: q.text, page: q.page != null ? String(q.page) : '' })),
      color: b.color == null ? 'auto' : String(b.color),
    };
  }

  function readForm() {
    const checked = document.querySelector('#swatches input:checked');
    return {
      title: F('f-title').value, author: F('f-author').value, publisher: F('f-publisher').value, cls: F('f-class').value,
      pages: F('f-pages').value, status: formStatus(), start: F('f-start').value, end: F('f-end').value,
      page: F('f-page').value, rating: F('f-rating').value, oneLine: F('f-oneline').value, review: F('f-review').value,
      quotes: Array.from(F('quote-rows').children).map((row) => ({ text: $('textarea', row).value, page: $('input', row).value })),
      color: checked ? checked.value : 'auto',
    };
  }

  function writeForm(v) {
    F('f-title').value = v.title;
    F('f-author').value = v.author;
    F('f-publisher').value = v.publisher;
    F('f-class').value = v.cls;
    F('f-pages').value = v.pages;
    F('f-status-' + (STATUS[v.status] ? v.status : 'done')).checked = true;
    F('f-start').value = v.start;
    F('f-end').value = v.end;
    F('f-page').value = v.page;
    setRating(Number(v.rating) || 0);
    F('f-oneline').value = v.oneLine;
    F('f-review').value = v.review;
    F('quote-rows').replaceChildren();
    for (const q of Array.isArray(v.quotes) ? v.quotes : []) addQuoteRow(q);
    const sw = F('f-color-' + v.color) || F('f-color-auto');
    sw.checked = true;
    syncForm();
  }

  // Show only the fields that belong to the chosen status.
  function syncForm() {
    const s = formStatus();
    F('g-dates').hidden = s === 'want';
    F('g-start').hidden = s === 'want';
    F('g-end').hidden = s !== 'done';
    F('g-page').hidden = s !== 'reading';
    F('g-rating').hidden = s !== 'done';
    for (const id of ['g-oneline', 'g-review', 'g-quotes']) F(id).hidden = s === 'want';
  }

  function setRating(v) {
    v = Math.max(0, Math.min(5, Math.round(v * 2) / 2));
    F('f-rating').value = String(v);
    F('f-rating').setAttribute('aria-valuetext', v ? `${v}점` : '별점 없음');
    F('f-stars').style.setProperty('--v', String(v));
    F('f-rating-out').textContent = v ? v.toFixed(1) : '없음';
    F('f-rating-clear').hidden = !v;
  }

  function addQuoteRow(q, focus) {
    const n = ++form.quoteSeq;
    const text = h('textarea', { id: 'q-text-' + n, rows: '2', placeholder: '기억하고 싶은 문장', 'aria-label': '구절' });
    text.value = q ? q.text : '';
    const page = h('input', { id: 'q-page-' + n, type: 'number', min: '0', max: '99999', inputmode: 'numeric', placeholder: '쪽', 'aria-label': '구절이 나온 쪽', autocomplete: 'off' });
    page.value = q ? q.page : '';
    const row = h('div', { class: 'quote-row' }, text, page,
      h('button', { type: 'button', class: 'icon-btn', 'aria-label': '이 구절 지우기', onclick: () => row.remove() }, h('span', { class: 'icon-x', 'aria-hidden': 'true' })),
    );
    F('quote-rows').append(row);
    if (focus) text.focus();
  }

  function clearErrors() {
    for (const el of document.querySelectorAll('#book-form .err')) el.hidden = true;
  }

  function openForm(id, preset, draft) {
    const book = id ? getBook(id) : null;
    if (id && !book && !draft) return;
    form.id = id || null;
    F('form-title').textContent = book ? '기록 수정' : '책 기록하기';
    const base = book ? bookToForm(book) : blankForm(preset);
    form.initial = JSON.stringify(base);
    writeForm(draft ? { ...blankForm(), ...draft } : base);
    clearErrors();
    F('discard-bar').hidden = true;
    F('form-save').disabled = false;
    const dlg = F('form-dialog');
    if (!dlg.open) dlg.showModal();
    $('.modal-body', dlg).scrollTop = 0;
    if (!book) F('f-title').focus();
  }

  function closeForm() {
    dropDraft();
    const dlg = F('form-dialog');
    if (dlg.open) dlg.close();
  }

  // A record being written is kept in this browser as it is typed (standalone), so that
  // closing the page mid-sentence loses nothing: the form opens again on the next visit.
  let draftTimer = 0;
  function keepDraft() {
    clearTimeout(draftTimer);
    draftTimer = 0;
    if (!STANDALONE || !F('form-dialog').open) return;
    const v = readForm();
    // A new record is worth keeping once something is written in it; an edit, once it differs.
    const written = !!form.id || [v.title, v.author, v.publisher, v.oneLine, v.review, ...v.quotes.map((q) => q.text)].some((t) => t.trim());
    if (written && JSON.stringify(v) !== form.initial) lsSet(LS_DRAFT, { id: form.id, values: v, at: Date.now() });
    else dropDraft();
  }
  function draftSoon() {
    if (STANDALONE && !draftTimer) draftTimer = setTimeout(keepDraft, 400);
  }
  function dropDraft() {
    clearTimeout(draftTimer);
    draftTimer = 0;
    if (!STANDALONE) return;
    try {
      localStorage.removeItem(LS_DRAFT);
    } catch (e) { /* nothing was kept */ }
  }
  // A kept draft comes back from storage, so it is checked like anything else read from there.
  function cleanDraft(d) {
    if (!d || typeof d !== 'object' || !d.values || typeof d.values !== 'object') return null;
    const blank = blankForm();
    const values = {};
    for (const k of Object.keys(blank)) values[k] = typeof d.values[k] === 'string' ? d.values[k] : blank[k];
    values.quotes = (Array.isArray(d.values.quotes) ? d.values.quotes : [])
      .filter((q) => q && typeof q === 'object')
      .map((q) => ({ text: typeof q.text === 'string' ? q.text : '', page: typeof q.page === 'string' ? q.page : '' }));
    return { id: typeof d.id === 'string' && d.id ? d.id : null, values };
  }

  // Closing with unsaved writing asks first.
  function requestCloseForm() {
    if (JSON.stringify(readForm()) !== form.initial) {
      F('discard-bar').hidden = false;
      F('discard-keep').focus();
    } else {
      closeForm();
    }
  }

  async function submitForm(e) {
    e.preventDefault();
    const v = readForm();
    clearErrors();
    let bad = null;
    const fail = (errId, field) => {
      F(errId).hidden = false;
      bad = bad || F(field);
    };
    const title = v.title.trim();
    if (!title) fail('f-title-err', 'f-title');
    const pages = toInt(v.pages, 1, 99999);
    if (v.pages.trim() !== '' && pages == null) fail('f-pages-err', 'f-pages');
    if (v.status === 'done' && v.start && v.end && v.end < v.start) fail('f-date-err', 'f-end');
    let page = toInt(v.page, 0, 99999);
    if (v.status === 'reading' && v.page.trim() !== '' && page == null) fail('f-page-err', 'f-page');
    if (bad) {
      bad.focus();
      return;
    }
    if (page != null && pages != null && page > pages) page = pages;

    // Fields hidden for this status keep whatever the record already had.
    const orig = form.id ? getBook(form.id) : null;
    const keep = (key, fallback) => (orig ? orig[key] : fallback);
    const notes = v.status !== 'want';
    const fields = {
      title,
      author: v.author.trim(),
      publisher: v.publisher.trim(),
      cls: KDC_NAME[v.cls] ? v.cls : '',
      pages,
      status: v.status,
      start: v.status !== 'want' ? v.start : keep('start', ''),
      end: v.status === 'done' ? v.end : keep('end', ''),
      page: v.status === 'reading' ? page : keep('page', null),
      rating: v.status === 'done' ? Number(v.rating) || 0 : keep('rating', 0),
      oneLine: notes ? v.oneLine.trim() : keep('oneLine', ''),
      review: notes ? v.review.trim() : keep('review', ''),
      quotes: notes
        ? v.quotes.filter((q) => q.text.trim()).map((q) => ({ text: q.text.trim(), page: toInt(q.page, 0, 99999) }))
        : keep('quotes', []),
      color: v.color === 'auto' ? null : toInt(v.color, 0, CLOTH.length - 1),
    };

    F('form-save').disabled = true;
    let ok = true;
    if (orig) {
      const patch = {};
      for (const k of Object.keys(fields)) if (JSON.stringify(fields[k]) !== JSON.stringify(orig[k])) patch[k] = fields[k];
      if (Object.keys(patch).length) {
        patch.updatedAt = Date.now();
        ok = await patchBook(orig.id, patch);
      }
    } else {
      const now = Date.now();
      ok = await createBook({ id: form.id || newId(), ...fields, createdAt: now, updatedAt: now });
    }
    F('form-save').disabled = false;
    if (!ok) return;
    closeForm();
    toast(orig ? '기록을 수정했어요.' : `《${title}》 기록을 서가에 꽂았어요.`);
  }

  /* ── Toasts ─────────────────────────────────────────────────── */

  // A modal dialog covers the page, so messages go inside the topmost open one.
  function toastHost() {
    const open = document.querySelectorAll('dialog[open]');
    return open.length ? open[open.length - 1] : document.body;
  }
  function seatToasts() {
    const box = F('toasts');
    const host = toastHost();
    if (box.parentNode !== host) host.append(box);
    return box;
  }
  function toast(message, action) {
    const box = seatToasts();
    while (box.children.length >= 3) box.firstChild.remove();
    const el = h('div', { class: 'toast' },
      h('span', { text: message }),
      action && h('button', { type: 'button', text: action.label, onclick: () => { el.remove(); action.run(); } }),
    );
    box.append(el);
    setTimeout(() => el.remove(), action ? 9000 : 4200);
  }

  /* ── Views and routing ──────────────────────────────────────── */

  function setView(view, push) {
    if (!VIEWS.includes(view)) view = 'shelf';
    ui.view = view;
    for (const name of VIEWS) F('view-' + name).hidden = name !== view;
    for (const a of document.querySelectorAll('.tabs a')) {
      if (a.dataset.view === view) a.setAttribute('aria-current', 'page');
      else a.removeAttribute('aria-current');
    }
    if (push) {
      try {
        if (location.hash !== '#' + view) location.hash = view;
      } catch (e) { /* the frame may refuse; the view has changed anyway */ }
    }
    hideTip();
    render();
  }

  // After a reload, reopen what was open; on a new visit, the record left unfinished.
  function maybeRestore({ waiting }) {
    if (!restore || waiting) return;
    const r = restore;
    restore = null;
    if (r.recordId && store.books.some((b) => b.id === r.recordId)) openRecord(r.recordId);
    if (r.form && r.form.values && typeof r.form.values === 'object') {
      const id = typeof r.form.id === 'string' ? r.form.id : null;
      openForm(id && getBook(id) ? id : null, null, r.form.values);
      if (r.draft) toast('쓰다 만 기록을 다시 열었어요.');
    }
  }

  /* ── Wiring ─────────────────────────────────────────────────── */

  function buildStatic() {
    F('f-class').append(
      h('option', { value: '', text: '분류 없음' }),
      ...KDC.map((k) => h('option', { value: k.code, text: `${k.code} ${k.name}` + (k.hint ? ` (${k.hint})` : '') })),
    );
    F('swatches').append(
      h('label', { class: 'swatch auto' }, h('input', { type: 'radio', name: 'color', id: 'f-color-auto', value: 'auto', checked: true }), h('span', { class: 'dab', text: '자동' })),
      ...CLOTH.map((c, i) =>
        h('label', { class: 'swatch', title: c.name },
          h('input', { type: 'radio', name: 'color', id: 'f-color-' + i, value: String(i) }),
          h('span', { class: 'dab', 'aria-hidden': 'true', style: { '--c': c.bg } }),
          h('span', { class: 'sr-only', text: c.name }),
        ),
      ),
    );
    paintExportButton();
  }

  function bind() {
    F('add-top').addEventListener('click', () => openForm(null));

    for (const a of document.querySelectorAll('a[data-view]')) {
      a.addEventListener('click', (e) => {
        e.preventDefault();
        setView(a.dataset.view, true);
      });
    }
    window.addEventListener('hashchange', () => {
      const v = location.hash.slice(1);
      if (VIEWS.includes(v) && v !== ui.view) setView(v);
    });
    F('mast-goal-link').addEventListener('click', (e) => {
      e.preventDefault();
      ui.year = THIS_YEAR;
      setView('stats', true);
      render(true);
      F('goal-input').focus();
    });

    F('q').addEventListener('input', () => {
      ui.q = F('q').value.trim().toLowerCase();
      render();
    });
    for (const btn of document.querySelectorAll('#status-seg button')) {
      btn.addEventListener('click', () => {
        ui.status = btn.dataset.status;
        render();
      });
    }
    F('sort').addEventListener('change', () => {
      ui.sort = F('sort').value;
      render();
    });
    F('export-btn').addEventListener('click', exportLog);
    F('backup-save').addEventListener('click', saveBackup);
    F('backup-load').addEventListener('click', () => F('backup-file').click());
    F('backup-file').addEventListener('change', () => {
      const input = F('backup-file');
      const file = input.files && input.files[0];
      input.value = '';
      loadBackup(file);
    });
    // Another tab of this page changed the records kept in this browser: follow it, so
    // the two tabs do not overwrite each other.
    window.addEventListener('storage', (e) => {
      if (store.mode !== 'local' || (e.key !== null && e.key !== LS_BOOKS && e.key !== LS_SETTINGS)) return;
      store.books = loadLocal();
      const s = lsGet(LS_SETTINGS, null);
      store.goals = cleanGoals(s && s.goals);
      render();
    });

    const stepYear = (dir) => {
      const years = statYears(current().books);
      const next = years[years.indexOf(ui.year) + dir];
      if (next != null) {
        ui.year = next;
        render();
      }
    };
    F('year-prev').addEventListener('click', () => stepYear(-1));
    F('year-next').addEventListener('click', () => stepYear(1));
    F('table-toggle').addEventListener('click', () => {
      ui.table = !ui.table;
      render();
    });
    F('goal-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const raw = F('goal-input').value.trim();
      const y = String(ui.year);
      const n = raw === '' ? null : toInt(raw, 1, 999);
      if (raw !== '' && n == null) {
        toast('목표는 1에서 999 사이 숫자로 적어 주세요.');
        return;
      }
      if ((store.goals[y] || null) === n) return;
      F('goal-save').disabled = true;
      const ok = await saveGoal(y, n);
      F('goal-save').disabled = false;
      if (ok) toast(n ? `${y}년 목표를 ${n}권으로 정했어요.` : `${y}년 목표를 지웠어요.`);
    });

    // Record sheet
    const record = F('record');
    record.addEventListener('click', (e) => {
      if (e.target === record) record.close();
    });
    record.addEventListener('close', () => {
      ui.recordId = null;
      ui.confirmDelete = false;
      seatToasts();
    });

    // Form
    const dlg = F('form-dialog');
    F('book-form').addEventListener('submit', submitForm);
    F('form-cancel').addEventListener('click', requestCloseForm);
    F('form-close').addEventListener('click', requestCloseForm);
    F('discard-keep').addEventListener('click', () => {
      F('discard-bar').hidden = true;
      F('form-save').focus();
    });
    F('discard-yes').addEventListener('click', closeForm);
    dlg.addEventListener('cancel', (e) => {
      e.preventDefault();
      requestCloseForm();
    });
    dlg.addEventListener('close', seatToasts);
    for (const type of ['input', 'change', 'click', 'pointerup', 'keyup']) F('book-form').addEventListener(type, draftSoon);
    window.addEventListener('pagehide', keepDraft);
    document.addEventListener('visibilitychange', () => {
      // Leaving: keep what is being written. Coming back on a later day: redraw, since the
      // year's shelf and the day counts depend on today's date.
      if (document.visibilityState === 'hidden') keepDraft();
      else if (todayStr() !== paintedDay) render();
    });
    window.addEventListener('pageshow', (e) => {
      if (e.persisted && todayStr() !== paintedDay) render();
    });
    for (const id of ['f-status-done', 'f-status-reading', 'f-status-want']) {
      F(id).addEventListener('change', () => {
        const s = formStatus();
        if (s === 'done' && !F('f-end').value) F('f-end').value = todayStr();
        if (s === 'reading' && !F('f-start').value) F('f-start').value = todayStr();
        syncForm();
      });
    }
    F('f-rating').addEventListener('input', () => setRating(Number(F('f-rating').value)));
    F('f-rating-clear').addEventListener('click', () => {
      setRating(0);
      F('f-rating').focus();
    });
    const hit = F('f-stars-hit');
    const rateAt = (e) => {
      const r = F('f-stars').getBoundingClientRect();
      setRating(Math.ceil(((e.clientX - r.left) / r.width) * 10) / 2);
    };
    hit.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      try { hit.setPointerCapture(e.pointerId); } catch (err) { /* capture is optional */ }
      rateAt(e);
      F('f-rating').focus();
    });
    hit.addEventListener('pointermove', (e) => {
      if (hit.hasPointerCapture && hit.hasPointerCapture(e.pointerId)) rateAt(e);
    });
    F('quote-add').addEventListener('click', () => addQuoteRow(null, true));

    narrow.addEventListener('change', () => {
      slotH = narrow.matches ? 184 : 216;
      render();
    });
    window.addEventListener('scroll', hideTip, { passive: true });
    if (document.fonts && typeof document.fonts.addEventListener === 'function') {
      document.fonts.addEventListener('loadingdone', refitSpines);
    }
  }

  let started = false;
  function start(saved) {
    if (started) return;
    started = true;
    saved = saved && typeof saved === 'object' ? saved : {};
    buildStatic();
    bind();
    if (typeof saved.q === 'string') {
      F('q').value = saved.q;
      ui.q = saved.q.trim().toLowerCase();
    }
    if (['all', 'done', 'reading', 'want'].includes(saved.status)) ui.status = saved.status;
    if (['recent', 'oldest', 'title', 'rating'].includes(saved.sort)) ui.sort = saved.sort;
    if (Number.isInteger(saved.year)) ui.year = saved.year;
    ui.table = saved.table === true;
    const draft = STANDALONE && !saved.form ? cleanDraft(lsGet(LS_DRAFT, null)) : null;
    if (draft) restore = { recordId: null, form: draft, draft: true };
    else if (saved.recordId || saved.form) restore = { recordId: saved.recordId || null, form: saved.form || null };
    const fromHash = location.hash.slice(1);
    setView(VIEWS.includes(fromHash) ? fromHash : saved.view);
    connect();
  }

  // Keep what is on screen across a republish reload.
  const hot = window.claude && window.claude.hot;
  if (hot && typeof hot.snapshot === 'function') {
    hot.snapshot(() => ({
      view: ui.view,
      q: F('q').value,
      status: ui.status,
      sort: ui.sort,
      year: ui.year,
      table: ui.table,
      recordId: F('record').open ? ui.recordId : null,
      form: F('form-dialog').open ? { id: form.id, values: readForm() } : null,
    }));
  }
  if (hot && typeof hot.ready === 'function') hot.ready(start);
  else start((hot && hot.data) || {});
})();
