#!/usr/bin/env bash
# Stellt die auszuliefernde Seite in _site/ zusammen (nur was der Browser braucht).
# Genutzt von Cloudflare Pages (Build-Befehl) und vom GitHub-Pages-Workflow.
set -euo pipefail
cd "$(dirname "$0")/.."
rm -rf _site
mkdir -p _site/data _site/config
cp -r index.html manifest.webmanifest assets _site/
cp -r data/edition.json data/archive _site/data/
cp config/profile.json config/site.json _site/config/
[ -f config/feedback.json ] && cp config/feedback.json _site/config/ || true
cat > _site/robots.txt <<'TXT'
User-agent: *
Disallow: /
TXT
cat > _site/_headers <<'TXT'
/*
  X-Robots-Tag: noindex, nofollow
  X-Frame-Options: DENY
  X-Content-Type-Options: nosniff
  Referrer-Policy: no-referrer
/data/*
  Cache-Control: no-cache
/config/*
  Cache-Control: no-cache
TXT
touch _site/.nojekyll
echo "Seite in _site/ zusammengestellt."
