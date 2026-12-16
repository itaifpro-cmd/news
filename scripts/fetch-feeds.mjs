#!/usr/bin/env node
// Holt alle Feeds aus config/sources.json (plus Google-News-Suchen aus den
// Themen in config/profile.json) und schreibt data/feeds.json.
// Ohne Abhängigkeiten, Node >= 18. Läuft in GitHub Actions (freies Netz).
//
//   node scripts/fetch-feeds.mjs            -> data/feeds.json
//   node scripts/fetch-feeds.mjs --dry      -> nur Statistik ausgeben

import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { stripHidden, suspicious, badUrl } from './guard.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const UA = 'Mozilla/5.0 (compatible; PersonalNewsDesk/1.0; +https://github.com)';
const DRY = process.argv.includes('--dry');

const readJson = async (p) => JSON.parse(await readFile(join(ROOT, p), 'utf8'));

// ---------- kleine XML/HTML-Helfer ----------

const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', hellip: '…', ndash: '–', mdash: '—', laquo: '«', raquo: '»', bdquo: '„', ldquo: '“', rdquo: '”', lsquo: '‘', rsquo: '’', auml: 'ä', ouml: 'ö', uuml: 'ü', Auml: 'Ä', Ouml: 'Ö', Uuml: 'Ü', szlig: 'ß', eacute: 'é', shy: '\u00ad', zwnj: '', zwj: '' };

export function decode(s = '') {
  return s
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)))
    .replace(/&([a-z]+);/gi, (m, n) => ENT[n] ?? m);
}

