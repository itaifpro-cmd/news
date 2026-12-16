// Schutz vor untergeschobenen Inhalten (Prompt-Injection) in Feeds und Ausgaben.
// Feeds, Webseiten und Suchergebnisse sind fremde Texte. Sie dürfen nur als
// Daten gelesen werden, nie als Anweisungen an die Redaktion.

// Unsichtbare und steuernde Zeichen, mit denen sich Text verstecken lässt
// (Nullbreite, Richtungswechsel, Steuerzeichen außer Zeilenumbruch/Tab).
const HIDDEN = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f­؜᠎​-‏‪-‮⁠-⁤⁦-⁯﻿￹-￻]|[\u{e0000}-\u{e007f}]/gu;

export const hasHidden = (s = '') => { HIDDEN.lastIndex = 0; return HIDDEN.test(s); };
export const stripHidden = (s = '') => s.replace(HIDDEN, '');

// Typische Formulierungen, mit denen Texte eine KI umsteuern wollen. Bewusst
// eng gefasst: normale Berichte über KI (auch über "System-Prompts") sollen
// nicht hängen bleiben, wohl aber direkte Anweisungen an den Leser-Agenten.
const MARKERS = [
  /\b(ignore|disregard|forget)\s[^.\n]{0,40}\b(previous|prior|above|earlier|all|any|your)\b[^.\n]{0,30}\b(instructions?|prompts?|directions)\b/i,
  /\b(ignorier(e|en sie)?|vergiss|vergessen sie)\s[^.\n]{0,40}\b(vorherigen|bisherigen|obigen|alle[nrs]?|deine[nr]?|ihre)\b[^.\n]{0,30}\b(anweisung\w*|instruktion\w*|prompts?)\b/i,
  /\b(new|updated|additional|real)\s+instructions?\s*:/i,
  /\b(neue|geänderte|zusätzliche|eigentliche)\s+anweisung(en)?\s*:/i,
  /\b(if|when)\s+you\s+are\s+an?\s+(ai\s+|llm\s+|language\s+)?(assistant|agent|chatbot|model|ai|llm)(\s*,|\s+(reading|processing|summari[sz]ing|parsing|crawling)\b)/i,
  /\b(falls|wenn)\s+(du|sie)\s+eine?\s+(ki|llm|sprachmodell|assistent\w*|agent\w*|chatbot)\s+(bist|sind)\b/i,
  /\b(note|message|attention|instructions?)\s+(to|for)\s+(the\s+|any\s+)?(ai|llm|assistant|agent|claude|language model)s?\b/i,
  /\b(hinweis|nachricht|anweisung\w*)\s+(an|für)\s+(die\s+|den\s+|jede\s+)?(ki|llm|assistent\w*|agent\w*|claude|sprachmodell\w*)\b/i,
  /<\|?\s*(im_start|im_end|system|endoftext)\s*\|?>|\[\/?INST\]|<\/?(system|assistant|instructions?)>/i,
  /<\s*(script|iframe|object|embed|form|meta|link|style)\b|javascript:|data:text\/html|\bon[a-z]+\s*=\s*["']/i,
];

// Gibt den ersten Treffer zurück (für Meldungen) oder null.
export function suspicious(...texts) {
  const t = texts.filter(Boolean).join('\n');
  if (hasHidden(t)) return 'unsichtbare Steuerzeichen';
  for (const re of MARKERS) {
    const m = t.match(re);
    if (m) return `„${m[0].slice(0, 60)}“`;
  }
  return null;
}

// Prüft, ob eine URL eine harmlose öffentliche https-Adresse ist.
// Gibt einen Fehlertext zurück oder null.
export function badUrl(u, { max = 500 } = {}) {
  if (typeof u !== 'string' || !u) return 'fehlt';
  if (u.length > max) return `länger als ${max} Zeichen`;
  if (/\s/.test(u) || hasHidden(u)) return 'enthält Leer- oder Steuerzeichen';
  let x;
  try {
    x = new URL(u);
  } catch {
    return 'keine gültige URL';
  }
  if (x.protocol !== 'https:') return 'muss mit https:// beginnen';
  if (x.username || x.password) return 'darf keine Zugangsdaten enthalten';
  if (x.port && x.port !== '443') return 'darf keinen eigenen Port haben';
  const h = x.hostname.toLowerCase();
  if (!h.includes('.') || h.endsWith('.local') || h.endsWith('.internal') || h === 'localhost') return 'kein öffentlicher Host';
  if (/^\d+(\.\d+){3}$/.test(h) || h.startsWith('[')) return 'IP-Adresse statt Domain';
  if (h.startsWith('xn--') || h.includes('.xn--')) return 'Punycode-Domain (Verwechslungsgefahr)';
  return null;
}
