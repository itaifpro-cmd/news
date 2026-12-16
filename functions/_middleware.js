// Passwortschutz für Cloudflare Pages.
// Jede Anfrage (Seite, Daten, Bilder der Seite) braucht das Passwort aus der
// Umgebungsvariable SITE_PASSWORD. Ist keine gesetzt, bleibt die Seite zu.
// Benutzername ist egal, der Browser merkt sich die Anmeldung.

const enc = new TextEncoder();

async function sameSecret(a, b) {
  const [x, y] = await Promise.all([crypto.subtle.digest('SHA-256', enc.encode(a)), crypto.subtle.digest('SHA-256', enc.encode(b))]);
  if (crypto.subtle.timingSafeEqual) return crypto.subtle.timingSafeEqual(x, y);
  const u = new Uint8Array(x), v = new Uint8Array(y);
  let diff = 0;
  for (let i = 0; i < u.length; i++) diff |= u[i] ^ v[i];
  return diff === 0;
}

function decodeBasic(header) {
  const m = /^Basic\s+([A-Za-z0-9+/=]+)$/i.exec(header || '');
  if (!m) return null;
  try {
    const bin = atob(m[1]);
    const text = new TextDecoder().decode(Uint8Array.from(bin, (c) => c.charCodeAt(0)));
    const i = text.indexOf(':');
    return i < 0 ? null : text.slice(i + 1);
  } catch {
    return null;
  }
}

const deny = (msg, status = 401) =>
  new Response(msg, {
    status,
    headers: {
      'WWW-Authenticate': 'Basic realm="Mein Briefing", charset="UTF-8"',
      'Cache-Control': 'no-store',
      'Content-Type': 'text/plain; charset=utf-8',
    },
  });

export async function onRequest({ request, env, next }) {
  const secret = env.SITE_PASSWORD;
  if (!secret || secret.length < 8) return deny('Die Seite ist gesperrt: In Cloudflare ist kein SITE_PASSWORD (mindestens 8 Zeichen) hinterlegt.', 503);
  const given = decodeBasic(request.headers.get('Authorization'));
  if (given != null && (await sameSecret(given, secret))) {
    const res = await next();
    const out = new Response(res.body, res);
    out.headers.set('Cache-Control', 'private, no-cache');
    return out;
  }
  return deny('Anmeldung nötig.');
}
