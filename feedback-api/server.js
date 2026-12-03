"use strict";
/*
 * Feedback API for Wealth Projection. No dependencies: node:http + node:sqlite.
 *
 *   POST /api/feedback   public, JSON {type, message, email?, page?, website?}; CORS-locked to ALLOWED_ORIGINS
 *   GET  /up             health check for kamal-proxy
 *   /admin               username + password login, list / filter / mark read / delete, export JSON
 *
 * Safety: rate limits per IP and overall, a honeypot field, size limits, strict validation,
 * HttpOnly + Secure + SameSite=Strict session cookie, Origin check on every admin POST,
 * timing-safe password check with login lockout, CSP with no scripts, no IP addresses stored.
 */
const http = require("node:http");
const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { DatabaseSync } = require("node:sqlite");

const TYPES = ["bug", "idea", "other"];
const TYPE_LABEL = { bug: "Bug", idea: "Idea", other: "Other" };
const LIMITS = { message: 4000, email: 200, page: 200, ua: 300 };
const SESSION_MS = 12 * 60 * 60 * 1000;
const COOKIE = "__Host-fb_admin";
const EMAIL_RE = /^[^\s@<>"'(),;:\\[\]]{1,64}@[A-Za-z0-9.-]{1,180}\.[A-Za-z]{2,24}$/;

/* ---------- small helpers ---------- */

/** Sliding-window counter: allow `max` hits per `windowMs` for each key. */
function rateLimiter(max, windowMs) {
  const hits = new Map();
  return {
    check(key, now = Date.now()) {
      const list = (hits.get(key) || []).filter((t) => now - t < windowMs);
      hits.set(key, list);
      return list.length < max;
    },
    /** Milliseconds until `key` may try again (0 if it may now). */
    wait(key, now = Date.now()) {
      const list = (hits.get(key) || []).filter((t) => now - t < windowMs);
      return list.length < max ? 0 : list[list.length - max] + windowMs - now;
    },
    hit(key, now = Date.now()) {
      const list = (hits.get(key) || []).filter((t) => now - t < windowMs);
      list.push(now);
      hits.set(key, list);
      if (hits.size > 10000) for (const [k, v] of hits) if (!v.length || now - v[v.length - 1] >= windowMs) hits.delete(k);
    },
  };
}

function esc(s) {
  return String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
}

function digest(s) { return crypto.createHash("sha256").update(String(s)).digest(); }

/** Client IP from kamal-proxy's X-Forwarded-For (the last entry is the one the proxy added). Used only in memory. */
function clientIp(req, trustProxy) {
  if (trustProxy) {
    const xff = String(req.headers["x-forwarded-for"] || "").split(",").map((s) => s.trim()).filter(Boolean);
    if (xff.length) return xff[xff.length - 1];
  }
  return req.socket.remoteAddress || "unknown";
}

function readBody(req, maxBytes) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on("data", (c) => {
      size += c.length;
      if (size > maxBytes) { reject(Object.assign(new Error("too large"), { status: 413 })); req.destroy(); return; }
      chunks.push(c);
    });
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    req.on("error", reject);
  });
}

function parseCookies(header) {
  const out = {};
  String(header || "").split(";").forEach((part) => {
    const i = part.indexOf("=");
    if (i > 0) out[part.slice(0, i).trim()] = part.slice(i + 1).trim();
  });
  return out;
}

/** Strip control characters (keeping newlines and tabs) and trim. */
function clean(s, max) {
  if (typeof s !== "string") return "";
  return s.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "").trim().slice(0, max);
}

function validate(body) {
  if (!body || typeof body !== "object") return { error: "Send JSON." };
  const type = TYPES.includes(body.type) ? body.type : null;
  if (!type) return { error: "Pick Bug, Idea or Other." };
  if (typeof body.message !== "string" || !body.message.trim()) return { error: "Write a message." };
  if (body.message.length > LIMITS.message) return { error: `Keep it under ${LIMITS.message} characters.` };
  const message = clean(body.message, LIMITS.message);
  if (!message) return { error: "Write a message." };
  let email = clean(body.email, LIMITS.email + 1);
  if (email.length > LIMITS.email || (email && !EMAIL_RE.test(email))) return { error: "That email doesn't look right." };
  const page = clean(body.page, LIMITS.page);
  return { value: { type, message, email: email || null, page: page || null } };
}

/* ---------- app ---------- */