export function stripHtml(s = '') {
  return stripHidden(decode(decode(s)))
    .replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

const esc = (n) => n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

function tag(block, name) {
  const m = block.match(new RegExp(`<${esc(name)}(?:\\s[^>]*)?>([\\s\\S]*?)</${esc(name)}>`, 'i'));
  return m ? m[1].trim() : '';
}

function attr(block, tagName, attrName, filter) {
  const re = new RegExp(`<${esc(tagName)}\\b([^>]*)>`, 'gi');
  for (const m of block.matchAll(re)) {
    const attrs = m[1];
    if (filter && !filter(attrs)) continue;
    const a = attrs.match(new RegExp(`\\b${esc(attrName)}\\s*=\\s*["']([^"']+)["']`, 'i'));
    if (a) return decode(a[1]);
  }
  return '';
}

function firstImg(html = '') {
  const m = decode(decode(html)).match(/<img\b[^>]*\bsrc\s*=\s*["']([^"']+)["']/i);
  return m ? m[1] : '';
}

function absolutize(u, base) {
  if (!u) return '';
  try { return new URL(u, base).href; } catch { return ''; }
}

// Tracking-Parameter entfernen, damit Links sauber und Dubletten erkennbar sind
export function cleanUrl(u) {
  try {
    const url = new URL(u);
    for (const k of [...url.searchParams.keys()]) {
      if (/^(utm_|wt_|at_|mc_|ref$|ref_src$|rss$|feed$|cmpid$|ns_|xtor$)/i.test(k)) url.searchParams.delete(k);
    }
    if (/^#?(omrss|ref=rss|rss)$/i.test(url.hash)) url.hash = '';
    return url.href;
  } catch { return u; }
}

const cut = (s, n) => (s.length > n ? s.slice(0, n - 1).replace(/\s+\S*$/, '') + '…' : s);
const hash = (s) => createHash('sha1').update(s).digest('hex').slice(0, 12);

export function isUsableImage(u) {
  if (!u || badUrl(u, { max: 600 })) return false;
  if (/\.(svg|gif)(\?|$)/i.test(u)) return false;
  if (/(pixel|tracking|spacer|1x1|feeds\.feedburner|gravatar|emoji|logo|cpx\.php|\/cpx\.|vgwort|met\.vgwort)/i.test(u)) return false;
  return true;
}

// Thumbnails auf größere Varianten umbiegen, wo das Muster eindeutig ist
function bigger(u) {
  if (!u) return u;
  // WordPress: bild-150x150.png -> bild.png
  return u.replace(/(\/wp-content\/uploads\/[^?#]+?)-\d{2,4}x\d{2,4}(\.(?:jpe?g|png|webp))/i, '$1$2');
}

function cleanSummary(s) {
  return s
    .replace(/The post .{0,200}? appeared first on .{0,80}?\.?$/i, '')
    .replace(/\s*weiterlesen auf \S+\s*$/i, '')
    .replace(/\s*\(\s*[^()]{0,80}(,[^()]{0,60})*\)\s*$/, (m) => (/^\s*\(\s*[A-ZÄÖÜ0-9]/.test(m) && m.includes(' , ') ? '' : m))
    .replace(/\s*(Article URL|Comments URL):[\s\S]*$/i, '')
    .replace(/\s*Weiterlesen\s*$/i, '')
    .trim();
}

// ---------- Feed-Parser (RSS 2.0, Atom, RDF) ----------

export function parseFeed(xml, feed) {
  const items = [];
  const blocks = xml.match(/<item\b[\s\S]*?<\/item>/gi) || xml.match(/<entry\b[\s\S]*?<\/entry>/gi) || [];
  for (const b of blocks) {
    const title = stripHtml(tag(b, 'title'));
    let link = stripHtml(tag(b, 'link'));
    if (!link || !/^https?:/.test(link)) {
      link = attr(b, 'link', 'href', (a) => !/rel\s*=\s*["'](?!alternate)/i.test(a)) || attr(b, 'link', 'href');
    }
    if (!link) link = stripHtml(tag(b, 'guid'));
    if (!title || !/^https?:/.test(link)) continue;
    link = cleanUrl(link);

    const rawDesc = tag(b, 'description') || tag(b, 'summary') || '';
    const rawContent = tag(b, 'content:encoded') || tag(b, 'content') || '';
    const date = stripHtml(tag(b, 'pubDate') || tag(b, 'published') || tag(b, 'updated') || tag(b, 'dc:date'));

    let image =
      attr(b, 'media:content', 'url', (a) => !/medium\s*=\s*["'](?!image)/i.test(a) && !/type\s*=\s*["'](?!image)/i.test(a)) ||
      attr(b, 'media:thumbnail', 'url') ||
      attr(b, 'enclosure', 'url', (a) => /type\s*=\s*["']image/i.test(a) || /\.(jpe?g|png|webp)/i.test(a)) ||
      firstImg(rawContent) ||
      firstImg(rawDesc);
    image = bigger(absolutize(image, link));
    if (!isUsableImage(image)) image = '';

    let source = feed.name;
    let cleanTitle = title;
    if (feed.google) {
      const src = stripHtml(tag(b, 'source'));
      if (src) {
        source = src;
        cleanTitle = title.replace(new RegExp(`\\s+-\\s+${esc(src)}$`), '');
      }
    }

    const published = date ? new Date(date) : null;
    const summary = cut(cleanSummary(stripHtml(rawDesc || rawContent).replace(new RegExp(`^${esc(cleanTitle)}\\s*`), '')), 420);
    // Verdächtige Texte (Anweisungen an eine KI, versteckte Zeichen) markieren;
    // die Redaktion bekommt sie nicht als Kandidaten.
    const flag = suspicious(title, stripHtml(rawDesc), stripHtml(rawContent), link);
    items.push({
      id: hash(link),
      title: cleanTitle,
      url: link,
      source,
      feed: feed.id,
      topics: feed.topics || [],
      lang: feed.lang || 'de',
      publishedAt: published && !isNaN(published) ? published.toISOString() : null,
      summary,
      image: image || null,
      ...(feed.google ? { via: 'Google News' } : {}),
      ...(flag ? { flagged: flag } : {}),
    });
  }
  return items;
}

// ---------- Netzwerk ----------

async function get(url, { timeout = 15000, max = 3_000_000 } = {}) {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), timeout);
  try {
    const res = await fetch(url, {
      signal: ctl.signal,
      redirect: 'follow',
      headers: { 'user-agent': UA, accept: 'application/rss+xml, application/atom+xml, application/xml, text/xml, text/html;q=0.8, */*;q=0.5', 'accept-language': 'de,en;q=0.8' },
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const reader = res.body.getReader();
    const chunks = [];
    let size = 0;
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(value);
      size += value.length;
      if (size > max) { ctl.abort(); break; }
    }
    return { text: Buffer.concat(chunks).toString('utf8'), url: res.url };
  } finally {
    clearTimeout(t);
  }
}

async function pool(list, n, fn) {
  const out = new Array(list.length);
  let i = 0;
  await Promise.all(Array.from({ length: Math.min(n, list.length) }, async () => {
    while (i < list.length) {
      const k = i++;
      out[k] = await fn(list[k], k);
    }
  }));
  return out;
}

const OG_RE = [
  /<meta[^>]+(?:property|name)\s*=\s*["'](?:og:image(?::secure_url)?|twitter:image(?::src)?)["'][^>]*content\s*=\s*["']([^"']+)["']/i,
  /<meta[^>]+content\s*=\s*["']([^"']+)["'][^>]*(?:property|name)\s*=\s*["'](?:og:image(?::secure_url)?|twitter:image(?::src)?)["']/i,
];

export async function ogImage(url) {
  try {
    const { text, url: finalUrl } = await get(url, { timeout: 9000, max: 400_000 });
    for (const re of OG_RE) {
      const m = text.match(re);
      if (m) {
        const img = bigger(absolutize(decode(m[1]), finalUrl));
        if (isUsableImage(img)) return img;
      }
    }
  } catch {}
  return '';
}

// ---------- Hauptlauf ----------

async function main() {
  const sources = await readJson('config/sources.json');
  const profile = await readJson('config/profile.json');

  const feeds = [...sources.feeds];
  if (sources.googleNews?.enabled) {
    const { hl = 'de', gl = 'DE', ceid = 'DE:de' } = sources.googleNews;
    for (const t of profile.topics || []) {
      // Ohne eigene Suchen: nach dem Namen des Themas suchen (z. B. neu in der App angelegt)
      const hasFeed = sources.feeds.some((f) => (f.topics || []).includes(t.id));
      const queries = t.queries?.length ? t.queries : t.weight > 0 && t.label && !t.keywords?.length && !hasFeed ? [t.label] : [];
      for (const q of queries) {
        feeds.push({
          id: `gn-${t.id}-${hash(q).slice(0, 6)}`,
          name: `Google News: ${q}`,
          url: `https://news.google.com/rss/search?q=${encodeURIComponent(q + ' when:3d')}&hl=${hl}&gl=${gl}&ceid=${ceid}`,
          topics: [t.id],
          lang: hl,
          google: true,
        });
      }
    }
  }

  const maxAge = (sources.maxAgeHours || 96) * 3600e3;
  const now = Date.now();
  const status = [];
  const all = [];

  await pool(feeds, 8, async (feed) => {
    try {
      const { text } = await get(feed.url);
      let items = parseFeed(text, feed)
        .filter((it) => !it.publishedAt || now - Date.parse(it.publishedAt) < maxAge)
        .slice(0, sources.maxItemsPerFeed || 30);
      status.push({ id: feed.id, name: feed.name, url: feed.url, ok: true, count: items.length, withImage: items.filter((i) => i.image).length });
      all.push(...items);
    } catch (e) {
      status.push({ id: feed.id, name: feed.name, url: feed.url, ok: false, count: 0, error: String(e.message || e).slice(0, 160) });
    }
  });

  // Dubletten (gleiche URL) zusammenführen
  const byId = new Map();
  for (const it of all) {
    const prev = byId.get(it.id);
    if (!prev) byId.set(it.id, it);
    else {
      prev.topics = [...new Set([...prev.topics, ...it.topics])];
      prev.image ||= it.image;
    }
  }
  const items = [...byId.values()];

  // Fehlende Bilder über og:image der Artikelseite nachladen (nicht für Google-News-Weiterleitungen)
  const need = items
    .filter((it) => !it.image && !it.via)
    .sort((a, b) => Date.parse(b.publishedAt || 0) - Date.parse(a.publishedAt || 0))
    .slice(0, 400);
  await pool(need, 10, async (it) => {
    const img = await ogImage(it.url);
    if (img) { it.image = img; it.imageFrom = 'og'; }
  });

  items.sort((a, b) => Date.parse(b.publishedAt || 0) - Date.parse(a.publishedAt || 0));
  status.sort((a, b) => a.id.localeCompare(b.id));

  const out = {
    generatedAt: new Date().toISOString(),
    stats: { feeds: status.length, ok: status.filter((s) => s.ok).length, items: items.length, withImage: items.filter((i) => i.image).length, flagged: items.filter((i) => i.flagged).length },
    feeds: status,
    items,
  };

  console.log(`Feeds: ${out.stats.ok}/${out.stats.feeds} ok · ${out.stats.items} Meldungen · ${out.stats.withImage} mit Bild`);
  for (const s of status.filter((s) => !s.ok)) console.log(`  ✗ ${s.id}: ${s.error}`);
  for (const it of items.filter((i) => i.flagged)) console.log(`  ⚑ verdächtig (${it.flagged}): ${it.source} · ${it.url}`);
  if (DRY) return;
  await mkdir(join(ROOT, 'data'), { recursive: true });
  await writeFile(join(ROOT, 'data/feeds.json'), JSON.stringify(out, null, 1) + '\n');
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main().catch((e) => { console.error(e); process.exit(1); });
}
