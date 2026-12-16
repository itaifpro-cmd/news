#!/usr/bin/env node
// Werkzeuge für die Redaktions-Routine.
//
//   node scripts/edition.mjs candidates [--hours 48] [--per-topic 12] [--no-fetch]
//       Holt feeds.json vom Branch "feeds" nach data/feeds.json und zeigt die
//       passendsten Meldungen pro Thema, ohne die aus den letzten Ausgaben.
//   node scripts/edition.mjs validate [datei]
//       Prüft eine Ausgabe (Standard: data/edition.json).
//   node scripts/edition.mjs publish
//       Prüft data/edition.json, legt sie im Archiv ab und baut den Archiv-Index.

import { readFile, writeFile, readdir, unlink, mkdir } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const P = (p) => join(ROOT, p);
const readJson = async (p) => JSON.parse(await readFile(P(p), 'utf8'));
const ARCHIVE_KEEP = 90;

const args = process.argv.slice(2);
const cmd = args[0];
const opt = (name, def) => {
  const i = args.indexOf(`--${name}`);
  return i > -1 ? args[i + 1] : def;
};

// ---------------- candidates ----------------

function norm(s = '') {
  return s.toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '');
}

function hits(text, kw) {
  const k = norm(kw);
  if (k.length <= 3) return new RegExp(`(^|[^a-z0-9])${k.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}([^a-z0-9]|$)`).test(text);
  return text.includes(k);
}

async function recentUrls(n = 6) {
  const urls = new Set();
  const files = [];
  if (existsSync(P('data/edition.json'))) files.push('data/edition.json');
  if (existsSync(P('data/archive'))) {
    const list = (await readdir(P('data/archive'))).filter((f) => /^\d{4}-.*\.json$/.test(f)).sort().reverse().slice(0, n);
    files.push(...list.map((f) => `data/archive/${f}`));
  }
  for (const f of files) {
    try {
      const e = await readJson(f);
      for (const a of e.articles || []) for (const s of a.sources || []) urls.add(s.url);
      for (const q of e.quickHits || []) urls.add(q.url);
    } catch {}
  }
  return urls;
}

// Holt feeds.json vom Branch "feeds" (dort schreibt der GitHub-Workflow hin)
async function pullFeeds() {
  try {
    execFileSync('git', ['fetch', '-q', '--depth=1', 'origin', 'feeds'], { cwd: ROOT, stdio: 'pipe' });
    const json = execFileSync('git', ['show', 'FETCH_HEAD:feeds.json'], { cwd: ROOT, maxBuffer: 64e6 });
    await writeFile(P('data/feeds.json'), json);
  } catch (e) {
    console.log(`! Konnte den Branch "feeds" nicht holen (${String(e.message).split('\n')[0]}) — nutze vorhandene data/feeds.json, falls da.`);
  }
}

