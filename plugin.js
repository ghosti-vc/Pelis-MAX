// PelisMAX - películas, series y anime en español (PelisGO, Reypelis, Pelis182 y OnlyPelis) en un solo plugin.
// Une el mismo título de varias fuentes, ordena los servidores con el Latino primero y saca el video de VOE,
// Fastream, StreamWish, Ok.ru y otros directamente (sin navegador) cuando se puede. No salta captchas.

const REF = "https://reypelis.net/";
const HOME_ROW = 20;
const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36";

// Cabeceras con las que el reproductor pide el video: muchos servidores responden 403 si falta el origen o el navegador.
function playHeaders(pageUrl) {
  const m = /^(https?:\/\/[^\/?#]+)/i.exec(String(pageUrl || ""));
  const h = { Referer: pageUrl, "User-Agent": UA };
  if (m) h.Origin = m[1];
  return h;
}
const PAGE_VIEW = 40;
const MAX_RESULTS = 100;


function log(...args) {
  try { kino.log(...args); } catch { /* el registro no debe romper nada */ }
}

// Textos que lee la persona: español por defecto, inglés si kino.lang es "en-US".
function tr(es, en) {
  return (typeof kino !== "undefined" && kino.lang === "en-US") ? en : es;
}

function decodeEntities(s) {
  return String(s || "")
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCharCode(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => String.fromCharCode(Number(d)))
    .replace(/&quot;/g, '"')
    .replace(/&#039;|&apos;/g, "'")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .trim();
}

function stripTags(s) {
  return decodeEntities(String(s || "").replace(/<[^>]*>/g, " ").replace(/\s+/g, " "));
}


function attr(tag, name) {
  const a = new RegExp(name + "=([\"'])([^\"']*)\\1", "i").exec(tag);
  return a ? a[2] : "";
}


function hostOf(u) {
  const m = /^https?:\/\/([^\/?#]+)/i.exec(String(u || ""));
  return m ? m[1] : "";
}

// Forma de la ruta sin el código: /e/xxxx -> "/e/". Sirve para el registro sin filtrar enlaces.
function pathShape(u) {
  const m = /^https?:\/\/[^\/?#]+(\/[^?#]*)?/i.exec(String(u || ""));
  const p = m && m[1] ? m[1] : "";
  return p.replace(/[A-Za-z0-9_-]{8,}/g, "~").slice(0, 40);
}

function absUrl(u) {
  let x = String(u || "").trim();
  if (x.startsWith("//")) x = "https:" + x;
  return /^https:\/\//i.test(x) ? x : "";
}

const jsonStr = (s) => { try { return JSON.parse('"' + s + '"'); } catch (e) { return String(s || ""); } };
const posterUrl = (p) => { p = String(p || ""); return p.startsWith("//") ? "https:" + p : /^https?:\/\//i.test(p) ? p : undefined; };

function normText(s) {
  return String(s || "").replace(/\\\//g, "/").replace(/\\u0026/gi, "&").replace(/&amp;/g, "&");
}

const LANG_NAME = ["Latino", "Castellano", "Subtitulado"];
function langRank(s) {
  s = String(s || "").toLowerCase();
  if (/latino|lat\b/.test(s)) return 0;
  if (/castellano|espa[nñ]ol|cast\b|espa/.test(s)) return 1;
  return 2;
}

function mkItem(src, kind, key, title, poster, year) {
  const t = stripTags(title);
  if (!t) return null;
  return {
    id: src + "-" + String(key).replace(/[^A-Za-z0-9_-]+/g, "-").slice(0, 80),
    ref: src + "|" + (kind === "movie" ? "m" : kind === "anime" ? "a" : "s") + "|" + key,
    title: t.slice(0, 200),
    kind: kind === "movie" ? "movie" : "series",
    genres: [kind === "movie" ? "peliculas" : "series"],
    poster: poster || undefined,
    year: /^\d{4}$/.test(String(year || "")) ? Number(year) : undefined,
  };
}

// ====================================================================================================
//  FUENTES: PelisGO (pg), Reypelis (ry), Pelis182 (pe), OnlyPelis (op), AllCalidad (ac)
// ====================================================================================================
const PG = "https://pelisgo.online";
const RY = "https://reypelis.net";
const PE = "https://pelis182.net";
const OP = "https://onlypelis.com";
const AC = "https://www.allcalidad.re";

const A = (base, u) => { u = decodeEntities(u); return u.startsWith("//") ? "https:" + u : u.charAt(0) === "/" ? base + u : u; };

const pgPath = (p, n) => PG + p + (n > 1 ? (p.indexOf("?") >= 0 ? "&" : "?") + "page=" + n : "");
const ryPath = (p, n) => RY + p + (n > 1 ? "page/" + n + "/" : "");
const pePath = (p, n) => PE + p + (n > 1 ? "page/" + n + "/" : "");
const opPath = (p, n) => OP + p + (n > 1 ? "page/" + n + "/" : "");
const acPath = (p, n) => AC + p + (n > 1 ? "page/" + n + "/" : "");

// Prueba varias direcciones y devuelve la primera lista con resultados.
async function firstCards(urls, parse, referer) {
  let lastErr = null;
  for (const u of urls) {
    try {
      const cards = parse(await getText(u, { Referer: referer || u }));
      if (cards.length) return cards;
    } catch (e) { lastErr = e; }
  }
  if (lastErr) throw lastErr;
  return [];
}

// Lector genérico de tarjetas: busca enlaces con imagen o título dentro de la página.
function scanCards(html, base, kind, accept, baseUrl) {
  const out = [];
  const seen = new Set();
  const re = /<a[^>]+href=["']([^"']+)["'][^>]*>([\s\S]{0,600}?)<\/a>/gi;
  let m;
  while ((m = re.exec(html)) && out.length < MAX_RESULTS) {
    const href = A(base, m[1]);
    if (seen.has(href) || !accept(href)) continue;
    const inner = m[2];
    const img = /<img[^>]*>/i.exec(inner);
    const h = /<h[1-4][^>]*>([\s\S]*?)<\/h[1-4]>/i.exec(inner);
    const title = stripTags(h ? h[1] : (img ? attr(img[0], "alt") : "") || attr(m[0], "title"));
    if (!title || title.length < 2) continue;
    const poster = img ? posterUrl(attr(img[0], "data-src") || attr(img[0], "src")) : undefined;
    const year = /(19|20)\d{2}/.exec(title);
    const key = href.replace(baseUrl, "").replace(/^\/+/, "").replace(/\/$/, "");
    if (!key) continue;
    seen.add(href);
    const it = mkItem(kind, kind, key, title.replace(/\((19|20)\d{2}\)/, ""), poster, year ? year[0] : "");
    if (it) out.push(it);
  }
  return out;
}

const isMoviePath = (h) => /\/pelicula(s)?\//i.test(h) || /\/ver\//i.test(h) || /\/movie\//i.test(h);
const isSeriePath = (h) => /\/serie(s)?\//i.test(h) || /\/anime\//i.test(h) || /\/tv\//i.test(h);

function pgCards(html) {
  const out = [];
  const re = /"slug":"([^"]+)"[^}]*?"title":"([^"]*)"[^}]*?(?:"poster":"([^"]*)")?/g;
  let m;
  while ((m = re.exec(html)) && out.length < MAX_RESULTS) {
    const it = mkItem("pg", "movie", m[1], jsonStr(m[2]), posterUrl(jsonStr(m[3] || "")), "");
    if (it) out.push(it);
  }
  if (out.length) return out;
  return scanCards(html, PG + "/", "movie", isMoviePath, PG);
}
const ryCards = (html) => scanCards(html, RY + "/", "movie", (h) => isMoviePath(h) || isSeriePath(h), RY);
const peCards = (html) => scanCards(html, PE + "/", "movie", (h) => isMoviePath(h) || isSeriePath(h), PE);
const opCards = (html) => scanCards(html, OP + "/", "movie", (h) => isMoviePath(h) || isSeriePath(h), OP);
const acCards = (html) => scanCards(html, AC + "/", "movie", (h) => isMoviePath(h) || isSeriePath(h), AC);

// ====================================================================================================
//  LECTURA DE REPRODUCTORES
// ====================================================================================================
// Muchos reproductores esconden el video: dentro de un script "empaquetado" (eval(function(p,a,c,k,e,d)...)
// o en un texto en base64 (atob). Aquí se desarman, sin ejecutar nada, para buscar el .m3u8 / .mp4.

const MEDIA_RE = /["'`]((?:https?:)?\/\/[^"'`\s<>\\]+?\.(?:m3u8|mp4)(?:\?[^"'`\s<>\\]*)?)["'`]/i;

// Videos de prueba que traen los reproductores y sus librerías (Big Buck Bunny y compañía).
// Nunca son el capítulo: se descartan para no mostrarlos por error.
const DEMO_MEDIA = /pinup_preroll|[_\-\/]preroll[_\.\/-]|agl00\d\.com|big[_-]?buck[_-]?bunny|\bbbb[_-]|sintel|elephants?[_-]?dream|tears[_-]?of[_-]?steel|gtv-videos-bucket|commondatastorage|test-?streams|bitdash|bitmovin|mux\.dev|zencdn|oceans\.mp4|flowplayer\.com|jwplatform|\/samples?\/|(?:googleapis|gstatic|jsdelivr|cdnjs|unpkg)\./i;
// Los enlaces de streamtape.com/e/... son la página del reproductor (no el video) y el sitio responde 403: se descartan.
const isDemo = (u) => DEMO_MEDIA.test(String(u || "")) || /streamtape\.[a-z]+\/e\//i.test(String(u || ""));

// Desarma un script empaquetado con el método clásico "p,a,c,k,e,d".
function unpackPacked(src) {
  const re = /\}\s*\(\s*(['"])((?:\\[\s\S]|(?!\1)[^\\])*)\1\s*,\s*(\d+)\s*,\s*(\d+)\s*,\s*(['"])((?:\\[\s\S]|(?!\5)[^\\])*)\5\s*\.split\(\s*['"]\|['"]\s*\)/;
  const m = re.exec(src);
  if (!m) return null;
  const payload = m[2];
  const c = Number(m[3]);
  const k = m[6].split("|");
  let out = payload;
  for (let i = c - 1; i >= 0; i--) {
    if (k[i]) out = out.replace(new RegExp("\\b" + i.toString(36) + "\\b", "g"), k[i]);
  }
  return out;
}

function unpackAll(html) {
  const out = [];
  let i = 0;
  while (out.length < 6) {
    const k = html.indexOf("eval(function(p,a,c,k,e", i);
    if (k < 0) break;
    const u = unpackPacked(html.slice(k, k + 120000));
    if (u) out.push(u);
    i = k + 20;
  }
  return out;
}

// Textos en base64 largos, que suelen envolver el enlace del video.
function base64Texts(html) {
  const out = [];
  const re = /(?:atob\s*\(\s*|base64,)(['"]?)([A-Za-z0-9+\/=_-]{40,})\1/g;
  let m;
  while ((m = re.exec(html)) && out.length < 6) {
    try { out.push(atob(m[2].replace(/-/g, "+").replace(/_/g, "/"))); } catch (e) { /* no era base64 */ }
  }
  return out;
}

function findMedia(text) {
  const re = new RegExp(MEDIA_RE.source, "gi");
  const t = normText(text);
  let m;
  while ((m = re.exec(t))) {
    const u = absUrl(m[1]);
    if (u && !isDemo(u)) return u;
    if (u) log("video de muestra descartado: " + hostOf(u) + pathShape(u));
  }
  return "";
}

// Igual, pero sin exigir comillas: el texto que sale de un base64 suele ser el enlace "pelado".
function findMediaLoose(text) {
  const re = /((?:https?:)?\/\/[^\s"'`<>\\]+?\.(?:m3u8|mp4)(?:\?[^\s"'`<>\\]*)?)/gi;
  const t = normText(text);
  let m;
  while ((m = re.exec(t))) {
    const u = absUrl(m[1]);
    if (u && !isDemo(u)) return u;
    if (u) log("video de muestra descartado: " + hostOf(u) + pathShape(u));
  }
  return "";
}

// Busca el video escrito en la página, en sus scripts empaquetados o en sus textos base64.
function deepMedia(html) {
  let u = findMedia(html);
  if (u) return u;
  for (const t of unpackAll(html)) { u = findMedia(t); if (u) return u; }
  for (const t of base64Texts(html)) { u = findMediaLoose(t); if (u) return u; }
  return "";
}

const SKIP_HOST = /(google|gstatic|facebook|doubleclick|googletagmanager|cloudflare|jsdelivr|cdnjs|jquery|bootstrap|fontawesome|histats|yandex)/i;

// Enlaces a otras páginas de reproductor que esta página abre o inserta (iframes y textos de script).
function embedLinks(html, base) {
  const texts = [html].concat(unpackAll(html), base64Texts(html));
  const out = [];
  const add = (u) => {
    const a = absUrl(u);
    if (!a || a === base || out.indexOf(a) >= 0) return;
    if (SKIP_HOST.test(hostOf(a))) return;
    if (/\.(?:js|css|png|jpe?g|gif|svg|webp|ico|woff2?|ttf)(\?|$)/i.test(a)) return;
    out.push(a);
  };
  const decoded = base64Texts(html);
  for (const raw of texts) {
    const t = normText(raw);
    const fr = /<iframe[^>]*src=["']([^"']+)["']/gi;
    let f;
    while ((f = fr.exec(t))) add(f[1]);
    const ur = /["'`]((?:https?:)?\/\/[^"'`\s<>\\]+)["'`]/g;
    let u;
    while ((u = ur.exec(t))) {
      if (/\/(?:e|embed|v|f|play|player|stream|d)\/[A-Za-z0-9_-]{6,}/i.test(u[1])) add(u[1]);
    }
  }
  // Lo que sale de un base64 suele ser el enlace "pelado", sin comillas.
  for (const raw of decoded) {
    const bare = /(?:https?:)?\/\/[^\s"'`<>\\]+/g;
    let b;
    while ((b = bare.exec(normText(raw)))) add(b[0]);
  }
  return out.slice(0, 4);
}

function redact(s) {
  return String(s || "")
    .replace(/https?:\/\/[^\s"'<>]+/g, (u) => hostOf(u) + pathShape(u))
    .replace(/[A-Za-z0-9+\/=_-]{16,}/g, "~")
    .replace(/\s+/g, " ")
    .slice(0, 240);
}

// Radiografía de una página de reproductor para el registro (sin códigos ni enlaces completos).
function diag(html, depth, found) {
  const title = /<title[^>]*>([^<]*)/i.exec(html);
  const scripts = [];
  const sre = /<script([^>]*)>([\s\S]*?)<\/script>/gi;
  let s;
  while ((s = sre.exec(html))) scripts.push({ attrs: s[1], body: s[2] });
  const ext = scripts.map((x) => attr("<s " + x.attrs + ">", "src")).filter(Boolean).map((x) => hostOf(absUrl(x))).filter(Boolean);
  const inline = scripts.filter((x) => x.body.trim()).sort((a, b) => b.body.length - a.body.length);
  const links = embedLinks(html, "").map((u) => hostOf(u) + pathShape(u));
  log("embed[" + depth + "] bytes=" + html.length + " titulo=" + (title ? title[1].trim().slice(0, 40) : "-") +
    " video=" + (found ? "si" : "no") + " packed=" + unpackAll(html).length + " atob=" + base64Texts(html).length +
    " tagVideo=" + /<video[\s>]/i.test(html) + " iframes=" + (html.split("<iframe").length - 1) +
    " scriptsExt=" + ext.slice(0, 4).join(",") + " scriptsInline=" + inline.length + " enlaces=" + links.join(","));
  if (!found && inline.length) log("embed[" + depth + "] script mayor: " + redact(inline[0].body));
}

const innerHosts = new Map(); // envoltura -> a qué reproductores apunta

// ok.ru guarda el video en un bloque de datos de su página ("hlsManifestUrl" o la lista de calidades).
function okruMedia(html) {
  const t = String(html || "").replace(/&quot;/g, '"').replace(/&amp;/g, "&");
  const clean = (u) => String(u).replace(/\\+u0026/gi, "&").replace(/\\+\//g, "/");
  for (const key of ["hlsManifestUrl", "ondemandHls", "hlsMasterPlaylistUrl"]) {
    const m = new RegExp('\\\\*"' + key + '\\\\*"\\s*:\\s*\\\\*"(https?:[^"]*?)\\\\*"').exec(t);
    if (m) return clean(m[1]);
  }
  const order = ["ultra", "quad", "full", "hd", "sd", "low", "lowest", "mobile"];
  let best = "", bestRank = 99;
  const re = /\\*"name\\*"\s*:\s*\\*"([a-z]+)\\*"\s*,\s*\\*"url\\*"\s*:\s*\\*"(https?:[^"]*?)\\*"/g;
  let m;
  while ((m = re.exec(t))) { const i = order.indexOf(m[1]); const rk = i < 0 ? 50 : i; if (rk < bestRank) { bestRank = rk; best = clean(m[2]); } }
  return best;
}

async function embedFromHtml(embedUrl, depth, referer) {
  const d = depth || 0;
  if (isHoster(embedUrl)) {
    try {
      const hm = await hosterMedia(embedUrl, referer);
      if (hm) { log("hoster directo: " + hostOf(embedUrl) + " -> " + hostOf(hm.url)); return hm; }
      log("hoster " + hostOf(embedUrl) + ": sin video directo, sigo con el método normal");
    } catch (e) { log("hoster " + hostOf(embedUrl) + " falló: " + String((e && e.message) || e).slice(0, 60)); }
  }
  const r = await kino.fetch(embedUrl, { headers: { Referer: referer || REF } });
  log("embed[" + d + "] " + hostOf(embedUrl) + pathShape(embedUrl) + " status=" + r.status);
  if (!r.ok) return null;
  let html = await r.text();
  let u = deepMedia(html);
  if (!u && /(^|\.)ok\.ru$/i.test(hostOf(embedUrl))) { u = okruMedia(html); if (u) log("ok.ru: video encontrado"); }
  if (d === 0) innerHosts.set(embedUrl, embedLinks(html, embedUrl).map(hostOf));
  // Una página diminuta, sin video ni enlaces, suele ser una pantalla de comprobación del servidor:
  // con la cookie que acaba de dejar, el segundo intento trae la página real. Un solo reintento.
  if (!u && d >= 1 && html.length < 3000 && !/byse/i.test(hostOf(embedUrl)) && !embedLinks(html, embedUrl).length) {
    log("embed[" + d + "] página diminuta (" + html.length + " bytes): reintento");
    if (typeof kino.sleep === "function") await kino.sleep(900);
    const r2 = await kino.fetch(embedUrl, { headers: { Referer: referer || REF } });
    if (r2.ok) {
      const h2 = await r2.text();
      if (h2.length > html.length) { html = h2; u = deepMedia(html); }
    }
  }
  diag(html, d, !!u);
  if (u) {
    log("embed[" + d + "] video elegido: " + hostOf(u) + pathShape(u));
    return { url: u, mime: /\.m3u8/i.test(u) ? "application/x-mpegurl" : "video/mp4", headers: playHeaders(embedUrl) };
  }
  if (d >= 2) return null;
  const links = embedLinks(html, embedUrl).filter((l) => !/byse/i.test(hostOf(l))).slice(0, d === 0 ? 3 : 2);
  for (const l of links) {
    try {
      const got = await embedFromHtml(l, d + 1, embedUrl);
      if (got) return got;
    } catch (e) {
      log("embed[" + (d + 1) + "] falló: " + String((e && e.message) || e).slice(0, 60));
    }
  }
  return null;
}

async function captureEmbed(embedUrl, ms, referer) {
  if (typeof kino === "undefined" || !kino.browser || typeof kino.browser.capture !== "function") return null;
  const page = await kino.browser.capture(embedUrl, { timeoutMs: ms, headers: { Referer: referer || REF } });
  const media = page && Array.isArray(page.media) ? page.media : [];
  const first = media.find((x) => x && typeof x.url === "string" && /^https?:\/\//.test(x.url) && !isDemo(x.url));
  if (!first) return null;
  const out = { url: first.url, mime: first.mime || first.mimeType || (/\.m3u8(\?|$)/i.test(first.url) ? "application/x-mpegurl" : "video/mp4") };
  if (first.headers && typeof first.headers === "object") out.headers = first.headers;
  return out;
}


// ---- Extractores directos por servidor (tomados de Kino Resolver) --------------------------------
// Para los servidores más comunes se saca el video leyendo la página (o la API del servidor), sin
// abrir el navegador. Si no logran nada, se sigue con el método de siempre.

const H_VOE = /voe\.sx|voe-unblock|voeunbl|voeun|edwardarriveoften|yodelswartlike|nathanfromsubject|reputationsheriff|fittingcentermondaysunday|tinycat-voe-fashion|scatch176duplicities|arianathankspecial|cloudwindow-route/i;
const H_WISH = /stream.?wish|strwish|embedwish|wishembed|awish|dwish|mwish|wishfast|sfastwish|flaswish|obeywish|cdnwish|asnwish|flastwish|jodwish|swhoi|swdyu|wishonly|playerwish|hlswish|iplayerhls|hlsflast|ghbrisk|cybervynx|streamhg|hlsflex|hglink|hgplaycdn|vibuxer|yuguaab/i;
const H_TAPE = /streamtape|strtape|strcloud|stape|tapewithadblock|streamadblock|watchadsontape|shavetape|strtpe/i;
const H_HIDE = /streamhide|playhide|guccihide|moviesm4u|louishide|ahvsh|movhide/i;
const H_LARE = /streamlare|slmaxed|slwatch|sltube|streamlure/i;
const H_VIMEOS = /\bvimeos\.(net|zip|to|sx|cc|xyz|lol|art|fun)\b/i;

const hx = (re, s, i) => { const m = re.exec(String(s || "")); return m ? m[i === undefined ? 1 : i] : ""; };
const rot13 = (s) => s.replace(/[a-zA-Z]/g, (c) => { const b = c <= "Z" ? 65 : 97; return String.fromCharCode(b + ((c.charCodeAt(0) - b + 13) % 26)); });
const b64 = (s) => { try { return atob(String(s).replace(/[^A-Za-z0-9+\/=_-]/g, "").replace(/-/g, "+").replace(/_/g, "/")); } catch (e) { return ""; } };

function voeDecode(html) {
  try {
    const raw = hx(/<script type="application\/json">(\[".*?"\])<\/script>/s, html);
    if (!raw) return null;
    let s = rot13(JSON.parse(raw)[0]);
    for (const j of ["@$", "^^", "~@", "%?", "*~", "!!", "#&"]) s = s.split(j).join("");
    const d1 = b64(s);
    let sh = "";
    for (let i = 0; i < d1.length; i++) sh += String.fromCharCode((d1.charCodeAt(i) - 3 + 256) % 256);
    return JSON.parse(b64(sh.split("").reverse().join("")));
  } catch (e) { return null; }
}

function packedOf(html) {
  const outs = [];
  let i = 0;
  while (outs.length < 4) {
    const k = html.indexOf("eval(function(p,a,c,k,e", i);
    if (k < 0) break;
    const u = unpackPacked(html.slice(k, k + 80000));
    if (u) outs.push(u);
    i = k + 20;
  }
  return outs;
}
const fileOfPacked = (html) => {
  for (const t of packedOf(html)) {
    const f = hx(/(?:file|"hls\d?")\s*:\s*"([^"]+\.(?:m3u8|mp4)[^"]*)"/i, t) || hx(/(?:file|"hls\d?")\s*:\s*"(https?:[^"]+)"/i, t) || hx(/sources\s*:\s*\[\s*\{\s*file\s*:\s*"([^"]+)"/i, t) || hx(/src\s*:\s*"(https?:[^"]+)"/i, t);
    if (f) return f;
  }
  return "";
};
const fixU = (u) => String(u || "").replace(/\\\//g, "/").replace(/&amp;/g, "&");
const okU = (u) => /^https?:\/\//i.test(u || "") && !isDemo(u);

// Devuelve { url, mime, headers } o null.
async function hosterMedia(url, refer) {
  const h = hostOf(url);
  const RF = refer || REF;
  const page = async (u, hdr) => {
    const r = await kino.fetch(u, { headers: hdr || { Referer: RF } });
    if (!r.ok) { log("hoster " + hostOf(u) + " status=" + r.status); return ""; }
    return await r.text();
  };
  const out = (u, referer, extra) => {
    u = fixU(u);
    if (!okU(u)) return null;
    const hd = referer ? playHeaders(referer) : undefined;
    const o = { url: u, mime: /\.m3u8/i.test(u) ? "application/x-mpegurl" : "video/mp4", headers: hd };
    if (extra && extra.headers) o.headers = Object.assign({}, hd || {}, extra.headers);
    return o;
  };

  // VOE: la página trae un JSON ofuscado con el m3u8.
  if (H_VOE.test(h)) {
    const html = await page(url);
    if (!html) return null;
    const j = voeDecode(html);
    const u = j && (j.source || j.file || j.direct_access_url || j.hls);
    return u ? out(u, url) : null;
  }

  // StreamWish y familia: el video va en un script empaquetado.
  if (H_WISH.test(h)) {
    const html = await page(url);
    if (!html) return null;
    const u = deepMedia(html) || fileOfPacked(html);
    return u ? out(u, url) : null;
  }

  // StreamHide y familia: un texto base64 con el m3u8.
  if (H_HIDE.test(h)) {
    const html = await page(url);
    if (!html) return null;
    const u = deepMedia(html);
    return u ? out(u, url) : null;
  }

  // StreamLare: API propia.
  if (H_LARE.test(h)) {
    const id = hx(/\/(?:e|v)\/([A-Za-z0-9_-]+)/i, url);
    if (!id) return null;
    const r = await kino.fetch("https://streamlare.com/api/video/" + id, { method: "POST", headers: Object.assign({ Referer: url, "X-Requested-With": "XMLHttpRequest" }, {}) });
    if (!r.ok) return null;
    const j = await r.json().catch(() => null);
    const u = j && j.result && (j.result.Playlist || j.result.mp4);
    return u ? out(u, url) : null;
  }

  // Vimeos: el m3u8 viene en el JSON del reproductor.
  if (H_VIMEOS.test(h)) {
    const html = await page(url);
    if (!html) return null;
    const u = deepMedia(html);
    return u ? out(u, url) : null;
  }

  // ok.ru
  if (/(^|\.)ok\.ru$/i.test(h) || /okru\.link/i.test(h)) {
    const html = await page(url);
    if (!html) return null;
    const u = okruMedia(html);
    return u ? out(u, url) : null;
  }

  // El resto: se intenta la página y, si hay un m3u8 directo, se usa.
  const html = await page(url);
  if (!html) return null;
  const u = deepMedia(html);
  return u ? out(u, url, /mp4upload/i.test(h) ? undefined : undefined) : null;
}

const HOSTER_RE = new RegExp([H_VOE, H_WISH, H_TAPE, H_HIDE, H_LARE, H_VIMEOS].map((r) => r.source).join("|") + "|(?:^|\\.)ok\\.ru$|okru\\.link|streamvid|vidstreamz|fastream|supervideo|vidmoly|mp4upload|uqload|vidoza|videzz|lulu(?:stream|vdo)", "i");
const isHoster = (u) => HOSTER_RE.test(hostOf(u));

// Devuelve el primer resultado que llegue (no el último): { v, i } o null si ninguno entrega nada.
function firstSuccess(tasks) {
  return new Promise((resolveAll) => {
    let pending = tasks.length;
    if (!pending) { resolveAll(null); return; }
    tasks.forEach((t, i) => {
      Promise.resolve(t).then((v) => { if (v) resolveAll({ v, i }); }, () => {}).then(() => {
        pending--;
        if (pending === 0) resolveAll(null);
      });
    });
  });
}

// ---- Lectura de los sitios ----------------------------------------------------------------------

async function getText(url, headers) {
  let r;
  try {
    r = await kino.fetch(url, headers ? { headers } : undefined);
  } catch (e) {
    log("fetch falló " + hostOf(url) + ": " + String((e && e.message) || e).slice(0, 80));
    throw kino.error("unavailable", "fetch falló", {
      userMessage: tr("No se pudo abrir el sitio. Prueba de nuevo en un momento.", "Could not open the site. Try again in a moment."),
    });
  }
  if (!r.ok) {
    log("fetch " + hostOf(url) + pathShape(url) + " status=" + r.status);
    const um = { userMessage: tr("El sitio respondió con el error " + r.status + ".", "The site answered with error " + r.status + ".") };
    if (r.status === 404) throw kino.error("not_found", "el sitio respondió 404", um);
    if (r.status === 429) throw kino.error("rate_limited", "el sitio respondió 429", um);
    throw kino.error("unavailable", "el sitio respondió " + r.status, um);
  }
  return r.text();
}

async function getJson(url, referer) {
  const t = await getText(url, { Accept: "application/json", Referer: referer || url });
  try { return JSON.parse(t); } catch (e) { return null; }
}

async function sleepUpTo(ms) {
  let left = ms;
  while (left > 0) { const t = Math.min(left, 4500); await kino.sleep(t); left -= t; }
  return null;
}
function withTimeout(p, ms) {
  if (typeof kino.sleep !== "function") return p;
  const stop = sleepUpTo(ms).then(() => { throw new Error("tardó demasiado"); });
  stop.catch(() => {});
  return Promise.race([Promise.resolve(p), stop]);
}

// ====================================================================================================
//  CANDIDATOS POR FUENTE
// ====================================================================================================
// Cada fuente entrega sus servidores como { url, label, lang, referer }. Nada de aquí abre navegador.

async function embedsFromPage(pageUrl, referer) {
  const html = await getText(pageUrl, playHeaders(referer || pageUrl));
  const out = [];
  const seen = new Set();
  const add = (u, label) => {
    const a = absUrl(decodeEntities(u));
    if (!a || seen.has(a)) return;
    if (/\.(?:js|css|png|jpe?g|gif|svg|webp|ico)(\?|$)/i.test(a)) return;
    if (SKIP_HOST.test(hostOf(a))) return;
    seen.add(a);
    out.push({ url: a, label: label || "", lang: langRank(label), referer: pageUrl });
  };
  const dm = deepMedia(html);
  if (dm) add(dm, "Directo");
  let m;
  const ire = /<iframe[^>]+(?:src|data-src)=["']([^"']+)/gi;
  while ((m = ire.exec(html))) add(m[1], "Embed");
  const dre = /data-(?:url|player|video|src|embed)=["']([^"']+)/gi;
  while ((m = dre.exec(html))) add(m[1], "Embed");
  // Lista de servidores con su idioma (Latino / Castellano / Subtitulado) al lado.
  const sre = /<li[^>]*>[\s\S]{0,400}?(Latino|Castellano|Subtitulado)[\s\S]{0,400}?<\/li>/gi;
  while ((m = sre.exec(html))) {
    const l = /href=["']([^"']+)/i.exec(m[0]);
    if (l) add(l[1], m[1]);
  }
  return out.slice(0, 24);
}

async function pgCandidates(key) {
  const url = PG + "/" + key.replace(/^\/+/, "");
  const out = await embedsFromPage(url);
  if (out.length) return out;
  const html = await getText(url, playHeaders(url));
  const id = hx(/"imdb_id":"(tt\d+)"/i, html) || hx(/\b(tt\d{7,8})\b/, html);
  if (id) out.push({ url: "https://embed69.org/f/" + id, label: "Embed69", lang: 0, referer: url });
  return out;
}
async function ryCandidates(key) {
  const url = RY + "/" + key.replace(/^\/+/, "");
  return embedsFromPage(url);
}
async function peCandidates(key) {
  const url = PE + "/" + key.replace(/^\/+/, "");
  return embedsFromPage(url);
}
async function opCandidates(key) {
  const url = OP + "/" + key.replace(/^\/+/, "");
  const out = await embedsFromPage(url);
  if (out.length) return out;
  const html = await getText(url, playHeaders(url));
  const id = hx(/\b(tt\d{7,8})\b/, html);
  if (id) out.push({ url: "https://embed69.org/f/" + id, label: "Embed69", lang: 0, referer: url });
  return out;
}
async function acCandidates(key) {
  const url = AC + "/" + key.replace(/^\/+/, "");
  return embedsFromPage(url);
}

// ====================================================================================================
//  LISTAS, MEZCLA Y BÚSQUEDA
// ====================================================================================================
const SECTIONS = {
  recientes: { genre: "peliculas", parts: [(n) => pgPath("/", n), (n) => ryPath("/", n), (n) => pePath("/", n)] },
  populares: { genre: "peliculas", parts: [(n) => ryPath("/peliculas/", n), (n) => pePath("/peliculas/", n), (n) => opPath("/peliculas/", n)] },
  peliculas: { genre: "peliculas", parts: [(n) => pgPath("/peliculas/", n), (n) => ryPath("/peliculas/", n), (n) => opPath("/peliculas/", n), (n) => acPath("/peliculas/", n)] },
  series: { genre: "series", parts: [(n) => pgPath("/series/", n), (n) => ryPath("/series/", n), (n) => pePath("/series/", n)] },
  anime: { genre: "anime", parts: [(n) => pgPath("/anime/", n), (n) => ryPath("/anime/", n), (n) => pePath("/anime/", n)] },
  accion: { genre: "peliculas", parts: [(n) => ryPath("/category/accion/", n), (n) => pePath("/category/accion/", n)] },
  comedia: { genre: "peliculas", parts: [(n) => ryPath("/category/comedia/", n), (n) => pePath("/category/comedia/", n)] },
  drama: { genre: "peliculas", parts: [(n) => ryPath("/category/drama/", n), (n) => pePath("/category/drama/", n)] },
  terror: { genre: "peliculas", parts: [(n) => ryPath("/category/terror/", n), (n) => pePath("/category/terror/", n)] },
  disney: { genre: "peliculas", parts: [(n) => ryPath("/category/disney/", n), (n) => pePath("/category/disney/", n), (n) => ryPath("/category/pixar/", n)] },
  superheroes: { genre: "peliculas", parts: [(n) => ryPath("/category/superheroes/", n), (n) => pePath("/category/superheroes/", n)] },
};
const SRC_PRIO = { pg: 0, pe: 1, op: 2, ac: 3, ry: 9 };

const PARSERS = { pg: pgCards, ry: ryCards, pe: peCards, op: opCards, ac: acCards };
const parserOf = (url) => {
  if (url.indexOf(PG) === 0) return pgCards;
  if (url.indexOf(RY) === 0) return ryCards;
  if (url.indexOf(PE) === 0) return peCards;
  if (url.indexOf(OP) === 0) return opCards;
  if (url.indexOf(AC) === 0) return acCards;
  return null;
};

function normTitle(t) {
  return String(t || "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/\(\d{4}\)/g, "").replace(/[^a-z0-9]+/g, "");
}

// Une el mismo título de fuentes distintas en una sola tarjeta (ref "mx|a||b||c").
function mergeDupes(items) {
  const out = [];
  const byKey = new Map();
  for (const it of items) {
    const k = normTitle(it.title).replace(/[ms]$/, "");
    if (!k) { out.push(it); continue; }
    const prev = byKey.get(k);
    if (!prev) { byKey.set(k, it); out.push(it); continue; }
    const refs = prev.ref.startsWith("mx|") ? prev.ref.slice(3).split("||") : [prev.ref];
    if (refs.length < 8 && refs.indexOf(it.ref) < 0) refs.push(it.ref);
    refs.sort((a, b) => (SRC_PRIO[a.slice(0, 2)] || 0) - (SRC_PRIO[b.slice(0, 2)] || 0));
    prev.ref = refs.length > 1 ? "mx|" + refs.join("||") : refs[0];
    if (!prev.poster && it.poster) prev.poster = it.poster;
    if (!prev.year && it.year) prev.year = it.year;
  }
  // Cada tarjeta recuerda su título: al abrirla se buscan las demás fuentes por ese título.
  for (const it of out) it.ref = it.ref + "||tt:" + normTitle(it.title);
  return out.slice(0, MAX_RESULTS);
}

// Lista de una sola dirección, ya normalizada.
async function cardsOf(url) {
  const parse = parserOf(url);
  if (!parse) return [];
  try { return parse(await getText(url, { Referer: url })); } catch (e) { log("lista falló " + hostOf(url) + " " + ((e && e.code) || e)); return []; }
}

// ---- Inicio: primeras filas, sin esperar a todas ------------------------------------------------
export async function home() {
  const t0 = Date.now();
  const ids = ["recientes", "populares", "series", "anime", "peliculas", "accion", "comedia", "terror"];
  const rows = [];
  const jobs = ids.map((id) => {
    const s = SECTIONS[id];
    const url = s.parts[0](1);
    return cardsOf(url).then((its) => ({ id, genre: s.genre, items: its }));
  });
  let pending = jobs.length;
  await Promise.all(jobs.map((p) => p.then((r) => {
    pending--;
    if (r && r.items.length) rows.push({ id: "r" + rows.length, title: r.id.charAt(0).toUpperCase() + r.id.slice(1), genre: r.genre, items: r.items.slice(0, HOME_ROW) });
  }).catch(() => { pending--; })));
  log("home filas=" + rows.length + " en " + (Date.now() - t0) + " ms");
  if (!rows.length) throw kino.error("unavailable", "sin catálogo", {
    userMessage: tr("No se pudo cargar el catálogo. Prueba de nuevo en un momento.", "Could not load the catalog. Try again in a moment."),
  });
  return rows;
}

// ---- Categoría: la primera fuente que responda manda --------------------------------------------
async function sectionPage(id, page) {
  const s = SECTIONS[id];
  if (!s) return [];
  const n = Math.max(1, Number(page) || 1);
  const urls = s.parts.map((f) => f(n));
  const t0 = Date.now();
  let first = null;
  let list = [];
  const jobs = urls.map((u) => cardsOf(u).then((its) => {
    if (!its.length) return;
    if (!first) { first = Date.now(); list = its; }
    else if (Date.now() - t0 < 600) list = mergeDupes(list.concat(its));
  }).catch(() => {}));
  await Promise.all(jobs);
  log("categoría " + id + " n=" + list.length + " en " + (Date.now() - t0) + " ms");
  return mergeDupes(list).slice(0, PAGE_VIEW);
}

export async function browse(id) {
  const items = await sectionPage(String(id || "peliculas"), 1);
  return [{ id: String(id || "peliculas"), title: String(id || "peliculas"), genre: (SECTIONS[id] || {}).genre || "peliculas", items }];
}

// ---- Búsqueda: todas las fuentes a la vez --------------------------------------------------------
export async function search(query) {
  const q = String((query && query.q) || (typeof query === "string" ? query : "") || "").trim();
  if (!q) return [];
  const e = encodeURIComponent(q);
  const urls = [
    PG + "/?s=" + e,
    RY + "/?s=" + e,
    PE + "/?s=" + e,
    OP + "/?s=" + e,
    AC + "/?s=" + e,
  ];
  const all = [];
  await Promise.all(urls.map((u) => cardsOf(u).then((its) => { if (its.length) all.push.apply(all, its); }).catch(() => {})));
  const out = mergeDupes(all).slice(0, PAGE_VIEW);
  log("buscar " + q + " n=" + out.length);
  return out;
}

// ====================================================================================================
//  EPISODIOS
// ====================================================================================================
const epCache = new Map();
const EP_MS = 10 * 60 * 1000;

function splitRefs(raw) {
  let s = String(raw || "");
  let tt = "";
  const t = /\|\|tt:([^|]+)$/.exec(s);
  if (t) { tt = t[1]; s = s.slice(0, t.index); }
  const refs = s.indexOf("mx|") === 0 ? s.slice(3).split("||").filter(Boolean) : [s];
  return { refs, tt, kind: (refs[0] || "").split("|")[1] || "" };
}

// Capítulos de una página de serie: enlaces con "temporada/capitulo" o con "1x2".
async function seriesEpisodes(pageUrl, prefix, base) {
  const html = await getText(pageUrl, playHeaders(pageUrl));
  const title = stripTags((/<h1[^>]*>([\s\S]*?)<\/h1>/i.exec(html) || [0, ""])[1]);
  const img = /<img[^>]*>/i.exec(html);
  const poster = img ? posterUrl(attr(img[0], "data-src") || attr(img[0], "src")) : undefined;
  const eps = [];
  const seen = new Set();
  const re = /<a[^>]+href=["']([^"']+)["'][^>]*>([\s\S]{0,200}?)<\/a>/gi;
  let m;
  while ((m = re.exec(html))) {
    const href = A(base, m[1]);
    if (seen.has(href)) continue;
    const txt = stripTags(m[2]);
    let season = 0;
    let num = 0;
    let a = /(\d{1,2})\s*[x×]\s*(\d{1,3})/.exec(txt) || /(\d{1,2})\s*[x×]\s*(\d{1,3})/.exec(href);
    if (a) { season = Number(a[1]); num = Number(a[2]); }
    else {
      a = /temporada[^0-9]{0,8}(\d{1,2})[^0-9]{0,14}(\d{1,3})/i.exec(href);
      if (a) { season = Number(a[1]); num = Number(a[2]); }
      else {
        a = /(?:capitulo|episodio|episode)[^0-9]{0,8}(\d{1,4})/i.exec(href);
        if (a) { season = 1; num = Number(a[1]); }
      }
    }
    if (!num) continue;
    seen.add(href);
    const key = href.replace(base, "").replace(/^\/+/, "");
    eps.push({ season: season || 1, number: num, title: txt.slice(0, 120) || ("Capítulo " + num), ref: prefix + "|e|" + key });
  }
  return { series: { title, poster }, episodes: eps };
}

async function episodesOne(ref) {
  const p = String(ref || "").split("|");
  const src = p[0];
  const key = p.slice(2).join("|");
  if (!src || !key) return { series: {}, episodes: [] };
  if (src === "pg") return seriesEpisodes(PG + "/" + key, "pg", PG + "/");
  if (src === "ry") return seriesEpisodes(RY + "/" + key, "ry", RY + "/");
  if (src === "op") return seriesEpisodes(OP + "/" + key, "op", OP + "/");
  if (src === "ac") return seriesEpisodes(AC + "/" + key, "ac", AC + "/");
  if (src === "pe") return peEpisodes(key);
  return { series: {}, episodes: [] };
}

// Pelis182 suele repartir los capítulos en una página por temporada: se sondan en paralelo y se
// corta en cuanto hay lista suficiente.
async function peEpisodes(key) {
  const base = PE + "/" + key.replace(/^\/+/, "").replace(/\/$/, "") + "/";
  const first = await seriesEpisodes(base, "pe", PE + "/");
  if (first.episodes.length >= 3) {
    const jobs = [];
    for (let s = 2; s <= 12; s++) jobs.push(withTimeout(seriesEpisodes(base + "temporada/" + s + "/", "pe", PE + "/"), 1200).catch(() => null));
    const more = await Promise.all(jobs);
    const seen = new Set(first.episodes.map((e) => e.season + "x" + e.number));
    for (const r of more) {
      if (!r || !r.episodes.length) continue;
      for (const e of r.episodes) {
        const k = e.season + "x" + e.number;
        if (seen.has(k)) continue;
        seen.add(k);
        first.episodes.push(e);
      }
    }
  }
  return first;
}

// Busca el título en las demás fuentes para tener más de dónde elegir.
async function findMoreRefs(tt, known, kind, ms) {
  if (!tt) return [];
  const e = encodeURIComponent(tt);
  const urls = [PG + "/?s=" + e, RY + "/?s=" + e, PE + "/?s=" + e, OP + "/?s=" + e, AC + "/?s=" + e];
  const want = kind === "m" ? "m" : "s";
  const out = [];
  await Promise.all(urls.map((u) => cardsOf(u).then((its) => {
    for (const it of its) {
      if (!it.ref.split("|")[1] || it.ref.split("|")[1] === want) { if (known.indexOf(it.ref) < 0 && out.indexOf(it.ref) < 0) out.push(it.ref); }
      if (out.length >= 8) break;
    }
  }).catch(() => {})));
  return out.slice(0, 8);
}

const ESPERA_TOPE = 5000;   // nunca más de 5 s en total
const GRACIA = 900;         // margen tras el primer listado
const PRORROGA = 700;       // margen extra cuando aparece uno mejor
const SUFICIENTE = 30;      // a partir de aquí no vale la pena seguir esperando

export async function episodes(ref) {
  await null;
  const raw = String(ref || "");
  const hit = epCache.get(raw);
  if (hit && Date.now() - hit.t < EP_MS) { log("episodios: lista en caché (" + hit.value.episodes.length + ")"); return hit.value; }
  const { refs: known, tt, kind } = splitRefs(raw);
  if (!known.length && !tt) throw kino.error("not_found", "referencia desconocida");

  // Película: un solo capítulo que recuerda todas las fuentes.
  if (kind === "m" || (known.length && known.every((r) => r.split("|")[1] === "m"))) {
    const more = tt ? await findMoreRefs(tt, known, "m", 3500) : [];
    const all = known.concat(more).sort((a, b) => (SRC_PRIO[a.slice(0, 2)] || 0) - (SRC_PRIO[b.slice(0, 2)] || 0)).slice(0, 8);
    if (!all.length) throw kino.error("not_found", "referencia desconocida");
    return { series: { title: "" }, episodes: [{ season: 1, number: 1, ref: "mx|" + all.join("||") + (tt ? "||tt:" + tt : ""), title: tr("Película", "Movie") }] };
  }

  const jobs = [];
  const launch = (r) => {
    const j = { ref: r, done: false, value: null };
    j.p = withTimeout(episodesOne(r), 9000).then((v) => { j.value = v; }, (e) => { log("episodios: falló " + r.slice(0, 2)); }).then(() => { j.done = true; });
    jobs.push(j);
  };
  known.forEach(launch);
  if (tt) findMoreRefs(tt, known, "s", 3000).then((more) => more.forEach(launch)).catch(() => {});

  const cuenta = (j) => (j.value && j.value.episodes ? j.value.episodes.length : 0);
  const t0 = Date.now();
  let mejor = 0;
  let corte = 0;

  while (Date.now() - t0 < ESPERA_TOPE) {
    let nuevo = 0;
    for (const j of jobs) if (j.done && cuenta(j) > nuevo) nuevo = cuenta(j);

    if (nuevo > mejor) {
      mejor = nuevo;
      // Mejora el recuento: se da prórroga corta, porque puede haber una fuente aún mejor.
      corte = Math.min(Date.now() + GRACIA + PRORROGA, t0 + ESPERA_TOPE);
      log("episodios: aparece listado de " + nuevo + ", prórroga");
      if (nuevo >= SUFICIENTE) { log("episodios: " + nuevo + " capítulos, suficiente"); break; }
    } else if (mejor && !corte) {
      corte = Math.min(Date.now() + GRACIA, t0 + ESPERA_TOPE);
    }

    if (corte && Date.now() > corte) break;
    if (jobs.length && jobs.every((j) => j.done)) break;
    await kino.sleep(100);
  }

  const ok = jobs.filter((j) => j.done && cuenta(j) > 0);
  if (!ok.length) throw kino.error("not_found", "sin capítulos", { userMessage: tr("No se encontró la lista de capítulos de este título.", "No episode list found for this title.") });

  // Gana la fuente con más capítulos; con empate, la de mayor prioridad.
  ok.sort((a, b) => cuenta(b) - cuenta(a) || (SRC_PRIO[a.ref.slice(0, 2)] || 0) - (SRC_PRIO[b.ref.slice(0, 2)] || 0));
  const best = ok[0].value;
  const bestI = jobs.indexOf(ok[0]);
  ok.forEach((j) => log("episodios: " + j.ref.slice(0, 2) + "=" + cuenta(j)));
  log("episodios: gana " + ok[0].ref.slice(0, 2) + " con " + cuenta(ok[0]) + " capítulos");

  // Cada capítulo recuerda los demás servidores del mismo capítulo en otras fuentes.
  const byKey = new Map();
  ok.forEach((j, i) => {
    if (i === bestI || !j.value || !j.value.episodes) return;
    const m = new Map();
    j.value.episodes.forEach((e) => m.set(e.season + "x" + e.number, e.ref));
    return m;
  });
  // (reconstrucción del mapa por fuente)
  const mapas = new Map();
  ok.forEach((j, i) => {
    if (i === bestI || !j.value || !j.value.episodes) return;
    const m = new Map();
    j.value.episodes.forEach((e) => m.set(e.season + "x" + e.number, e.ref));
    mapas.set(i, m);
  });
  const eps = best.episodes.map((e) => {
    const alts = [e.ref];
    mapas.forEach((m) => { const o = m.get(e.season + "x" + e.number); if (o && alts.indexOf(o) < 0) alts.push(o); });
    alts.sort((x, y) => (SRC_PRIO[x.slice(0, 2)] || 0) - (SRC_PRIO[y.slice(0, 2)] || 0));
    return alts.length > 1 ? Object.assign({}, e, { ref: "mx|" + alts.slice(0, 8).join("||") }) : e;
  });
  eps.sort((x, y) => (x.season - y.season) || (x.number - y.number));
  const value = Object.assign({}, best, { episodes: eps });
  epCache.set(raw, { t: Date.now(), value });
  log("episodios: lista en " + (Date.now() - t0) + " ms (" + ok.length + " fuentes)");
  return value;
}

// ====================================================================================================
//  REPRODUCCIÓN
// ====================================================================================================
// voe primero (el extractor más rápido), luego streamwish/vidhide, y al final los que necesitan navegador.
const HOST_RANK = [
  /voe\.|voev\.|voe-sx/i,
  /streamwish|hgcloud|vidhide|hlswish|iplayerhls|hglink/i,
  /fastream|ok\.ru/i,
  /goodstream/i,
  /vimeos|unlimplay/i,
  /mp4upload/i,
  /lulu/i,
  /supervideo|uqload|vidoza|vidmoly/i,
  /paulinito|keki|tnmr/i,
  /filemoon|byse|mixdrop|mdy|netu|waaw|mega/i,
];
const rank = (u) => { const h = hostOf(u); const i = HOST_RANK.findIndex((r) => r.test(h)); return i < 0 ? 5 : i; };

const LANZAR = 12;
const resCache = new Map();
const CACHE_MS = 10 * 60 * 1000;

const BAD = /byse|filemoon|mixdrop|mega|netu|waaw/i;
const useless = (c) => !c || !c.url || isDemo(c.url);

const isDirect = (c) => /\.(m3u8|mp4)(\?|$)/i.test(c.url) && !isDemo(c.url);
const asDirect = (c) => ({ url: c.url, mime: /\.m3u8/i.test(c.url) ? "application/x-mpegurl" : "video/mp4", label: c.label, headers: playHeaders(c.referer || REF) });

async function verifyMedia(m) {
  if (!/mpegurl/i.test(String(m && m.mime))) return true;
  try {
    const r = await withTimeout(kino.fetch(m.url, { headers: m.headers || {} }), 4000);
    if (!r.ok) return false;
    const t = await r.text();
    return /#EXTM3U/.test(String(t).slice(0, 400));
  } catch (e) { return false; }
}

async function directWorks(c) {
  const org = (/^(https?:\/\/[^\/?#]+)/i.exec(c.url) || [])[1] || "";
  const refs = [c.referer || REF, "https://lulustream.com/", "https://luluvdo.com/", org + "/"].filter(Boolean);
  for (const rf of refs) {
    try {
      const r = await withTimeout(kino.fetch(c.url, { headers: playHeaders(rf) }), 4000);
      if (!r.ok) continue;
      const t = await r.text();
      if (/#EXTM3U|ftyp|moov/i.test(String(t).slice(0, 600))) {
        return { url: c.url, mime: /\.m3u8/i.test(c.url) ? "application/x-mpegurl" : "video/mp4", label: c.label, headers: playHeaders(rf) };
      }
    } catch (e) { /* siguiente referer */ }
  }
  return null;
}

async function candidatesOf(src, spec) {
  if (src === "pg") return pgCandidates(spec);
  if (src === "ry") return ryCandidates(spec);
  if (src === "pe") return peCandidates(spec);
  if (src === "op") return opCandidates(spec);
  if (src === "ac") return acCandidates(spec);
  throw kino.error("not_found", "referencia desconocida");
}

export async function resolve(ref) {
  const raw = String(ref || "");
  const hit = resCache.get(raw);
  if (hit && Date.now() - hit.t < CACHE_MS) { log("resolve: en caché"); return hit.v; }

  const { refs, tt } = splitRefs(raw);
  if (!refs.length) throw kino.error("not_found", "referencia desconocida");

  const t0 = Date.now();
  const TOPE = 20000;
  const left = () => TOPE - (Date.now() - t0);

  const cands = [];
  const embeds = [];
  const allEmbeds = [];
  const capCands = [];
  let lastErr = null;

  const addCand = (c) => {
    if (useless(c) || cands.some((x) => x.url === c.url)) return;
    cands.push(c);
    if (c.cap) { capCands.push(c); return; }
    if (isDirect(c)) { embeds.unshift(c); allEmbeds.unshift(c); }
    else { embeds.push(c); allEmbeds.push(c); }
  };

  // Todos los refs a la vez; el primero que entrega servidores ya sirve.
  const pedidos = refs.map((r) => {
    const p = r.split("|");
    return candidatesOf(p[0], p.slice(2).join("|")).then((list) => {
      (list || []).forEach(addCand);
    }).catch((e) => { lastErr = e; log("resolve: " + p[0] + " falló " + String((e && e.code) || e).slice(0, 40)); });
  });
  // Respaldo por título: más fuentes por si las primeras no dan nada.
  const backupP = tt ? findMoreRefs(tt, refs, "m", 4000).then((more) => {
    const jobs = more.map((r) => { const p = r.split("|"); return candidatesOf(p[0], p.slice(2).join("|")).catch(() => []); });
    return Promise.all(jobs).then((ls) => [].concat.apply([], ls.filter(Boolean)));
  }).catch(() => []) : null;

  await firstSuccess(pedidos.map((p) => p.then(() => true)));
  if (!cands.length && !backupP) throw lastErr && lastErr.code ? lastErr : kino.error("not_found", "referencia desconocida");

  cands.sort((a, b) => ((a.lang || 0) * 10 + rank(a.url)) - ((b.lang || 0) * 10 + rank(b.url)));

  const browserOk = typeof kino.browser === "object" && kino.browser && typeof kino.browser.capture === "function";
  let winner = null;
  let fallback = null;
  let pending = 0;
  let captureStarted = false;
  const pendLang = new Map();

  const accept = async (v, c) => {
    v.label = c.label;
    const l = c.lang || 0;
    if (await verifyMedia(v)) { if (!winner || l < winner.l) { winner = { v, l }; log("resolve: ganó " + hostOf(c.url) + " · " + (c.label || "")); } }
    else { log("resolve: el video de " + hostOf(c.url) + " no abre, se descarta"); if (!fallback && !BAD.test(hostOf(c.url))) fallback = v; }
  };
  const start = (c) => {
    pending++;
    pendLang.set(c, c.lang || 0);
    embedFromHtml(c.url, 0, c.referer || REF).then((v) => (v ? accept(v, c) : null))
      .catch((e) => log("resolve: " + hostOf(c.url) + " falló " + String((e && e.message) || e).slice(0, 40)))
      .then(() => { pending--; pendLang.delete(c); });
  };
  const startCapture = () => {
    if (captureStarted || !browserOk || winner) return;
    const fe = capCands[0] || allEmbeds.find((c) => !BAD.test(hostOf(c.url))) || allEmbeds[0];
    if (!fe || left() < 5000) return;
    captureStarted = true;
    pending++;
    log("resolve: el navegador oculto arranca en paralelo (" + hostOf(fe.page || fe.url) + ")");
    captureEmbed(fe.page || fe.url, Math.min(14000, left() - 1500), fe.referer)
      .then((s) => (s ? accept(s, fe) : log("resolve: el navegador no vio video")))
      .catch((e) => log("resolve: captura falló " + String((e && e.message) || e).slice(0, 60)))
      .then(() => { pending--; });
  };
  const waitFor = async (ms) => {
    const end = Date.now() + ms;
    while (Date.now() < end && pending > 0) {
      if (winner && !Array.from(pendLang.values()).some((l) => l < winner.l)) return;
      await kino.sleep(200);
    }
  };

  let backupDone = !backupP;
  const mergeBackup = async (ms) => {
    if (backupDone || ms < 300) return;
    let extra;
    try { extra = await withTimeout(backupP, ms); } catch (e) { return; }
    backupDone = true;
    const fresh = (extra || []).filter((c) => !useless(c) && !cands.some((x) => x.url === c.url));
    fresh.sort((x, y) => ((x.lang || 0) * 10 + rank(x.url)) - ((y.lang || 0) * 10 + rank(y.url)));
    log("resolve: respaldo aporta " + fresh.length + " servidores");
    for (const c of fresh) {
      if (c.cap) continue;
      cands.push(c);
      if (!isDirect(c)) { embeds.push(c); allEmbeds.push(c); continue; }
      if (!winner && left() > 3000) {
        const ok = await directWorks(c);
        if (ok) { winner = { v: ok, l: c.lang || 0 }; log("resolve: ganó (respaldo directo) " + hostOf(c.url) + " · " + (c.label || "")); }
      }
    }
  };

  // Todos los reproductores a la vez, en orden de prioridad.
  embeds.splice(0, LANZAR).forEach(start);

  // El navegador entra a los 3 s si nada apareció, sin esperar a que se agoten los embeds.
  const tCaptura = Date.now() + 3000;
  const fin = Date.now() + Math.max(6000, Math.min(14000, left() - 2000));
  while (!winner && Date.now() < fin) {
    if (Date.now() > tCaptura) startCapture();
    if (!backupDone) await mergeBackup(400);
    await kino.sleep(150);
  }
  // Resto de embeds por si acaso.
  if (!winner && embeds.length && left() > 4000) {
    embeds.splice(0, 6).forEach(start);
    await waitFor(Math.min(4000, left() - 2000));
  }
  if (!winner) startCapture();
  if (!winner && pending > 0 && left() > 1500) await waitFor(Math.max(1500, left() - 2500));

  if (winner) {
    if (Array.from(pendLang.values()).some((l) => l < winner.l)) await waitFor(1500);
    resCache.set(raw, { t: Date.now(), v: winner.v });
    return winner.v;
  }
  const ld = cands.find(isDirect);
  if (ld) { const r = asDirect(ld); resCache.set(raw, { t: Date.now(), v: r }); return r; }
  if (fallback) { resCache.set(raw, { t: Date.now(), v: fallback }); return fallback; }
  throw lastErr && lastErr.code ? lastErr : kino.error("unavailable", "ningún servidor entregó el video", {
    userMessage: tr("Ningún servidor de este título se pudo abrir desde aquí. Prueba otro título.", "No server for this title could be opened from here. Try another title."),
  });
}