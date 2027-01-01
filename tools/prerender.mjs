// Writes the finished HTML of every page and language, so that search engines and AI assistants
// that do not run JavaScript can read the site. Run it after any change to src/ and commit the result:
//   node tools/prerender.mjs
// It opens the real site in headless Chrome and saves what app.js renders. CHROME sets another path.
import { createServer } from 'node:http';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import { translations, LANGS } from '../src/i18n/index.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const SITE = 'https://ariseapplication.vercel.app';
const PLAY = 'https://play.google.com/store/apps/details?id=com.arise.alarm';
const CHROME = process.env.CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const FLAG = '<script>window.ARISE_PRERENDER = true;</script>';
const TYPES = { '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.jpg': 'image/jpeg' };

const esc = (s) => s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
const path = (lang, page) => ((lang === 'en' ? '' : `/${lang}`) + (page === 'privacy' ? '/privacy' : '')) || '/';

function jsonLd(t, lang) {
  const shot = (n) => `${SITE}/assets/screenshots/${n}.jpg`;
  return {
    '@context': 'https://schema.org',
    '@graph': [
      {
        '@type': 'MobileApplication',
        '@id': `${SITE}/#app`,
        name: 'Arise – Alarm Clock & Timer',
        alternateName: ['Arise', 'Arise Alarm Clock'],
        description: t.meta_desc,
        url: SITE + path(lang, 'home'),
        sameAs: PLAY,
        installUrl: PLAY,
        downloadUrl: PLAY,
        operatingSystem: 'Android 8.0 or newer',
        applicationCategory: 'UtilitiesApplication',
        isAccessibleForFree: true,
        author: { '@type': 'Person', name: 'Atila Boythe Aszalos' },
        offers: { '@type': 'Offer', price: '0', priceCurrency: 'EUR' },
        image: `${SITE}/assets/brand/icon_512.png`,
        screenshot: ['HomeFirstLight', 'WakeTask', 'RingJellyfish', 'HomeEmber'].map(shot),
        featureList: t.groups.flatMap(([, items]) => items.map(([, title, text]) => `${title}: ${text}`)),
      },
      {
        '@type': 'FAQPage',
        inLanguage: lang,
        mainEntity: t.faqs.map(([q, a]) => ({
          '@type': 'Question', name: q, acceptedAnswer: { '@type': 'Answer', text: a },
        })),
      },
    ],
  };
}

function head(lang, page) {
  const t = translations[lang];
  const privacy = page === 'privacy';
  const title = privacy ? `${t.pp_title} — Arise` : t.meta_title;
  const desc = privacy ? t.pp_summary1 : t.meta_desc;
  const url = SITE + path(lang, page);
  return [
    `<title>${esc(title)}</title>`,
    `<meta name="description" content="${esc(desc)}" />`,
    '<meta name="robots" content="index, follow" />',
    // Proof of ownership for Google Search Console. Keep it: without it Google drops the site.
    '<meta name="google-site-verification" content="MuZbqEcq6aQMh_IjaP52_8JoXDxrmGqPT8HX3RnGdC0" />',
    `<link rel="canonical" href="${url}" />`,
    ...LANGS.map((l) => `<link rel="alternate" hreflang="${l.code}" href="${SITE}${path(l.code, page)}" />`),
    `<link rel="alternate" hreflang="x-default" href="${SITE}${path('en', page)}" />`,
    `<meta property="og:title" content="${esc(title)}" />`,
    `<meta property="og:description" content="${esc(desc)}" />`,
    '<meta property="og:type" content="website" />',
    '<meta property="og:site_name" content="Arise" />',
    `<meta property="og:image" content="${SITE}/assets/brand/share.jpg" />`,
    `<meta property="og:url" content="${url}" />`,
    '<meta name="twitter:card" content="summary_large_image" />',
    ...(privacy ? [] : [`<script type="application/ld+json">${JSON.stringify(jsonLd(t, lang)).replace(/</g, '\\u003c')}</script>`]),
  ].join('\n');
}

const pages = LANGS.flatMap((l) => ['home', 'privacy'].map((page) => ({ lang: l.code, page, path: path(l.code, page) })));
const template = await readFile(join(ROOT, 'src/page.html'), 'utf8');

const server = createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x').pathname;
  const page = pages.find((p) => p.path === url);
  try {
    if (page) {
      res.setHeader('content-type', 'text/html; charset=utf-8');
      const other = page.page === 'home' ? 'privacy' : 'home';
      res.end(template
        .replace(new RegExp(`<main id="page-${other}">[\\s\\S]*?</main>\\n`), '')
        .replace('<!--HEAD-->', () => FLAG + head(page.lang, page.page)));
    } else {
      const body = await readFile(join(ROOT, normalize(url)));
      res.setHeader('content-type', TYPES[extname(url)] || 'application/octet-stream');
      res.end(body);
    }
  } catch { res.statusCode = 404; res.end(); }
});
await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
const origin = `http://127.0.0.1:${server.address().port}`;
const profile = await mkdtemp(join(tmpdir(), 'arise-prerender-'));

try {
  for (const p of pages) {
    const { stdout } = await promisify(execFile)(CHROME, [
      '--headless=new', '--disable-gpu', '--no-first-run', `--user-data-dir=${profile}`, '--window-size=1280,900',
      '--host-resolver-rules=MAP * ~NOTFOUND , EXCLUDE 127.0.0.1', '--virtual-time-budget=3000', '--dump-dom', origin + p.path,
    ], { maxBuffer: 1 << 26, timeout: 60000 });
    const html = stdout.replace(FLAG, '').replaceAll(origin, '').replace(/ style="transform: ?scaleX\([^)]*\);?"/, '').trim() + '\n';
    if (!html.includes(p.page === 'home' ? 'class="faq-answer"' : 'class="perm-row"') || html.split('<main').length !== 2 || html.includes('ARISE_PRERENDER')) throw new Error(`${p.path}: not rendered`);
    const file = join(ROOT, p.path, 'index.html');
    await mkdir(dirname(file), { recursive: true });
    await writeFile(file, html);
    console.log(p.path, html.length);
  }
  const urls = pages.map((p) => `  <url><loc>${SITE}${p.path}</loc></url>`).join('\n');
  await writeFile(join(ROOT, 'sitemap.xml'), `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls}\n</urlset>\n`);
} finally {
  server.close();
  await rm(profile, { recursive: true, force: true });
}
