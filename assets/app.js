/* Mein Briefing — Frontend ohne Build-Schritt.
   Lädt data/edition.json (von der Claude-Routine geschrieben) und
   config/profile.json und rendert daraus die Seite. Persönliche
   Anpassungen landen in localStorage und lassen sich ins Repo speichern. */
{
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => [...r.querySelectorAll(s)];
  const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ESC[c]);
  const safeUrl = (u) => (typeof u === 'string' && /^https:\/\//i.test(u) ? u : '');
  const KEY = 'briefing.v1';
  const TOKEN_KEY = 'briefing.token';

  // ---------- Speicher ----------
  const store = (() => {
    let d = {};
    try { d = JSON.parse(localStorage.getItem(KEY) || '{}') || {}; } catch {}
    d.seen ??= {}; d.read ??= {}; d.saved ??= {}; d.votes ??= []; d.density ??= 'mag';
    return d;
  })();
  const persist = () => { try { localStorage.setItem(KEY, JSON.stringify(store)); } catch {} };
  const getToken = () => { try { return localStorage.getItem(TOKEN_KEY) || ''; } catch { return ''; } };
  const setToken = (t) => { try { t ? localStorage.setItem(TOKEN_KEY, t) : localStorage.removeItem(TOKEN_KEY); } catch {} };

  // ---------- Zustand ----------
  const S = {
    site: { title: 'Mein Briefing', repo: '', branch: 'main' },
    repoProfile: null,
    profile: null,
    edition: null,
    current: null,      // id der neuesten Ausgabe
    archive: [],
    view: { kind: 'home' },
    order: [],          // Reihenfolge der Artikel in der aktuellen Ansicht (für Weiter/Zurück)
    newIds: new Set(),
    readerId: null,
    readerByClick: false,
  };

  const fetchJson = async (url) => {
    const r = await fetch(url, { cache: 'no-cache' });
    if (!r.ok) throw new Error(`${r.status} ${url}`);
    return r.json();
  };

  // ---------- Hilfen ----------
  const topicOf = (id) => S.profile?.topics.find((t) => t.id === id) || { id, label: id, color: '#666', weight: 3 };
  const tVars = (t) => `--tc:${esc(t.color)};--tk:light-dark(${esc(t.color)},color-mix(in oklab,${esc(t.color)},white 52%))`;
  const norm = (s) => String(s || '').toLowerCase();

  function hashNum(s) { let h = 0; for (const c of String(s)) h = (h * 31 + c.charCodeAt(0)) | 0; return Math.abs(h); }

  function relTime(iso) {
    if (!iso) return '';
    const d = new Date(iso);
    if (isNaN(d)) return '';
    const min = Math.round((Date.now() - d) / 60000);
    if (min < 1) return 'gerade eben';
    if (min < 60) return `vor ${min} Min.`;
    const h = Math.round(min / 60);
    if (h < 24) return `vor ${h} Std.`;
    const days = Math.round(h / 24);
    if (days === 1) return `gestern, ${d.toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' })}`;
    if (days < 7) return `vor ${days} Tagen`;
    return d.toLocaleDateString('de-DE', { day: 'numeric', month: 'short' });
  }

  function readMin(a) {
    if (a.readingMinutes) return a.readingMinutes;
    const words = [a.teaser, ...(a.body || []), ...(a.keyPoints || [])].join(' ').split(/\s+/).length;
    return Math.max(1, Math.ceil(words / 200));
  }

  function greeting() {
    const h = new Date().getHours();
    const g = h < 5 ? 'Gute Nacht' : h < 11 ? 'Guten Morgen' : h < 17 ? 'Hallo' : h < 23 ? 'Guten Abend' : 'Gute Nacht';
    return S.profile?.name ? `${g}, ${S.profile.name}` : g;
  }

  function toast(msg) {
    const t = $('#toast');
    t.textContent = msg;
    t.classList.add('show');
    clearTimeout(toast._t);
    toast._t = setTimeout(() => t.classList.remove('show'), 2600);
  }

  // ---------- Profil ----------
  function effectiveProfile() {
    if (store.profile && store.dirty) return store.profile;
    // Gerade gespeichert, aber die Seite liefert noch das alte Profil aus
    // (Veröffentlichen dauert ein paar Minuten): die eigene, neuere Fassung behalten.
    const mine = store.profile?.updatedAt, theirs = S.repoProfile?.updatedAt;
    if (mine && (!theirs || mine > theirs)) return structuredClone(store.profile);
    // Kopie, damit Bearbeitungen das geladene Repo-Profil nicht verändern
    return structuredClone(S.repoProfile || store.profile || { topics: [], muted: [] });
  }

  // Liest eine Datei frisch aus dem Repo (nur mit Token, sonst null)
  async function repoFile(path) {
    const repo = store.repo || S.site.repo, token = getToken();
    if (!token || !/^[\w.-]+\/[\w.-]+$/.test(repo || '')) return null;
    try {
      const r = await fetch(`https://api.github.com/repos/${repo}/contents/${path}?ref=${encodeURIComponent(S.site.branch || 'main')}`, {
        headers: { Accept: 'application/vnd.github+json', Authorization: `Bearer ${token}`, 'X-GitHub-Api-Version': '2022-11-28' },
        cache: 'no-store',
      });
      return r.ok ? JSON.parse(unb64((await r.json()).content)) : null;
    } catch { return null; }
  }

  function touchProfile() {
    store.profile = S.profile;
    store.dirty = true;
    persist();
    renderAll();
  }

  const weightOf = (topicId) => topicOf(topicId).weight ?? 3;

  function isMuted(a) {
    const words = (S.profile?.muted || []).map(norm).filter(Boolean);
    if (!words.length) return false;
    const text = norm(`${a.headline} ${a.teaser} ${a.kicker}`);
    return words.some((w) => text.includes(w));
  }

  function voteBias(topicId) {
    let b = 0;
    for (const v of store.votes) if (v.topic === topicId) b += v.vote;
    return Math.max(-3, Math.min(3, b)) * 2;
  }

  const score = (a) => (a.relevance ?? 50) * (0.55 + weightOf(a.topic) * 0.09) + voteBias(a.topic);

  function visibleArticles() {
    return (S.edition?.articles || []).filter((a) => weightOf(a.topic) > 0 && !isMuted(a));
  }

  // ---------- Bausteine ----------
  function cover(a, t) {
    const h = hashNum(a.id);
    const label = a.kicker || t.label;
    return `<div class="cover" style="${tVars(t)};--a:${(h % 180) + 100}deg;--x:${20 + (h % 60)}%;--y:${15 + ((h >> 3) % 50)}%" role="img" aria-label="${esc(t.label)}"><span>${esc(label)}</span></div>`;
  }

  function media(a, t, { eager = false } = {}) {
    const url = safeUrl(a.image?.url);
    if (!url) return cover(a, t);
    return `<img src="${esc(url)}" alt="${esc(a.image.alt || '')}" loading="${eager ? 'eager' : 'lazy'}" decoding="async" referrerpolicy="no-referrer" data-fb="${esc(a.id)}"${eager ? ' fetchpriority="high"' : ''}>`;
  }

  const bookmarkSvg = '<svg viewBox="0 0 24 24"><path d="M7 4h10v16l-5-4-5 4Z"/></svg>';

  function metaLine(a, withNew = true) {
    const src = a.sources?.[0]?.name;
    const more = (a.sources?.length || 0) > 1 ? ` +${a.sources.length - 1}` : '';
    return `<p class="meta">${src ? `<span>${esc(src)}${more}</span>` : ''}${a.publishedAt ? `<span>${esc(relTime(a.publishedAt))}</span>` : ''}<span>${readMin(a)} Min.</span>${withNew && S.newIds.has(a.id) ? '<span class="new">Neu</span>' : ''}</p>`;
  }

  function card(a, cls = '') {
    const t = topicOf(a.topic);
    const read = store.read[a.id] ? ' read' : '';
    const saved = store.saved[a.id] ? ' on' : '';
    return `<article class="card ${cls}${read}" style="${tVars(t)}" data-id="${esc(a.id)}">
      <a class="hit" href="#a-${esc(a.id)}" aria-label="${esc(a.headline)}"></a>
      <figure class="ph">${media(a, t)}</figure>
      <div class="tx">
        <p class="kick">${esc(a.kicker || t.label)}</p>
        <h3>${esc(a.headline)}</h3>
        <p class="teaser">${esc(a.teaser)}</p>
        ${metaLine(a)}
      </div>
      <button class="save${saved}" type="button" data-save="${esc(a.id)}" aria-pressed="${saved ? 'true' : 'false'}" aria-label="Merken">${bookmarkSvg}</button>
    </article>`;
  }

  function hero(a) {
    const t = topicOf(a.topic);
    const saved = store.saved[a.id] ? ' on' : '';
    return `<article class="hero" style="${tVars(t)}" data-id="${esc(a.id)}">
      <a class="hit" href="#a-${esc(a.id)}" aria-label="${esc(a.headline)}"></a>
      <figure class="ph">${media(a, t, { eager: true })}</figure>
      <div class="tx">
        <p class="kick"><b>${esc(t.label)}</b>${a.kicker && a.kicker !== t.label ? `<span>${esc(a.kicker)}</span>` : ''}</p>
        <h2>${esc(a.headline)}</h2>
        <p class="teaser">${esc(a.teaser)}</p>
        ${metaLine(a)}
      </div>
      <button class="save${saved}" type="button" data-save="${esc(a.id)}" aria-pressed="${saved ? 'true' : 'false'}" aria-label="Merken">${bookmarkSvg}</button>
    </article>`;
  }

  // ---------- Kopf, Themen, Laufband ----------
  function renderHead() {
    const e = S.edition;
    const now = new Date();
    const date = now.toLocaleDateString('de-DE', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
    $('#dateline').innerHTML = e
      ? `<b>${esc(date)}</b> · ${esc(e.label)} von ${esc(new Date(e.generatedAt).toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' }))} Uhr`
      : `<b>${esc(date)}</b>`;
    const title = S.site.title || 'Mein Briefing';
    $('#logo').textContent = title;
    $('.logo-s').textContent = title;
    document.title = title;

    const list = visibleArticles();
    const mins = list.reduce((s, a) => s + readMin(a), 0);
    const fresh = list.filter((a) => S.newIds.has(a.id)).length;
    const srcN = new Set(list.flatMap((a) => (a.sources || []).map((s) => s.name))).size;
    $('#greet').innerHTML = e
      ? `${esc(greeting())}. <b>${list.length} Geschichten</b> aus ${srcN} Quellen${fresh && fresh < list.length ? `, <b>${fresh} neu</b> seit deinem letzten Besuch` : ''} · etwa ${mins} Minuten Lesezeit.`
      : esc(greeting()) + '.';

    // Ausgaben-Auswahl
    const sel = $('#ed-sel');
    const opts = S.archive.length ? S.archive : e ? [{ id: e.id, label: e.label, generatedAt: e.generatedAt }] : [];
    sel.innerHTML = opts.map((o, i) => {
      const d = new Date(o.generatedAt);
      const txt = `${i === 0 ? 'Aktuell · ' : ''}${o.label} ${d.toLocaleDateString('de-DE', { day: 'numeric', month: 'numeric' })}`;
      return `<option value="${esc(o.id)}"${e && o.id === e.id ? ' selected' : ''}>${esc(txt)}</option>`;
    }).join('');
    sel.hidden = opts.length < 2;
  }

  function renderTopics() {
    const list = visibleArticles();
    const count = (id) => list.filter((a) => a.topic === id).length;
    const v = S.view;
    const topics = [...S.profile.topics].filter((t) => t.weight > 0 && count(t.id)).sort((a, b) => b.weight - a.weight);
    const savedN = Object.keys(store.saved).length;
    $('#topics').innerHTML = [
      `<a class="chip" href="#alle"${v.kind === 'home' ? ' aria-current="page"' : ''}>Alles <small>${list.length}</small></a>`,
      ...topics.map((t) => `<a class="chip" href="#t-${esc(t.id)}" style="${tVars(t)}"${v.kind === 'topic' && v.topic === t.id ? ' aria-current="page"' : ''}><i></i>${esc(t.label)} <small>${count(t.id)}</small></a>`),
      `<a class="chip" href="#gemerkt"${v.kind === 'saved' ? ' aria-current="page"' : ''}>Gemerkt <small>${savedN}</small></a>`,
    ].join('');
    $('#topics [aria-current]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }

  function quickList() {
    const hits = (S.edition?.quickHits || []).filter((q) => weightOf(q.topic) > 0 && safeUrl(q.url) && !isMuted({ headline: q.text }));
    if (!hits.length) return '';
    return `<section class="sec band" id="kurz"><div>
      <div class="sec-h"><h2>Kurz notiert</h2><p>${hits.length} Meldungen, die keinen eigenen Artikel brauchen</p></div>
      <ul class="quick">${hits.map((q) => {
        const t = topicOf(q.topic);
        return `<li style="${tVars(t)}"><a href="${esc(q.url)}" target="_blank" rel="noopener"><i></i><span>${esc(q.text)}</span><small>${esc(q.source || t.label)}</small></a></li>`;
      }).join('')}</ul>
    </div></section>`;
  }

  function renderBanner() {
    const b = $('#banner');
    if (S.edition && S.current && S.edition.id !== S.current) {
      b.innerHTML = `<div><span>Du liest eine ältere Ausgabe: ${esc(S.edition.label)} vom ${esc(new Date(S.edition.generatedAt).toLocaleDateString('de-DE', { weekday: 'long', day: 'numeric', month: 'long' }))}.</span><button type="button" id="to-current">Zur aktuellen Ausgabe</button></div>`;
      b.hidden = false;
    } else b.hidden = true;
  }

  // Karten so verteilen, dass jede Reihe im 4er-Raster voll wird
  function layout(items) {
    const n = items.length;
    const r = n % 4;
    return items.map((a, i) => {
      let cls = '';
      if (r === 1 && i === 0) cls = 'full';
      else if (r === 2 && i < 2) cls = 'big';
      else if (r === 3 && i === 0) cls = 'wide';
      return card(a, cls);
    });
  }

  // ---------- Ansichten ----------
  function renderHome() {
    const list = visibleArticles();
    if (!list.length) return emptyState();
    const ranked = [...list].sort((a, b) => score(b) - score(a));
    const top = list.find((a) => a.size === 'hero') || ranked[0];
    const rest = ranked.filter((a) => a !== top);
    const featured = rest.filter((a) => a.size === 'large').slice(0, 3);
    for (const a of rest) if (featured.length < 3 && !featured.includes(a)) featured.push(a);
    const shown = new Set([top, ...featured]);
    const order = [top, ...featured];

    const br = S.edition.briefing || {};
    const brief = `<aside class="brief" aria-labelledby="brief-h">
      <h2 id="brief-h">Das Wichtigste in 60 Sekunden</h2>
      <h3>${esc(br.title || '')}</h3>
      <p>${esc(br.text || '')}</p>
      ${(br.points || []).length ? `<ol>${br.points.map((p) => {
        const txt = typeof p === 'string' ? p : p.text;
        const ref = typeof p === 'object' && p.article && list.some((a) => a.id === p.article) ? p.article : '';
        return `<li>${ref ? `<a href="#a-${esc(ref)}">${esc(txt)}</a>` : `<span>${esc(txt)}</span>`}</li>`;
      }).join('')}</ol>` : ''}
    </aside>`;

    let html = `<section class="lead band"><div class="lead-in">${hero(top)}${brief}</div></section>`;
    html += `<section class="sec band"><div><div class="sec-h"><h2>Für dich ausgewählt</h2><p>nach deinen Interessen sortiert</p></div>
      <div class="grid">${layout(featured).join('')}</div></div></section>`;

    const topics = [...S.profile.topics].filter((t) => t.weight > 0).sort((a, b) => b.weight - a.weight);
    for (const t of topics) {
      const items = rest.filter((a) => a.topic === t.id && !shown.has(a));
      if (!items.length) continue;
      items.forEach((a) => shown.add(a));
      order.push(...items);
      html += `<section class="sec band" id="sec-${esc(t.id)}" style="${tVars(t)}"><div>
        <div class="sec-h"><h2><i></i>${esc(t.label)}</h2><a href="#t-${esc(t.id)}">Alle ${list.filter((a) => a.topic === t.id).length} ansehen</a></div>
        <div class="grid">${layout(items).join('')}</div>
      </div></section>`;
    }
    html += quickList();
    S.order = order.map((a) => a.id);
    $('#main').innerHTML = html;
  }

  function renderTopic(id) {
    const t = topicOf(id);
    const items = visibleArticles().filter((a) => a.topic === id).sort((a, b) => score(b) - score(a));
    S.order = items.map((a) => a.id);
    if (!items.length) return emptyState(`Zu ${t.label} gibt es in dieser Ausgabe nichts.`);
    $('#main').innerHTML = `<section class="sec band" style="${tVars(t)}"><div>
      <div class="sec-h"><h2><i></i>${esc(t.label)}</h2><p>${items.length} Geschichten</p></div>
      <div class="grid">${layout(items).join('')}</div>
    </div></section>`;
  }

  function renderSaved() {
    const items = Object.values(store.saved).sort((a, b) => (b._savedAt || 0) - (a._savedAt || 0));
    S.order = items.map((a) => a.id);
    if (!items.length) return emptyState('Noch nichts gemerkt. Tippe auf das Lesezeichen an einer Geschichte, um sie hier aufzuheben — auch über spätere Ausgaben hinweg.', 'Deine Merkliste');
    $('#main').innerHTML = `<section class="sec band"><div>
      <div class="sec-h"><h2>Gemerkt</h2><p>${items.length} Geschichten, bleiben über alle Ausgaben erhalten</p></div>
      <div class="grid">${layout(items).join('')}</div>
    </div></section>`;
  }

  function renderSearch(q) {
    const terms = norm(q).split(/\s+/).filter(Boolean);
    const pool = [...(S.edition?.articles || []), ...Object.values(store.saved).filter((s) => !(S.edition?.articles || []).some((a) => a.id === s.id))];
    const items = pool.filter((a) => {
      const text = norm([a.headline, a.teaser, a.kicker, ...(a.body || []), ...(a.keyPoints || []), topicOf(a.topic).label].join(' '));
      return terms.every((w) => text.includes(w));
    });
    S.order = items.map((a) => a.id);
    $('#main').innerHTML = `<section class="sec band"><div>
      <div class="sec-h"><h2>Suche: „${esc(q)}“</h2><p>${items.length} Treffer</p></div>
      ${items.length ? `<div class="grid">${layout(items).join('')}</div>` : '<p class="hint">Nichts gefunden. Die Suche durchsucht diese Ausgabe und deine Merkliste.</p>'}
    </div></section>`;
  }

  function emptyState(msg, title = 'Hier ist gerade nichts') {
    S.order = [];
    const noEdition = !S.edition;
    $('#main').innerHTML = `<section class="band empty"><div>
      <h2>${esc(noEdition ? 'Noch keine Ausgabe' : title)}</h2>
      <p>${esc(noEdition ? 'Sobald die Claude-Routine ihre erste Ausgabe geschrieben hat, erscheint sie hier.' : msg || 'Alle Themen sind ausgeblendet oder stummgeschaltet. Öffne die Einstellungen, um das zu ändern.')}</p>
    </div></section>`;
  }

  function renderMain() {
    const v = S.view;
    if (!S.edition) emptyState();
    else if (v.kind === 'topic') renderTopic(v.topic);
    else if (v.kind === 'saved') renderSaved();
    else if (v.kind === 'search') renderSearch(v.q);
    else renderHome();
  }

  function renderAll() {
    S.profile = effectiveProfile();
    document.body.classList.toggle('compact', store.density === 'compact');
    renderHead();
    renderTopics();
    renderBanner();
    renderMain();
  }

  // ---------- Lesemodus ----------
  const findArticle = (id) => (S.edition?.articles || []).find((a) => a.id === id) || store.saved[id] || null;

  function openReader(id, byClick) {
    const a = findArticle(id);
    if (!a) return false;
    stopSpeaking();
    S.readerId = id;
    if (byClick !== undefined) S.readerByClick = byClick;
    const t = topicOf(a.topic);
    const dlg = $('#reader');
    dlg.style.cssText = tVars(t);
    const idx = S.order.indexOf(id);
    const nextId = idx > -1 ? S.order[idx + 1] : null;
    const next = nextId ? findArticle(nextId) : null;
    const credit = a.image?.credit || (safeUrl(a.image?.url) ? a.sources?.[0]?.name : '');
    const published = a.publishedAt ? new Date(a.publishedAt).toLocaleString('de-DE', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '';

    $('#rcontent').innerHTML = `
      <figure class="rimg">${media(a, t, { eager: true })}${credit && safeUrl(a.image?.url) ? `<figcaption>Bild: ${esc(credit)}</figcaption>` : ''}</figure>
      <div class="rbody">
        <p class="kick">${esc(t.label)}${a.kicker && a.kicker !== t.label ? ` · ${esc(a.kicker)}` : ''}</p>
        <h2 id="r-h">${esc(a.headline)}</h2>
        <p class="lede">${esc(a.teaser)}</p>
        <p class="meta">${published ? `<span>${esc(published)} Uhr</span>` : ''}<span>${readMin(a)} Min. Lesezeit</span><span>${(a.sources || []).length} ${(a.sources || []).length === 1 ? 'Quelle' : 'Quellen'}</span></p>
        ${a.whyItMatters ? `<div class="why"><h3>Warum das für dich zählt</h3><p>${esc(a.whyItMatters)}</p></div>` : ''}
        ${(a.keyPoints || []).length ? `<div class="keys"><h3>Das Wichtigste</h3><ul>${a.keyPoints.map((k) => `<li>${esc(k)}</li>`).join('')}</ul></div>` : ''}
        <div class="prose">${(a.body || []).map((p) => `<p>${esc(p)}</p>`).join('')}</div>
        ${(a.sources || []).length ? `<div class="srcs"><h3>Quellen & weiterlesen</h3><ul>${a.sources.filter((s) => safeUrl(s.url)).map((s) => `<li><a href="${esc(s.url)}" target="_blank" rel="noopener">${esc(s.name)}${s.title ? `: ${esc(s.title)}` : ''}</a></li>`).join('')}</ul></div>` : ''}
        <div class="fb">
          <p>Passt das zu dir? Dein Feedback steuert die nächsten Ausgaben.</p>
          <button type="button" class="btn${voteOf(a.id) === 1 ? ' on' : ''}" data-vote="1"><svg viewBox="0 0 24 24"><path d="M7 11v9H4v-9h3Zm0 0 4-7c1.5 0 2.5 1 2.2 2.6L12.6 10H18a2 2 0 0 1 2 2.3l-1.2 6A2 2 0 0 1 16.8 20H7"/></svg>Mehr davon</button>
          <button type="button" class="btn${voteOf(a.id) === -1 ? ' on' : ''}" data-vote="-1"><svg viewBox="0 0 24 24"><path d="M17 13V4h3v9h-3Zm0 0-4 7c-1.5 0-2.5-1-2.2-2.6l.6-3.4H6a2 2 0 0 1-2-2.3l1.2-6A2 2 0 0 1 7.2 4H17"/></svg>Weniger davon</button>
        </div>
        ${next ? `<nav class="rnext" aria-label="Nächster Artikel"><p>Als Nächstes</p><button type="button" data-goto="${esc(next.id)}"><figure class="ph">${media(next, topicOf(next.topic))}</figure><h3>${esc(next.headline)}</h3></button></nav>` : ''}
      </div>`;

    $('#rpos').textContent = idx > -1 ? `${idx + 1} / ${S.order.length}` : '';
    $('[data-act=prev]', dlg).disabled = idx <= 0;
    $('[data-act=next]', dlg).disabled = idx < 0 || idx >= S.order.length - 1;
    const sv = $('[data-act=save]', dlg);
    sv.classList.toggle('on', !!store.saved[id]);
    sv.setAttribute('aria-pressed', store.saved[id] ? 'true' : 'false');
    $('[data-act=speak]', dlg).hidden = !('speechSynthesis' in window);
    dlg.setAttribute('aria-labelledby', 'r-h');
    $('#rscroll').scrollTop = 0;
    $('#rprog').style.width = '0';
    if (!dlg.open) dlg.showModal();
    $('[data-act=close]', dlg).focus({ preventScroll: true });

    if (!store.read[id]) {
      store.read[id] = Date.now();
      persist();
      $$(`.card[data-id="${CSS.escape(id)}"]`).forEach((c) => c.classList.add('read'));
    }
    return true;
  }

  function closeReader(fromHash = false) {
    stopSpeaking();
    const dlg = $('#reader');
    if (dlg.open) dlg.close();
    S.readerId = null;
    if (!fromHash && location.hash.startsWith('#a-')) {
      if (S.readerByClick) history.back();
      else history.replaceState(null, '', location.pathname + location.search + viewHash());
    }
    S.readerByClick = false;
  }

  function step(dir) {
    const idx = S.order.indexOf(S.readerId);
    const id = S.order[idx + dir];
    if (id) {
      history.replaceState(null, '', `#a-${id}`);
      openReader(id);
    }
  }

  const voteOf = (id) => store.votes.find((v) => v.id === id)?.vote || 0;

  function vote(id, val) {
    const a = findArticle(id);
    if (!a) return;
    const prev = voteOf(id);
    store.votes = store.votes.filter((v) => v.id !== id);
    if (prev !== val) store.votes.push({ id, topic: a.topic, vote: val, headline: a.headline, kicker: a.kicker || '', at: new Date().toISOString() });
    store.votes = store.votes.slice(-300);
    store.feedbackDirty = true;
    persist();
    const t = topicOf(a.topic);
    toast(prev === val ? 'Feedback zurückgenommen' : val > 0 ? `Notiert: mehr zu „${a.kicker || t.label}“` : `Notiert: weniger zu „${a.kicker || t.label}“`);
    $$('#reader [data-vote]').forEach((b) => b.classList.toggle('on', Number(b.dataset.vote) === voteOf(id)));
  }

  function toggleSave(id) {
    const a = findArticle(id);
    if (!a) return;
    if (store.saved[id]) { delete store.saved[id]; toast('Von der Merkliste entfernt'); }
    else { store.saved[id] = { ...a, _savedAt: Date.now(), _edition: S.edition?.id }; toast('Gemerkt'); }
    store.feedbackDirty = true;
    persist();
    $$(`[data-save="${CSS.escape(id)}"]`).forEach((b) => { b.classList.toggle('on', !!store.saved[id]); b.setAttribute('aria-pressed', store.saved[id] ? 'true' : 'false'); });
    const sv = $('#reader [data-act=save]');
    if (S.readerId === id) { sv.classList.toggle('on', !!store.saved[id]); sv.setAttribute('aria-pressed', store.saved[id] ? 'true' : 'false'); }
    renderTopics();
    if (S.view.kind === 'saved' && !S.readerId) renderSaved();
  }

  // Vorlesen
  function stopSpeaking() {
    if ('speechSynthesis' in window) speechSynthesis.cancel();
    $('#reader [data-act=speak]')?.classList.remove('on');
  }
  function speak() {
    if (!('speechSynthesis' in window)) return;
    const btn = $('#reader [data-act=speak]');
    if (speechSynthesis.speaking) return stopSpeaking();
    const a = findArticle(S.readerId);
    if (!a) return;
    const text = [a.headline, a.teaser, ...(a.keyPoints?.length ? ['Das Wichtigste:', ...a.keyPoints] : []), ...(a.body || [])].join('. ').replace(/\.\./g, '.');
    const u = new SpeechSynthesisUtterance(text);
    u.lang = 'de-DE';
    const voice = speechSynthesis.getVoices().find((v) => v.lang?.startsWith('de'));
    if (voice) u.voice = voice;
    u.rate = 1.03;
    u.onend = u.onerror = () => btn.classList.remove('on');
    speechSynthesis.speak(u);
    btn.classList.add('on');
  }

  // ---------- Routing ----------
  function viewHash() {
    const v = S.view;
    return v.kind === 'topic' ? `#t-${v.topic}` : v.kind === 'saved' ? '#gemerkt' : '';
  }

  function route() {
    const h = decodeURIComponent(location.hash.slice(1));
    if (h.startsWith('a-')) {
      const id = h.slice(2);
      if (!S.order.length) renderMain();
      if (!openReader(id)) history.replaceState(null, '', location.pathname + viewHash());
      return;
    }
    if ($('#reader').open) closeReader(true);
    if (h.startsWith('t-')) S.view = { kind: 'topic', topic: h.slice(2) };
    else if (h === 'gemerkt') S.view = { kind: 'saved' };
    else if (S.view.kind !== 'search') S.view = { kind: 'home' };
    if (S.view.kind !== 'search') { $('#search').hidden = true; $('#q').value = ''; }
    renderTopics();
    renderMain();
    if (h && !h.startsWith('a-')) window.scrollTo({ top: Math.min(window.scrollY, $('.topics').offsetTop), behavior: 'instant' });
  }

  // ---------- Einstellungen ----------
  function renderSettings() {
    const p = S.profile;
    $('#s-topics').innerHTML = p.topics.map((t, i) => `
      <div class="st${t.weight ? '' : ' off'}" data-i="${i}" style="${tVars(t)}">
        <div class="st-h">
          <input type="color" value="${esc(/^#[0-9a-f]{6}$/i.test(t.color) ? t.color : '#666666')}" data-f="color" aria-label="Farbe für ${esc(t.label)}">
          <input class="lbl" value="${esc(t.label)}" data-f="label" aria-label="Name des Themas">
          <button type="button" class="icon del" data-del="${i}" aria-label="Thema ${esc(t.label)} löschen" title="Thema löschen"><svg viewBox="0 0 24 24"><path d="M5 7h14M10 7V5h4v2M7 7l1 13h8l1-13"/></svg></button>
        </div>
        <div class="st-w">
          <input type="range" min="0" max="5" step="1" value="${Number(t.weight) || 0}" data-f="weight" aria-label="Gewicht für ${esc(t.label)}" id="w-${esc(t.id)}">
          <output for="w-${esc(t.id)}">${weightLabel(t.weight)}</output>
        </div>
        <details>
          <summary>Stichwörter, Suchanfragen, Hinweise</summary>
          <div class="row"><label for="k-${esc(t.id)}">Stichwörter (mit Komma getrennt)</label><textarea id="k-${esc(t.id)}" rows="2" data-f="keywords">${esc((t.keywords || []).join(', '))}</textarea></div>
          <div class="row"><label for="q-${esc(t.id)}">Google-News-Suchen (eine pro Zeile)</label><textarea id="q-${esc(t.id)}" rows="2" data-f="queries">${esc((t.queries || []).join('\n'))}</textarea></div>
          <div class="row"><label for="n-${esc(t.id)}">Hinweis an die Redaktion</label><textarea id="n-${esc(t.id)}" rows="2" data-f="notes">${esc(t.notes || '')}</textarea></div>
        </details>
      </div>`).join('');
    $('#s-muted').innerHTML = (p.muted || []).map((m, i) => `<button type="button" data-unmute="${i}" aria-label="${esc(m)} wieder zulassen">${esc(m)}</button>`).join('') || '<span class="hint">Nichts stummgeschaltet.</span>';
    $('#s-name').value = p.name || '';
    $('#s-style').value = p.style || '';
    $$('input[name=density]').forEach((r) => (r.checked = r.value === store.density));
    $('#s-repo').value = store.repo || S.site.repo || '';
    $('#s-token').value = getToken();
    setStatus(store.dirty || store.feedbackDirty ? 'Es gibt Änderungen, die noch nicht im Repo sind.' : '', '');
  }

  const weightLabel = (w) => ['ausgeblendet', 'selten', 'ab und zu', 'normal', 'oft', 'unbedingt'][Number(w)] || '';

  function setStatus(msg, cls) {
    const s = $('#s-status');
    s.textContent = msg;
    s.className = `status ${cls || ''}`;
  }

  function editTopic(i, field, value) {
    const t = S.profile.topics[i];
    if (!t) return;
    if (field === 'weight') t.weight = Number(value);
    else if (field === 'keywords') t.keywords = value.split(',').map((s) => s.trim()).filter(Boolean);
    else if (field === 'queries') t.queries = value.split('\n').map((s) => s.trim()).filter(Boolean);
    else t[field] = value;
    touchProfile();
  }

  function slug(s) {
    return norm(s).normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 24) || 'thema';
  }

  // GitHub-Abgleich
  const b64 = (str) => { const bytes = new TextEncoder().encode(str); let bin = ''; bytes.forEach((b) => (bin += String.fromCharCode(b))); return btoa(bin); };
  const unb64 = (s) => new TextDecoder().decode(Uint8Array.from(atob(s.replace(/\s/g, '')), (c) => c.charCodeAt(0)));

  async function gh(path, opts = {}) {
    const repo = ($('#s-repo').value || '').trim();
    const token = ($('#s-token').value || '').trim();
    if (!/^[\w.-]+\/[\w.-]+$/.test(repo)) throw new Error('Repository bitte als besitzer/repo angeben.');
    if (!token) throw new Error('Bitte einen GitHub-Token eintragen.');
    store.repo = repo; setToken(token); persist();
    const r = await fetch(`https://api.github.com/repos/${repo}/contents/${path}${opts.method ? '' : `?ref=${encodeURIComponent(S.site.branch || 'main')}`}`, {
      ...opts,
      headers: { Accept: 'application/vnd.github+json', Authorization: `Bearer ${token}`, 'X-GitHub-Api-Version': '2022-11-28', ...(opts.body ? { 'Content-Type': 'application/json' } : {}) },
    });
    if (r.status === 404 && !opts.method) return null;
    if (!r.ok) {
      const m = await r.json().catch(() => ({}));
      throw new Error(r.status === 401 ? 'Token ungültig oder abgelaufen.' : r.status === 403 ? 'Der Token darf hier nicht schreiben (Contents: Read and write nötig).' : m.message || `GitHub antwortet mit ${r.status}`);
    }
    return r.json();
  }

  async function putFile(path, obj, message) {
    const cur = await gh(path);
    return gh(path, { method: 'PUT', body: JSON.stringify({ message, content: b64(JSON.stringify(obj, null, 2) + '\n'), branch: S.site.branch || 'main', ...(cur?.sha ? { sha: cur.sha } : {}) }) });
  }

  function feedbackPayload() {
    return {
      updatedAt: new Date().toISOString(),
      note: 'Von der News-Seite geschrieben. vote: 1 = mehr davon, -1 = weniger davon. saved = gemerkte Geschichten.',
      votes: store.votes,
      saved: Object.values(store.saved).map((a) => ({ id: a.id, topic: a.topic, headline: a.headline, kicker: a.kicker || '', savedAt: new Date(a._savedAt || Date.now()).toISOString() })),
    };
  }

  async function pushToRepo() {
    const btn = $('#s-push');
    btn.disabled = true;
    setStatus('Speichere…', '');
    try {
      S.profile.updatedAt = new Date().toISOString();
      await putFile('config/profile.json', S.profile, 'Profil über die News-Seite aktualisiert');
      await putFile('config/feedback.json', feedbackPayload(), 'Feedback von der News-Seite');
      S.repoProfile = structuredClone(S.profile);
      // Gespeicherte Fassung lokal behalten, bis die Seite sie selbst ausliefert
      store.profile = structuredClone(S.profile);
      store.dirty = false; store.feedbackDirty = false; persist();
      setStatus('Gespeichert. Die nächste Ausgabe nutzt dein neues Profil.', 'ok');
    } catch (e) {
      setStatus(e.message, 'err');
    } finally { btn.disabled = false; }
  }

  async function pullFromRepo() {
    setStatus('Lade…', '');
    try {
      const f = await gh('config/profile.json');
      if (!f) throw new Error('config/profile.json gibt es im Repo nicht.');
      S.repoProfile = JSON.parse(unb64(f.content));
      store.dirty = false; store.profile = null; persist();
      renderAll(); renderSettings();
      setStatus('Profil aus dem Repo geladen.', 'ok');
    } catch (e) { setStatus(e.message, 'err'); }
  }

  // ---------- Ereignisse ----------
  document.addEventListener('click', (e) => {
    const sv = e.target.closest('[data-save]');
    if (sv) { e.preventDefault(); toggleSave(sv.dataset.save); return; }
    const hit = e.target.closest('a[href^="#a-"]');
    if (hit) {
      e.preventDefault();
      const id = decodeURIComponent(hit.getAttribute('href').slice(3));
      history.pushState(null, '', `#a-${id}`);
      openReader(id, true);
      return;
    }
    if (e.target.id === 'to-current') loadEdition(S.current);
  });

  // Ersatzgrafik bei kaputten Bildern
  document.addEventListener('error', (e) => {
    const img = e.target;
    if (img.tagName !== 'IMG' || !img.dataset.fb) return;
    const a = findArticle(img.dataset.fb);
    const t = topicOf(a?.topic);
    img.outerHTML = cover(a || { id: img.dataset.fb }, t);
  }, true);

  const reader = $('#reader');
  reader.addEventListener('click', (e) => {
    if (e.target === reader) return closeReader();
    const act = e.target.closest('[data-act]')?.dataset.act;
    if (act === 'close') closeReader();
    else if (act === 'prev') step(-1);
    else if (act === 'next') step(1);
    else if (act === 'save') toggleSave(S.readerId);
    else if (act === 'speak') speak();
    else if (act === 'link') {
      const url = `${location.origin}${location.pathname}#a-${S.readerId}`;
      navigator.clipboard?.writeText(url).then(() => toast('Link kopiert'), () => toast(url));
    }
    const v = e.target.closest('[data-vote]');
    if (v) vote(S.readerId, Number(v.dataset.vote));
    const g = e.target.closest('[data-goto]');
    if (g) { history.replaceState(null, '', `#a-${g.dataset.goto}`); openReader(g.dataset.goto); }
  });
  reader.addEventListener('cancel', (e) => { e.preventDefault(); closeReader(); });
  $('#rscroll').addEventListener('scroll', (e) => {
    const el = e.currentTarget;
    const p = el.scrollTop / Math.max(1, el.scrollHeight - el.clientHeight);
    $('#rprog').style.width = `${Math.min(100, p * 100)}%`;
  }, { passive: true });

  document.addEventListener('keydown', (e) => {
    if (e.target.closest('input, textarea, select') || e.metaKey || e.ctrlKey || e.altKey) return;
    if (reader.open) {
      if (e.key === 'j' || e.key === 'ArrowRight') { e.preventDefault(); step(1); }
      else if (e.key === 'k' || e.key === 'ArrowLeft') { e.preventDefault(); step(-1); }
      else if (e.key === 's') toggleSave(S.readerId);
      return;
    }
    if ($('#settings').open) return;
    if (e.key === '/') { e.preventDefault(); openSearch(); }
    else if (e.key === 'j' && S.order.length) { e.preventDefault(); history.pushState(null, '', `#a-${S.order[0]}`); openReader(S.order[0], true); }
  });

  // Suche
  function openSearch() {
    const f = $('#search');
    f.hidden = false;
    $('#q').focus();
  }
  $('#btn-search').addEventListener('click', () => {
    const f = $('#search');
    if (f.hidden) openSearch();
    else { f.hidden = true; $('#q').value = ''; if (S.view.kind === 'search') { S.view = { kind: 'home' }; renderMain(); renderTopics(); } }
  });
  $('#search').addEventListener('submit', (e) => e.preventDefault());
  $('#q').addEventListener('input', (e) => {
    const q = e.target.value.trim();
    S.view = q ? { kind: 'search', q } : { kind: 'home' };
    if (location.hash) history.replaceState(null, '', location.pathname);
    renderTopics();
    renderMain();
  });
  $('#q').addEventListener('keydown', (e) => {
    if (e.key === 'Escape') { e.target.value = ''; e.target.dispatchEvent(new Event('input')); $('#search').hidden = true; }
  });

  // Ausgaben
  async function loadEdition(id) {
    try {
      const e = id === S.current && S.latest ? S.latest : await fetchJson(`data/archive/${encodeURIComponent(id)}.json`);
      S.edition = e;
      S.view = { kind: 'home' };
      history.replaceState(null, '', location.pathname);
      renderAll();
      window.scrollTo({ top: 0, behavior: 'instant' });
    } catch { toast('Diese Ausgabe ließ sich nicht laden.'); }
  }
  $('#ed-sel').addEventListener('change', (e) => loadEdition(e.target.value));

  // Einstellungen
  const settings = $('#settings');
  $('#btn-settings').addEventListener('click', () => { renderSettings(); settings.showModal(); });
  settings.addEventListener('click', (e) => {
    if (e.target === settings || e.target.closest('[data-act=close]')) return settings.close();
    const del = e.target.closest('[data-del]');
    if (del) {
      const i = Number(del.dataset.del);
      const t = S.profile.topics[i];
      S.profile.topics.splice(i, 1);
      touchProfile(); renderSettings();
      toast(`„${t.label}“ entfernt`);
    }
    const um = e.target.closest('[data-unmute]');
    if (um) { S.profile.muted.splice(Number(um.dataset.unmute), 1); touchProfile(); renderSettings(); }
  });
  settings.addEventListener('input', (e) => {
    const box = e.target.closest('.st');
    if (box && e.target.dataset.f) {
      const i = Number(box.dataset.i);
      if (e.target.dataset.f === 'weight') {
        $('output', box).textContent = weightLabel(e.target.value);
        box.classList.toggle('off', e.target.value === '0');
      }
      if (e.target.dataset.f === 'color') box.style.cssText = tVars({ color: e.target.value });
      clearTimeout(editTopic._t);
      const { f } = e.target.dataset; const val = e.target.value;
      editTopic._t = setTimeout(() => editTopic(i, f, val), f === 'weight' || f === 'color' ? 0 : 400);
    }
    if (e.target.id === 's-name') { S.profile.name = e.target.value.trim(); touchProfile(); }
    if (e.target.id === 's-style') { clearTimeout(editTopic._s); const v = e.target.value; editTopic._s = setTimeout(() => { S.profile.style = v; touchProfile(); }, 400); }
    if (e.target.name === 'density') { store.density = e.target.value; persist(); renderAll(); }
  });
  $('#s-add').addEventListener('click', () => {
    const palette = ['#0f766e', '#b45309', '#be123c', '#4338ca', '#15803d', '#a21caf', '#0369a1'];
    const base = 'Neues Thema';
    let id = slug(base + '-' + Date.now().toString(36).slice(-3));
    S.profile.topics.push({ id, label: base, color: palette[S.profile.topics.length % palette.length], weight: 3, keywords: [], queries: [], notes: '' });
    touchProfile(); renderSettings();
    const last = $$('#s-topics .st').at(-1);
    last.querySelector('details').open = true;
    const lbl = last.querySelector('.lbl');
    lbl.focus(); lbl.select();
    toast('Gib dem Thema einen Namen und ein paar Stichwörter');
  });
  $('#s-mute-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const v = $('#s-mute').value.trim();
    if (!v) return;
    S.profile.muted = [...new Set([...(S.profile.muted || []), v])];
    $('#s-mute').value = '';
    touchProfile(); renderSettings();
  });
  $('#s-push').addEventListener('click', pushToRepo);
  $('#s-pull').addEventListener('click', pullFromRepo);
  $('#s-copy').addEventListener('click', () => {
    const json = JSON.stringify({ profile: S.profile, feedback: feedbackPayload() }, null, 2);
    navigator.clipboard?.writeText(json).then(() => setStatus('Profil und Feedback kopiert.', 'ok'), () => setStatus('Kopieren hat nicht geklappt.', 'err'));
  });
  $('#s-reset').addEventListener('click', () => {
    store.profile = null; store.dirty = false; persist();
    renderAll(); renderSettings();
    setStatus('Lokale Änderungen verworfen, das Profil aus dem Repo gilt wieder.', 'ok');
  });
  $('#s-token').addEventListener('change', (e) => setToken(e.target.value.trim()));

  window.addEventListener('hashchange', route);
  window.addEventListener('popstate', () => { if (!location.hash.startsWith('#a-') && reader.open) closeReader(true); });

  // ---------- Start ----------
  async function start() {
    const [site, profile, edition, archive] = await Promise.all([
      fetchJson('config/site.json').catch(() => null),
      fetchJson('config/profile.json').catch(() => null),
      fetchJson('data/edition.json').catch(() => null),
      fetchJson('data/archive/index.json').catch(() => []),
    ]);
    if (site) S.site = { ...S.site, ...site };
    // Mit Token das Profil frisch aus dem Repo holen (die Seite selbst kann ein paar Minuten hinterherhängen)
    const fresh = await repoFile('config/profile.json');
    S.repoProfile = fresh && (!profile?.updatedAt || (fresh.updatedAt || '') >= profile.updatedAt) ? fresh : profile;
    S.edition = edition;
    S.latest = edition;
    S.current = edition?.id || null;
    S.archive = Array.isArray(archive) ? archive : [];
    if (edition && S.archive[0]?.id !== edition.id) S.archive.unshift({ id: edition.id, label: edition.label, generatedAt: edition.generatedAt });

    if (edition) {
      const first = !Object.keys(store.seen).length;
      for (const a of edition.articles) if (!first && !store.seen[a.id]) S.newIds.add(a.id);
      setTimeout(() => {
        const now = Date.now();
        for (const a of edition.articles) store.seen[a.id] ??= now;
        // alte Einträge aufräumen (älter als 60 Tage)
        const cut = now - 60 * 864e5;
        for (const k of ['seen', 'read']) for (const [id, ts] of Object.entries(store[k])) if (ts < cut) delete store[k][id];
        store.lastVisit = now;
        persist();
      }, 4000);
    }
    renderAll();
    route();
  }
  start();
}