async function candidates() {
  if (!args.includes('--no-fetch')) await pullFeeds();
  const hours = Number(opt('hours', 48));
  const perTopic = Number(opt('per-topic', 12));
  const profile = await readJson('config/profile.json');
  if (!existsSync(P('data/feeds.json'))) {
    console.log('data/feeds.json fehlt — nur mit WebSearch recherchieren.');
    return;
  }
  const feeds = await readJson('data/feeds.json');
  const ageH = (Date.now() - Date.parse(feeds.generatedAt)) / 3600e3;
  console.log(`# Feeds vom ${feeds.generatedAt} (vor ${ageH.toFixed(1)} h) · ${feeds.stats.ok}/${feeds.stats.feeds} Feeds ok · ${feeds.stats.items} Meldungen`);
  if (ageH > 10) console.log('! Feeds sind älter als 10 Stunden — aktuelle Lage zusätzlich per WebSearch prüfen.');

  const used = await recentUrls();
  const muted = (profile.muted || []).map(norm);
  const prefer = new Set((profile.preferredSources || []).map(norm));
  const topics = (profile.topics || []).filter((t) => t.weight > 0);
  const now = Date.now();
  const groups = Object.fromEntries(topics.map((t) => [t.id, []]));

  for (const it of feeds.items) {
    if (used.has(it.url)) continue;
    const age = it.publishedAt ? (now - Date.parse(it.publishedAt)) / 3600e3 : 24;
    if (age > hours) continue;
    const text = norm(`${it.title} ${it.summary}`);
    const title = norm(it.title);
    if (muted.some((m) => text.includes(m))) continue;

    let best = null;
    for (const t of topics) {
      let s = 0;
      for (const kw of t.keywords || []) {
        if (hits(title, kw)) s += 2;
        else if (hits(text, kw)) s += 1;
      }
      if (it.topics.includes(t.id)) s += (t.keywords || []).length ? 1.5 : 3;
      if (s <= 0) continue;
      const score = s * (0.6 + t.weight * 0.4) + Math.max(0, 3 - age / 12) + (it.image ? 0.7 : 0) + (prefer.has(norm(it.source)) ? 0.5 : 0);
      if (!best || score > best.score) best = { t: t.id, score };
    }
    if (best) groups[best.t].push({ ...it, score: best.score, age });
  }

  for (const t of topics) {
    const list = groups[t.id].sort((a, b) => b.score - a.score).slice(0, perTopic);
    console.log(`\n## ${t.label} [${t.id}] · Gewicht ${t.weight} · ${groups[t.id].length} Treffer`);
    if (t.notes) console.log(`   Fokus: ${t.notes}`);
    for (const it of list) {
      console.log(`- ${it.title}`);
      console.log(`  ${it.source} · vor ${it.age.toFixed(0)} h · ${it.image ? 'Bild ✓' : 'kein Bild'}${it.via ? ' · via Google News' : ''}`);
      console.log(`  url: ${it.url}`);
      if (it.image) console.log(`  img: ${it.image}`);
      if (it.summary) console.log(`  ${it.summary.slice(0, 260)}`);
    }
  }
}

// ---------------- validate ----------------

const isUrl = (u) => typeof u === 'string' && /^https:\/\/[^\s]+$/.test(u);
const isStr = (s, min = 1) => typeof s === 'string' && s.trim().length >= min;