function createApp(opts = {}) {
  const password = opts.adminPassword ?? process.env.ADMIN_PASSWORD;
  if (!password || password.length < 12) throw new Error("ADMIN_PASSWORD must be set (12+ characters).");
  const passDigest = digest(password);
  const user = String(opts.adminUser ?? process.env.ADMIN_USER ?? "").trim();
  if (!user) throw new Error("ADMIN_USER must be set.");
  const normUser = (u) => String(u || "").trim().toLowerCase();
  const userDigest = digest(normUser(user));
  const allowed = new Set(
    (opts.allowedOrigins ?? (process.env.ALLOWED_ORIGINS || "https://wealth-projection.whittleadams.com"))
      .split(",").map((s) => s.trim()).filter(Boolean)
  );
  const trustProxy = opts.trustProxy ?? process.env.TRUST_PROXY !== "0";
  const secureCookie = opts.secureCookie ?? true;
  const dbPath = opts.dbPath ?? process.env.DB_PATH ?? path.join(__dirname, "data", "feedback.sqlite3");
  if (dbPath !== ":memory:") fs.mkdirSync(path.dirname(dbPath), { recursive: true });

  const db = new DatabaseSync(dbPath);
  db.exec(`
    PRAGMA journal_mode = WAL;
    CREATE TABLE IF NOT EXISTS feedback (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      created_at TEXT NOT NULL,
      type TEXT NOT NULL CHECK (type IN ('bug','idea','other')),
      message TEXT NOT NULL,
      email TEXT,
      page TEXT,
      user_agent TEXT,
      read_at TEXT
    );
    CREATE INDEX IF NOT EXISTS feedback_created ON feedback (created_at);
  `);
  const q = {
    insert: db.prepare("INSERT INTO feedback (created_at, type, message, email, page, user_agent) VALUES (?, ?, ?, ?, ?, ?)"),
    countToday: db.prepare("SELECT COUNT(*) AS n FROM feedback WHERE created_at >= ?"),
    counts: db.prepare("SELECT type, COUNT(*) AS n, SUM(read_at IS NULL) AS unread FROM feedback GROUP BY type"),
    markRead: db.prepare("UPDATE feedback SET read_at = ? WHERE id = ?"),
    markUnread: db.prepare("UPDATE feedback SET read_at = NULL WHERE id = ?"),
    markAllRead: db.prepare("UPDATE feedback SET read_at = ? WHERE read_at IS NULL"),
    del: db.prepare("DELETE FROM feedback WHERE id = ?"),
    all: db.prepare("SELECT * FROM feedback ORDER BY id DESC"),
    purge: db.prepare("DELETE FROM feedback WHERE created_at < ?"),
  };

  const submitLimit = rateLimiter(opts.submitPerIp ?? 5, 10 * 60 * 1000);
  const dailyCap = opts.dailyCap ?? 300;
  const loginFailIp = rateLimiter(5, 5 * 60 * 1000);
  const loginFailAll = rateLimiter(20, 60 * 60 * 1000);
  const sessions = new Map(); // token -> expiry ms

  // Storage limitation (UK GDPR): feedback older than RETENTION_DAYS is deleted, at start-up and every 6 hours.
  const retentionDays = opts.retentionDays ?? (Number(process.env.RETENTION_DAYS) || 365);
  function purgeOld(now = Date.now()) {
    const cutoff = new Date(now - retentionDays * 24 * 60 * 60 * 1000).toISOString();
    const n = Number(q.purge.run(cutoff).changes);
    if (n) console.log(`retention: deleted ${n} feedback item(s) older than ${retentionDays} days`);
    return n;
  }
  purgeOld();
  const purgeTimer = setInterval(purgeOld, 6 * 60 * 60 * 1000);
  purgeTimer.unref();

  /* ----- responses ----- */
  const baseHeaders = {
    "X-Content-Type-Options": "nosniff",
    // same-origin, not no-referrer: with no-referrer browsers send "Origin: null" on form posts, which the CSRF check needs
    "Referrer-Policy": "same-origin",
    "Strict-Transport-Security": "max-age=31536000",
    "Cross-Origin-Resource-Policy": "same-site",
  };
  function send(res, status, body, headers = {}) {
    res.writeHead(status, { ...baseHeaders, ...headers });
    res.end(body);
  }
  function json(res, status, obj, headers = {}) {
    send(res, status, JSON.stringify(obj), { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", ...headers });
  }
  function html(res, status, body, headers = {}) {
    send(res, status, body, {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "no-store",
      "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; img-src data:; form-action 'self'; frame-ancestors 'none'; base-uri 'none'",
      "X-Frame-Options": "DENY",
      ...headers,
    });
  }
  function redirect(res, to, headers = {}) { send(res, 303, "", { Location: to, "Cache-Control": "no-store", ...headers }); }

  /* ----- sessions ----- */
  function isAdmin(req) {
    const token = parseCookies(req.headers.cookie)[COOKIE];
    if (!token) return false;
    const exp = sessions.get(token);
    if (!exp || exp < Date.now()) { sessions.delete(token); return false; }
    return true;
  }
  function cookie(value, maxAgeSec) {
    return `${COOKIE}=${value}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${maxAgeSec}${secureCookie ? "; Secure" : ""}`;
  }
  /** Admin POSTs must come from this site's own pages (CSRF guard on top of SameSite=Strict). */
  function sameOrigin(req) {
    const origin = req.headers.origin;
    if (!origin) return false;
    try { return new URL(origin).host === req.headers.host; } catch { return false; }
  }

  /* ----- public API ----- */
  async function handleSubmit(req, res, ip) {
    const origin = req.headers.origin;
    const cors = allowed.has(origin) ? { "Access-Control-Allow-Origin": origin, Vary: "Origin" } : { Vary: "Origin" };
    if (req.method === "OPTIONS") {
      if (!allowed.has(origin)) return send(res, 403, "", cors);
      return send(res, 204, "", { ...cors, "Access-Control-Allow-Methods": "POST", "Access-Control-Allow-Headers": "Content-Type", "Access-Control-Max-Age": "86400" });
    }
    if (req.method !== "POST") return json(res, 405, { error: "POST only." }, { ...cors, Allow: "POST, OPTIONS" });
    if (!allowed.has(origin)) return json(res, 403, { error: "Not allowed from here." }, cors);
    if (!/^application\/json\b/i.test(req.headers["content-type"] || "")) return json(res, 415, { error: "Send JSON." }, cors);
    if (!submitLimit.check(ip)) return json(res, 429, { error: "That's a lot of feedback. Try again in a few minutes." }, { ...cors, "Retry-After": "600" });

    let body;
    try { body = JSON.parse(await readBody(req, 16 * 1024)); }
    catch (e) { return json(res, e.status || 400, { error: e.status === 413 ? "Too long." : "Send JSON." }, cors); }
    submitLimit.hit(ip);

    // Honeypot: real people never see or fill this field. Pretend it worked.
    if (body && typeof body.website === "string" && body.website.trim()) return json(res, 200, { ok: true }, cors);

    const v = validate(body);
    if (v.error) return json(res, 422, { error: v.error }, cors);

    const today = new Date().toISOString().slice(0, 10);
    if (q.countToday.get(today).n >= dailyCap) return json(res, 429, { error: "Feedback is closed for today. Please try tomorrow." }, cors);

    const { type, message, email, page } = v.value;
    q.insert.run(new Date().toISOString(), type, message, email, page, clean(req.headers["user-agent"], LIMITS.ua) || null);
    return json(res, 201, { ok: true }, cors);
  }

  /* ----- admin ----- */
  async function handleAdmin(req, res, url, ip) {
    const p = url.pathname.replace(/\/+$/, "") || "/admin";

    if (p === "/admin/login") {
      if (req.method === "GET") return isAdmin(req) ? redirect(res, "/admin") : html(res, 200, loginPage());
      if (req.method !== "POST") return send(res, 405, "", { Allow: "GET, POST" });
      if (!sameOrigin(req)) return html(res, 403, loginPage("Refused: this form must be sent from this site."));
      const waitMs = Math.max(loginFailIp.wait(ip), loginFailAll.wait("all"));
      if (waitMs > 0) {
        const mins = Math.ceil(waitMs / 60000);
        return html(res, 429, loginPage(`Too many wrong passwords. Try again in ${mins} minute${mins === 1 ? "" : "s"}.`),
          { "Retry-After": String(Math.ceil(waitMs / 1000)) });
      }
      let form;
      try { form = new URLSearchParams(await readBody(req, 4096)); } catch { return html(res, 413, loginPage("Too long.")); }
      // Check both every time (no early exit), so the reply never hints which one was wrong.
      const userOk = crypto.timingSafeEqual(digest(normUser(form.get("username"))), userDigest);
      const passOk = crypto.timingSafeEqual(digest(form.get("password") || ""), passDigest);
      const ok = userOk && passOk;
      if (!ok) {
        loginFailIp.hit(ip); loginFailAll.hit("all");
        await new Promise((r) => setTimeout(r, 400));
        return html(res, 401, loginPage("Wrong username or password."));
      }
      const token = crypto.randomBytes(32).toString("base64url");
      sessions.set(token, Date.now() + SESSION_MS);
      for (const [t, exp] of sessions) if (exp < Date.now()) sessions.delete(t);
      return redirect(res, "/admin", { "Set-Cookie": cookie(token, SESSION_MS / 1000) });
    }

    if (!isAdmin(req)) return req.method === "GET" ? redirect(res, "/admin/login") : send(res, 401, "");

    if (req.method === "POST") {
      if (!sameOrigin(req)) return send(res, 403, "Refused: cross-site request.", { "Content-Type": "text/plain" });
      let form;
      try { form = new URLSearchParams(await readBody(req, 4096)); } catch { return send(res, 413, ""); }
      const back = safeBack(form.get("back"));
      if (p === "/admin/logout") {
        sessions.delete(parseCookies(req.headers.cookie)[COOKIE]);
        return redirect(res, "/admin/login", { "Set-Cookie": cookie("", 0) });
      }
      if (p === "/admin/read-all") { q.markAllRead.run(new Date().toISOString()); return redirect(res, back); }
      const m = p.match(/^\/admin\/feedback\/(\d+)\/(read|unread|delete)$/);
      if (m) {
        const id = Number(m[1]);
        if (m[2] === "read") q.markRead.run(new Date().toISOString(), id);
        else if (m[2] === "unread") q.markUnread.run(id);
        else q.del.run(id);
        return redirect(res, back);
      }
      return send(res, 404, "");
    }

    if (req.method !== "GET") return send(res, 405, "");
    if (p === "/admin/export.json") {
      return json(res, 200, q.all.all(), { "Content-Disposition": `attachment; filename="feedback-${new Date().toISOString().slice(0, 10)}.json"` });
    }
    if (p === "/admin") return html(res, 200, listPage(url));
    return send(res, 404, "");
  }

  function safeBack(v) {
    return typeof v === "string" && /^\/admin(\?[\w=&%.+*-]*)?$/.test(v) ? v : "/admin";
  }

  /* ----- pages ----- */
  const css = `
    :root { color-scheme: light dark; --bg:#e7e8ea; --card:#fff; --fg:#15171a; --muted:#5b6068; --line:#cdd0d5; --accent:#d52b1e; }
    @media (prefers-color-scheme: dark) { :root { --bg:#15171a; --card:#1e2125; --fg:#eceef0; --muted:#9ba1a9; --line:#343840; --accent:#ff5d50; } }
    * { box-sizing: border-box; }
    body { margin:0; background:var(--bg); color:var(--fg); font:15px/1.45 "Atkinson Hyperlegible", Arial, sans-serif; }
    header { background:var(--card); border-bottom:1px solid var(--line); padding:12px 16px; display:flex; flex-wrap:wrap; gap:10px; align-items:center; }
    header h1 { font-size:18px; margin:0 auto 0 0; }
    main { max-width:900px; margin:0 auto; padding:16px; }
    a { color:inherit; }
    button, .btn { font:inherit; font-size:14px; padding:6px 12px; border:1px solid var(--fg); background:transparent; color:var(--fg); cursor:pointer; text-decoration:none; display:inline-block; }
    button:hover, .btn:hover { background:var(--line); }
    button.danger { background:var(--accent); border-color:var(--accent); color:#fff; }
    form { display:inline; margin:0; }
    .tabs { display:flex; flex-wrap:wrap; gap:6px; margin-bottom:14px; }
    .tabs a { padding:5px 10px; border:1px solid var(--line); text-decoration:none; font-size:14px; background:var(--card); }
    .tabs a[aria-current] { background:var(--fg); color:var(--card); border-color:var(--fg); }
    .item { background:var(--card); border:1px solid var(--line); padding:14px; margin-bottom:10px; }
    .item.unread { border-left:4px solid var(--accent); }
    .meta { display:flex; flex-wrap:wrap; gap:4px 12px; font-size:13px; color:var(--muted); margin-bottom:8px; }
    .tag { font-size:11.5px; text-transform:uppercase; letter-spacing:.08em; font-weight:700; color:var(--fg); }
    .msg { white-space:pre-wrap; overflow-wrap:anywhere; margin:0 0 10px; }
    .actions { display:flex; flex-wrap:wrap; gap:8px; align-items:center; }
    details { display:inline-block; } summary { cursor:pointer; font-size:14px; color:var(--muted); }
    details[open] summary { margin-bottom:6px; }
    .empty { color:var(--muted); padding:24px 0; text-align:center; }
    .login { max-width:340px; margin:12vh auto; background:var(--card); border:1px solid var(--line); padding:22px; }
    .login h1 { font-size:18px; margin:0 0 14px; }
    .login input { width:100%; font:inherit; padding:8px; border:1px solid var(--line); background:transparent; color:var(--fg); margin:6px 0 12px; }
    .err { color:var(--accent); margin:0 0 10px; }
    .search { display:flex; gap:6px; margin:0 0 14px; flex-wrap:wrap; }
    .search input { flex:1; min-width:180px; font:inherit; padding:6px 8px; border:1px solid var(--line); background:var(--card); color:var(--fg); }
    .found { color:var(--muted); font-size:13px; margin:0 0 10px; }
    .pager { display:flex; gap:8px; justify-content:center; margin-top:14px; }
  `;
  const shell = (title, body) =>
    `<!doctype html><html lang="en-GB"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex"><title>${esc(title)}</title><style>${css}</style></head><body>${body}</body></html>`;

  function loginPage(error) {
    return shell("Feedback admin", `<form class="login" method="post" action="/admin/login" style="display:block">
      <h1>Feedback admin</h1>
      ${error ? `<p class="err">${esc(error)}</p>` : ""}
      <label>Username<input type="text" name="username" autocomplete="username" autocapitalize="none" spellcheck="false" required autofocus></label>
      <label>Password<input type="password" name="password" autocomplete="current-password" required></label>
      <button type="submit">Sign in</button></form>`);
  }

  function listPage(url) {
    const filter = ["unread", ...TYPES].includes(url.searchParams.get("f")) ? url.searchParams.get("f") : "all";
    const pageNo = Math.max(1, Math.min(10000, parseInt(url.searchParams.get("p"), 10) || 1));
    const per = 50;
    const search = clean(url.searchParams.get("q") || "", 200);
    const conds = [], args = [];
    if (filter === "unread") conds.push("read_at IS NULL");
    else if (TYPES.includes(filter)) { conds.push("type = ?"); args.push(filter); }
    if (search) {
      // For privacy requests: find everything someone sent, by email or by words in the message.
      const like = `%${search.replace(/[\\%_]/g, (c) => "\\" + c)}%`;
      conds.push("(email LIKE ? ESCAPE '\\' OR message LIKE ? ESCAPE '\\')");
      args.push(like, like);
    }
    const where = conds.length ? `WHERE ${conds.join(" AND ")}` : "";
    const total = db.prepare(`SELECT COUNT(*) AS n FROM feedback ${where}`).get(...args).n;
    const rows = db.prepare(`SELECT * FROM feedback ${where} ORDER BY id DESC LIMIT ? OFFSET ?`).all(...args, per, (pageNo - 1) * per);

    const counts = { all: 0, unread: 0, bug: 0, idea: 0, other: 0 };
    for (const r of q.counts.all()) { counts[r.type] = r.n; counts.all += r.n; counts.unread += r.unread; }
    const qs = (extra) => {
      const sp = new URLSearchParams({ ...(filter !== "all" ? { f: filter } : {}), ...(search ? { q: search } : {}), ...extra });
      const str = sp.toString();
      return `/admin${str ? `?${str}` : ""}`;
    };
    const back = qs(pageNo > 1 ? { p: pageNo } : {});
    const tab = (f, label) => {
      const sp = new URLSearchParams({ ...(f !== "all" ? { f } : {}), ...(search ? { q: search } : {}) }).toString();
      return `<a href="/admin${sp ? `?${esc(sp)}` : ""}"${f === filter ? ' aria-current="page"' : ""}>${label} (${counts[f]})</a>`;
    };
    const when = (iso) => new Date(iso).toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short", timeZone: "Europe/London" });
    const action = (id, what, label, cls = "") =>
      `<form method="post" action="/admin/feedback/${id}/${what}"><input type="hidden" name="back" value="${esc(back)}"><button type="submit"${cls ? ` class="${cls}"` : ""}>${label}</button></form>`;

    const items = rows.map((r) => `
      <article class="item${r.read_at ? "" : " unread"}">
        <div class="meta"><span class="tag">${esc(TYPE_LABEL[r.type] || r.type)}</span><span>#${r.id}</span><span>${esc(when(r.created_at))}</span>
          ${r.email ? `<a href="mailto:${esc(encodeURIComponent(r.email).replace(/%40/g, "@"))}">${esc(r.email)}</a>` : "<span>no email</span>"}
          ${r.page ? `<span>on ${esc(r.page)}</span>` : ""}</div>
        <p class="msg">${esc(r.message)}</p>
        ${r.user_agent ? `<div class="meta">${esc(r.user_agent)}</div>` : ""}
        <div class="actions">
          ${r.read_at ? action(r.id, "unread", "Mark unread") : action(r.id, "read", "Mark read")}
          <details><summary>Delete…</summary>${action(r.id, "delete", "Delete for good", "danger")}</details>
        </div>
      </article>`).join("");

    const pages = Math.max(1, Math.ceil(total / per));
    const link = (n, label) => `<a class="btn" href="${esc(qs({ p: n }))}">${label}</a>`;
    return shell(`Feedback (${counts.unread} unread)`, `
      <header><h1>Wealth Projection feedback</h1>
        ${counts.unread ? `<form method="post" action="/admin/read-all"><input type="hidden" name="back" value="${esc(back)}"><button type="submit">Mark all read</button></form>` : ""}
        <a class="btn" href="/admin/export.json">Export JSON</a>
        <form method="post" action="/admin/logout"><button type="submit">Sign out</button></form></header>
      <main>
        <nav class="tabs">${tab("all", "All")}${tab("unread", "Unread")}${tab("bug", "Bugs")}${tab("idea", "Ideas")}${tab("other", "Other")}</nav>
        <form class="search" method="get" action="/admin">
          ${filter !== "all" ? `<input type="hidden" name="f" value="${esc(filter)}">` : ""}
          <input type="search" name="q" value="${esc(search)}" placeholder="Search email or message" aria-label="Search email or message">
          <button type="submit">Search</button>${search ? ` <a class="btn" href="/admin${filter !== "all" ? `?f=${filter}` : ""}">Clear</a>` : ""}
        </form>
        ${search ? `<p class="found">${total} matching “${esc(search)}”</p>` : ""}
        ${items || `<p class="empty">${search ? "Nothing matches." : "Nothing here yet."}</p>`}
        <p class="found">Feedback older than ${retentionDays} days is deleted automatically.</p>
        ${pages > 1 ? `<div class="pager">${pageNo > 1 ? link(pageNo - 1, "Newer") : ""}<span>Page ${pageNo} of ${pages}</span>${pageNo < pages ? link(pageNo + 1, "Older") : ""}</div>` : ""}
      </main>`);
  }

  /* ----- router ----- */
  async function handle(req, res) {
    let url;
    try { url = new URL(req.url, "http://x"); } catch { return send(res, 400, ""); }
    const ip = clientIp(req, trustProxy);
    try {
      if (url.pathname === "/up") return send(res, 200, "ok", { "Content-Type": "text/plain" });
      if (url.pathname === "/api/feedback") return await handleSubmit(req, res, ip);
      if (url.pathname === "/" ) return redirect(res, "/admin");
      if (url.pathname === "/admin" || url.pathname.startsWith("/admin/")) return await handleAdmin(req, res, url, ip);
      return send(res, 404, "Not found", { "Content-Type": "text/plain" });
    } catch (e) {
      console.error(e);
      if (!res.headersSent) send(res, e.status || 500, "", {});
    }
  }

  const server = http.createServer(handle);
  server.requestTimeout = 15000;
  server.headersTimeout = 10000;
  server.on("close", () => { clearInterval(purgeTimer); db.close(); });
  server.purgeOld = purgeOld;
  server.db = db;
  return server;
}

module.exports = { createApp, validate, rateLimiter };

if (require.main === module) {
  const port = Number(process.env.PORT) || 3000;
  createApp().listen(port, () => console.log(`feedback-api listening on :${port}`));
}
