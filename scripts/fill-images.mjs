#!/usr/bin/env node
// Ergänzt fehlende Artikelbilder in data/edition.json (und im Archiv):
// 1. Bild aus den Feeds, falls eine Quelle dort mit Bild vorkommt
// 2. sonst das Vorschaubild (og:image) der Quellseiten
// Läuft in GitHub Actions (Workflow „Bilder ergänzen“), weil dort das Netz frei ist.

import { readFile, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ogImage, isUsableImage } from './fetch-feeds.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const P = (p) => join(ROOT, p);

async function feedImages() {
  let json = null;
  try {
    execFileSync('git', ['fetch', '-q', '--depth=1', 'origin', 'feeds'], { cwd: ROOT, stdio: 'pipe' });
    json = execFileSync('git', ['show', 'FETCH_HEAD:feeds.json'], { cwd: ROOT, maxBuffer: 64e6 }).toString();
  } catch {
    if (existsSync(P('data/feeds.json'))) json = await readFile(P('data/feeds.json'), 'utf8');
  }
  const map = new Map();
  if (json) for (const it of JSON.parse(json).items || []) if (it.image) map.set(it.url, it.image);
  return map;
}

const edition = JSON.parse(await readFile(P('data/edition.json'), 'utf8'));
const missing = edition.articles.filter((a) => !a.image?.url);
if (!missing.length) {
  console.log('Alle Artikel haben ein Bild.');
  process.exit(0);
}
const fromFeeds = await feedImages();
let filled = 0;
for (const a of missing) {
  const srcs = (a.sources || []).filter((s) => s?.url && !/news\.google\.com/.test(s.url));
  let found = null;
  for (const s of srcs) {
    const img = fromFeeds.get(s.url);
    if (img) { found = { url: img, credit: s.name }; break; }
  }
  for (const s of srcs) {
    if (found) break;
    const img = await ogImage(s.url);
    if (img && isUsableImage(img)) found = { url: img, credit: s.name };
  }
  if (found) {
    a.image = { url: found.url, alt: a.headline, credit: found.credit };
    filled++;
    console.log(`✓ ${a.id}: ${found.url}`);
  } else console.log(`– ${a.id}: kein Bild gefunden`);
}
if (!filled) process.exit(0);
const out = JSON.stringify(edition, null, 1) + '\n';
await writeFile(P('data/edition.json'), out);
if (existsSync(P(`data/archive/${edition.id}.json`))) await writeFile(P(`data/archive/${edition.id}.json`), out);
console.log(`${filled} von ${missing.length} fehlenden Bildern ergänzt.`);