export async function validate(edition) {
  const profile = await readJson('config/profile.json');
  const topicIds = new Set(profile.topics.map((t) => t.id));
  const errors = [];
  const warn = [];
  const e = edition;

  if (!isStr(e.id) || !/^\d{4}-\d{2}-\d{2}-[a-z0-9-]+$/.test(e.id)) errors.push('id muss wie "2026-12-16-morgen" aussehen');
  if (!isStr(e.label)) errors.push('label fehlt');
  if (!e.generatedAt || isNaN(Date.parse(e.generatedAt))) errors.push('generatedAt ist kein Datum');
  if (!e.briefing || !isStr(e.briefing.title) || !isStr(e.briefing.text, 40)) errors.push('briefing.title/text fehlt');
  if (!Array.isArray(e.briefing?.points) || e.briefing.points.length < 3) warn.push('briefing.points: mindestens 3 Punkte empfohlen');
  if (!Array.isArray(e.articles) || e.articles.length < 5) errors.push('mindestens 5 Artikel');

  const ids = new Set();
  let heroes = 0;
  (e.articles || []).forEach((a, i) => {
    const w = `articles[${i}] (${a.id || '?'})`;
    if (!isStr(a.id) || !/^[a-z0-9-]+$/.test(a.id)) errors.push(`${w}: id nur a-z, 0-9, -`);
    if (ids.has(a.id)) errors.push(`${w}: id doppelt`);
    ids.add(a.id);
    if (!topicIds.has(a.topic)) errors.push(`${w}: topic "${a.topic}" gibt es im Profil nicht`);
    if (!isStr(a.headline, 10)) errors.push(`${w}: headline fehlt`);
    else if (a.headline.length > 130) warn.push(`${w}: headline länger als 130 Zeichen`);
    if (!isStr(a.teaser, 30)) errors.push(`${w}: teaser fehlt/zu kurz`);
    if (!Array.isArray(a.body) || a.body.length < 2 || !a.body.every((p) => isStr(p, 40))) errors.push(`${w}: body braucht ≥ 2 Absätze`);
    if (!Array.isArray(a.keyPoints) || a.keyPoints.length < 2) warn.push(`${w}: keyPoints < 2`);
    if (!isStr(a.whyItMatters, 20)) warn.push(`${w}: whyItMatters fehlt`);
    if (!Array.isArray(a.sources) || !a.sources.length || !a.sources.every((s) => isStr(s.name) && isUrl(s.url))) errors.push(`${w}: sources braucht name + https-url`);
    if (a.image != null) {
      if (!isUrl(a.image.url)) errors.push(`${w}: image.url muss https sein (oder image: null)`);
      if (!isStr(a.image.alt)) warn.push(`${w}: image.alt fehlt`);
    }
    if (a.publishedAt && isNaN(Date.parse(a.publishedAt))) errors.push(`${w}: publishedAt ungültig`);
    if (!['hero', 'large', 'normal'].includes(a.size || 'normal')) errors.push(`${w}: size muss hero|large|normal sein`);
    if (a.size === 'hero') heroes++;
    if (typeof a.relevance !== 'number' || a.relevance < 0 || a.relevance > 100) warn.push(`${w}: relevance 0–100 fehlt`);
  });
  if (heroes !== 1) errors.push(`genau ein Artikel braucht size "hero" (sind ${heroes})`);
  const noImg = (e.articles || []).filter((a) => !a.image).length;
  if (noImg) warn.push(`${noImg} Artikel ohne Bild (Seite zeigt dann eine Themen-Grafik)`);
  (e.quickHits || []).forEach((q, i) => {
    if (!isStr(q.text) || !isUrl(q.url) || !topicIds.has(q.topic)) errors.push(`quickHits[${i}]: text, https-url und gültiges topic nötig`);
  });
  return { errors, warn };
}

async function runValidate(file = 'data/edition.json') {
  const e = await readJson(file);
  const { errors, warn } = await validate(e);
  for (const w of warn) console.log(`  ⚠ ${w}`);
  for (const x of errors) console.log(`  ✗ ${x}`);
  console.log(errors.length ? `✗ ${errors.length} Fehler in ${file}` : `✓ ${file} ist gültig (${e.articles.length} Artikel, ${(e.quickHits || []).length} Kurzmeldungen)`);
  return errors.length === 0;
}

// ---------------- publish ----------------

async function publish() {
  if (!(await runValidate())) process.exit(1);
  const e = await readJson('data/edition.json');
  await mkdir(P('data/archive'), { recursive: true });
  await writeFile(P(`data/archive/${e.id}.json`), JSON.stringify(e, null, 1) + '\n');

  let files = (await readdir(P('data/archive'))).filter((f) => /^\d{4}-.*\.json$/.test(f)).sort().reverse();
  for (const f of files.slice(ARCHIVE_KEEP)) await unlink(P(`data/archive/${f}`));
  files = files.slice(0, ARCHIVE_KEEP);

  const index = [];
  for (const f of files) {
    try {
      const a = await readJson(`data/archive/${f}`);
      const hero = a.articles.find((x) => x.size === 'hero') || a.articles[0];
      index.push({ id: a.id, label: a.label, generatedAt: a.generatedAt, count: a.articles.length, headline: hero?.headline || '' });
    } catch {}
  }
  index.sort((a, b) => Date.parse(b.generatedAt) - Date.parse(a.generatedAt));
  await writeFile(P('data/archive/index.json'), JSON.stringify(index, null, 1) + '\n');
  console.log(`✓ Archiviert als data/archive/${e.id}.json · Archiv: ${index.length} Ausgaben`);
}

// ----------------

const run = { candidates, validate: () => runValidate(args[1]).then((ok) => process.exit(ok ? 0 : 1)), publish }[cmd];
if (!run) {
  console.log('Befehle: candidates | validate [datei] | publish');
  process.exit(1);
}
await run();
