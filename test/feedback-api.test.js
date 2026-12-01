"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { createApp, validate } = require("../feedback-api/server.js");

const ORIGIN = "https://wealth-projection.whittleadams.com";
const PASSWORD = "correct-horse-battery";

async function start(opts = {}) {
  const server = createApp({ adminPassword: PASSWORD, dbPath: ":memory:", allowedOrigins: ORIGIN, secureCookie: false, trustProxy: false, ...opts });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const host = base.replace("http://", "");
  return { server, base, self: `http://${host}`, close: () => new Promise((r) => server.close(r)) };
}

const submit = (base, body, headers = {}) =>
  fetch(`${base}/api/feedback`, { method: "POST", headers: { "Content-Type": "application/json", Origin: ORIGIN, ...headers }, body: JSON.stringify(body) });

async function login(app, password = PASSWORD) {
  const res = await fetch(`${app.base}/admin/login`, {
    method: "POST", redirect: "manual",
    headers: { "Content-Type": "application/x-www-form-urlencoded", Origin: app.self },
    body: new URLSearchParams({ password }),
  });
  const set = res.headers.get("set-cookie");
  return { res, cookie: set ? set.split(";")[0] : null };
}

test("validate accepts good input and rejects bad", () => {
  assert.deepEqual(validate({ type: "bug", message: "  It broke  ", email: "a@b.co", page: "#plan" }).value,
    { type: "bug", message: "It broke", email: "a@b.co", page: "#plan" });
  assert.ok(validate({ type: "spam", message: "x" }).error);
  assert.ok(validate({ type: "idea", message: "   " }).error);
  assert.ok(validate({ type: "idea", message: "x", email: "not an email" }).error);
  assert.ok(validate({ type: "idea", message: "x".repeat(4001) }).error);
  assert.equal(validate({ type: "other", message: "hi", email: "" }).value.email, null);
});

test("refuses to start without a strong admin password", () => {
  assert.throws(() => createApp({ adminPassword: "short", dbPath: ":memory:" }));
});

test("feedback: CORS, honeypot, validation and storage", async () => {
  const app = await start();
  try {
    const pre = await fetch(`${app.base}/api/feedback`, { method: "OPTIONS", headers: { Origin: ORIGIN } });
    assert.equal(pre.status, 204);
    assert.equal(pre.headers.get("access-control-allow-origin"), ORIGIN);

    assert.equal((await submit(app.base, { type: "bug", message: "x" }, { Origin: "https://evil.example" })).status, 403);
    assert.equal((await submit(app.base, { type: "bug", message: "" })).status, 422);

    const ok = await submit(app.base, { type: "idea", message: "<script>alert(1)</script>", email: "me@example.com" });
    assert.equal(ok.status, 201);
    assert.equal(ok.headers.get("access-control-allow-origin"), ORIGIN);

    const bot = await submit(app.base, { type: "bug", message: "buy now", website: "http://spam" });
    assert.equal(bot.status, 200); // silently dropped

    const { cookie } = await login(app);
    const list = await (await fetch(`${app.base}/admin/export.json`, { headers: { Cookie: cookie } })).json();
    assert.equal(list.length, 1);
    assert.equal(list[0].type, "idea");

    const page = await (await fetch(`${app.base}/admin`, { headers: { Cookie: cookie } })).text();
    assert.ok(page.includes("&lt;script&gt;alert(1)&lt;/script&gt;"));
    assert.ok(!page.includes("<script>alert"));
  } finally { await app.close(); }
});

test("feedback is rate limited per IP", async () => {
  const app = await start({ submitPerIp: 2 });
  try {
    assert.equal((await submit(app.base, { type: "bug", message: "1" })).status, 201);
    assert.equal((await submit(app.base, { type: "bug", message: "2" })).status, 201);
    assert.equal((await submit(app.base, { type: "bug", message: "3" })).status, 429);
  } finally { await app.close(); }
});

test("admin needs a login, and locks out after repeated wrong passwords", async () => {
  const app = await start();
  try {
    const anon = await fetch(`${app.base}/admin`, { redirect: "manual" });
    assert.equal(anon.status, 303);
    assert.equal(anon.headers.get("location"), "/admin/login");
    assert.equal((await fetch(`${app.base}/admin/export.json`, { redirect: "manual" })).status, 303);

    for (let i = 0; i < 5; i++) assert.equal((await login(app, "wrong")).res.status, 401);
    const locked = await login(app); // even the right password is refused while locked out
    assert.equal(locked.res.status, 429);
    assert.equal(locked.cookie, null);
  } finally { await app.close(); }
});

test("admin POSTs need a same-site Origin; actions and logout work", async () => {
  const app = await start();
  try {
    await submit(app.base, { type: "bug", message: "first" });
    const crossLogin = await fetch(`${app.base}/admin/login`, {
      method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded", Origin: "https://evil.example" },
      body: "password=" + PASSWORD,
    });
    assert.equal(crossLogin.status, 403);
    const nullOrigin = await fetch(`${app.base}/admin/login`, {
      method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded", Origin: "null" }, body: "password=" + PASSWORD,
    });
    assert.equal(nullOrigin.status, 403);
    // with no-referrer, browsers send "Origin: null" on form posts and the admin couldn't sign in
    assert.equal((await fetch(`${app.base}/admin/login`)).headers.get("referrer-policy"), "same-origin");

    const { res, cookie } = await login(app);
    assert.equal(res.status, 303);
    assert.match(res.headers.get("set-cookie"), /HttpOnly; SameSite=Strict/);

    const post = (path, origin) => fetch(`${app.base}${path}`, {
      method: "POST", redirect: "manual",
      headers: { Cookie: cookie, "Content-Type": "application/x-www-form-urlencoded", ...(origin ? { Origin: origin } : {}) },
      body: "back=/admin",
    });
    assert.equal((await post("/admin/feedback/1/delete", "https://evil.example")).status, 403);
    assert.equal((await post("/admin/feedback/1/delete")).status, 403);

    assert.equal((await post("/admin/feedback/1/read", app.self)).status, 303);
    let rows = await (await fetch(`${app.base}/admin/export.json`, { headers: { Cookie: cookie } })).json();
    assert.ok(rows[0].read_at);

    assert.equal((await post("/admin/feedback/1/delete", app.self)).status, 303);
    rows = await (await fetch(`${app.base}/admin/export.json`, { headers: { Cookie: cookie } })).json();
    assert.equal(rows.length, 0);

    assert.equal((await post("/admin/logout", app.self)).status, 303);
    assert.equal((await fetch(`${app.base}/admin`, { redirect: "manual", headers: { Cookie: cookie } })).status, 303);
  } finally { await app.close(); }
});
