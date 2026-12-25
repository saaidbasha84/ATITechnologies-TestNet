/* ATI v3 — الدعوات: التخزين على Vercel Blob (متجر خاص) من غير أي قاعدة بيانات.

   كل دعوة ليها مجلد: v3/<net>/<id>/m.json فيه بياناتها، و v3/<net>/<id>/g/<gid>.json لكل مدعو.
   وملف فهرس صغير: v3/<net>/_all/<id>.json عشان صفحة المالك تسرد كل الدعوات من غير ما تفتح كل ملف.
   <net> = main أو test: الشبكة بتتحدد من إعداد المشروع نفسه، فبيانات المين نت والتيست
   ما بيتلاقوش حتى لو الاتنين على نفس متجر الـ Blob.

   POST {action:"create", data, owner}                     -> {ok,id,mk,links:{all,g,b},cap}
   POST {action:"guests", id, mk, list:[{n,ph}]}           -> {ok,added,count}
   POST {action:"rsvp", id, side, name, coming, pax}       -> {ok,guest,counts}
   POST {action:"open", id, side}                          -> {ok}
   POST {action:"set", id, mk, published}                  -> {ok}
   GET  ?d=<id>[&side=g|b]                                 -> {ok,inv,counts}
   GET  ?manage=<id>&k=<mk>                                -> {ok,inv,guests,counts,opens}
   GET  ?mine=<ownerKey>                                   -> {ok,list}
   GET  ?admin=1 (Authorization: Bearer <Pi token>)        -> {ok,list}

   المتغيرات: BLOB_READ_WRITE_TOKEN و BLOB_STORE_ID، و INVITE_SECRET أو PI_SECRET_KEY،
   و OWNER_USERNAME (افتراضيًا saaid1984)، و FREE_CAP (افتراضيًا 50). */

const crypto = require("crypto");
const U = require("./_util");

const BUILD = "ati-invite-v3-2026-12-25";
const API = "https://vercel.com/api/blob";
const API_VERSION = "13";
const FIELDS = { t: 40, n: 80, d: 20, h: 12, p: 120, m: 220, c: 12, s: 12 };
const MAX_GUESTS = 400;

function token() { return String(process.env.BLOB_READ_WRITE_TOKEN || "").trim(); }
function storeRaw() { return String(process.env.BLOB_STORE_ID || "").trim(); }
function storeBare() { return storeRaw().replace(/^store_/, ""); }
function ownerUser() { return String(process.env.OWNER_USERNAME || "saaid1984").trim().toLowerCase(); }
function freeCap() {
  const n = Number(String(process.env.FREE_CAP || "50").trim());
  return isFinite(n) && n > 0 ? Math.floor(n) : 50;
}

/* ---------- الشبكة: main ولا test ----------
   الأولوية: ATI_NETWORK (main|test) لو متسجل في المشروع، وبعده اسم مشروع Vercel
   نفسه (التيست فيه testnet)، وبعده PI_NETWORK، ولو مفيش أي حاجة بنفترض test
   عشان أي بيئة مجهولة ما تكتبش في بيانات المين نت. */
function netTag() {
  const explicit = String(process.env.ATI_NETWORK || "").trim().toLowerCase();
  if (explicit === "main" || explicit === "mainnet" || explicit === "production") return "main";
  if (explicit === "test" || explicit === "testnet" || explicit === "sandbox") return "test";
  const hosts = [process.env.VERCEL_PROJECT_PRODUCTION_URL, process.env.VERCEL_URL, process.env.VERCEL_BRANCH_URL]
    .map(function (v) { return String(v || "").toLowerCase(); }).join(" ");
  if (hosts.trim()) return /testnet|-test\.|test-/.test(hosts) ? "test" : "main";
  const pn = String(process.env.PI_NETWORK || "").trim().toLowerCase();
  if (pn === "mainnet" || pn === "main" || pn === "production") return "main";
  return "test";
}
const NET = netTag();
const ROOT = "v3/" + NET + "/";

function sha(s) { return crypto.createHash("sha256").update(String(s)).digest("hex"); }
function rid(n) {
  const abc = "abcdefghijkmnpqrstuvwxyz23456789";
  const b = crypto.randomBytes(n);
  let out = "";
  for (let i = 0; i < n; i++) out += abc[b[i] % abc.length];
  return out;
}
function clean(src) {
  const out = {};
  Object.keys(FIELDS).forEach(function (k) { out[k] = U.str(src && src[k], FIELDS[k]); });
  if (!out.t) out.t = "مناسبة";
  if (!out.s) out.s = "s1";
  if (!out.c) out.c = "teal";
  return out;
}
/* اسم واحد = سجل واحد: بنشيل التشكيل والمسافات الزايدة ونوحّد الحروف */
function normName(s) {
  return String(s || "")
    .replace(/[\u064B-\u0652\u0670\u0640]/g, "")
    .replace(/[أإآ]/g, "ا").replace(/ى/g, "ي").replace(/ة/g, "ه")
    .replace(/\s+/g, " ").trim().toLowerCase().slice(0, 60);
}
function guestId(inviteId, name) { return sha(inviteId + "|" + normName(name)).slice(0, 12); }

/* ---------- Vercel Blob عبر HTTP مباشرة (من غير أي مكتبة) ---------- */
async function blobPut(pathname, body) {
  const r = await fetch(API + "/?pathname=" + encodeURIComponent(pathname), {
    method: "PUT",
    headers: {
      authorization: "Bearer " + token(),
      "x-api-version": API_VERSION,
      "x-vercel-blob-store-id": storeBare(),
      "x-vercel-blob-access": "private",
      "x-add-random-suffix": "0",
      "x-allow-overwrite": "1",
      "x-content-type": "application/json"
    },
    body: String(body)
  });
  if (!r.ok) {
    let m = "";
    try { const j = await r.json(); m = (j && j.error && (j.error.code || j.error.message)) || ""; } catch (e) {}
    throw new Error("blob_put_failed:" + r.status + (m ? ":" + m : ""));
  }
  return true;
}
async function blobGet(pathname) {
  const r = await fetch("https://" + storeBare() + ".private.blob.vercel-storage.com/" + pathname, {
    headers: { authorization: "Bearer " + token() }
  });
  if (r.status === 404) return null;
  if (!r.ok) throw new Error("blob_get_failed:" + r.status);
  const t = await r.text();
  try { return JSON.parse(t); } catch (e) { return null; }
}
async function blobList(prefix) {
  const out = [];
  let cursor = "";
  for (let i = 0; i < 10; i++) {
    const q = "?prefix=" + encodeURIComponent(prefix) + "&limit=1000" + (cursor ? "&cursor=" + encodeURIComponent(cursor) : "");
    const r = await fetch(API + q, {
      headers: {
        authorization: "Bearer " + token(),
        "x-api-version": API_VERSION,
        "x-vercel-blob-store-id": storeBare()
      }
    });
    if (!r.ok) throw new Error("blob_list_failed:" + r.status);
    const j = await r.json();
    (j.blobs || []).forEach(function (b) { out.push(b.pathname); });
    if (!j.hasMore || !j.cursor) break;
    cursor = j.cursor;
  }
  return out;
}
function configured() { return !!(token() && storeRaw()); }

async function piMe(bearer) {
  if (!bearer) return { ok: false, step: "no_token", status: 0, username: null, detail: "" };
  let r, text = "";
  try {
    r = await fetch("https://api.minepi.com/v2/me", {
      headers: { Authorization: "Bearer " + bearer, Accept: "application/json" }
    });
  } catch (e) {
    return { ok: false, step: "minepi_network", status: 0, username: null, detail: String((e && e.message) || e).slice(0, 140) };
  }
  try { text = await r.text(); } catch (e) { text = ""; }
  let j = null;
  try { j = JSON.parse(text); } catch (e) { j = null; }
  if (!r.ok) return { ok: false, step: "minepi_http_" + r.status, status: r.status, username: null, detail: String(text).slice(0, 140) };
  if (!j || !j.username) return { ok: false, step: "minepi_no_username", status: r.status, username: null, detail: String(text).slice(0, 140) };
  return { ok: true, step: "ok", status: r.status, username: j.username, detail: "" };
}

async function loadGuests(id) {
  const paths = await blobList(ROOT + id + "/g/");
  const list = paths.filter(function (p) { return /\/[a-z0-9]+\.json$/.test(p); }).slice(0, MAX_GUESTS);
  const out = [];
  for (let i = 0; i < list.length; i += 25) {
    const chunk = list.slice(i, i + 25);
    const got = await Promise.all(chunk.map(function (p) { return blobGet(p).catch(function () { return null; }); }));
    got.forEach(function (g) { if (g && g.gid) out.push(g); });
  }
  return out;
}

function counts(guests, opens) {
  let yes = 0, no = 0, persons = 0, wait = 0;
  const sides = { g: { yes: 0, persons: 0 }, b: { yes: 0, persons: 0 }, "": { yes: 0, persons: 0 } };
  guests.forEach(function (g) {
    const side = (g.side === "g" || g.side === "b") ? g.side : "";
    if (g.rsvp === 1) {
      const pax = Math.max(1, Math.min(20, Number(g.pax) || 1));
      yes++; persons += pax; sides[side].yes++; sides[side].persons += pax;
    } else if (g.rsvp === -1) { no++; }
    else { wait++; }
  });
  return { yes: yes, no: no, wait: wait, persons: persons, sides: sides, opens: opens || 0, total: guests.length };
}

async function countOpens(id) {
  const paths = await blobList(ROOT + id + "/o/");
  return paths.filter(function (p) { return /\/[a-z0-9]+\.json$/.test(p); }).length;
}

async function listAll() {
  const paths = await blobList(ROOT + "_all/");
  const ids = paths.filter(function (p) { return /\/[a-z0-9]+\.json$/.test(p); }).slice(0, 500);
  const rows = [];
  for (let i = 0; i < ids.length; i += 20) {
    const chunk = ids.slice(i, i + 20);
    const got = await Promise.all(chunk.map(function (p) { return blobGet(p).catch(function () { return null; }); }));
    got.forEach(function (g) { if (g && g.id) rows.push(g); });
  }
  rows.sort(function (a, b) { return (b.at || 0) - (a.at || 0); });
  return rows;
}

function base(req) {
  const origin = String((req.headers && (req.headers.origin || req.headers.host)) || "").replace(/\/+$/, "");
  return origin ? (origin.indexOf("http") === 0 ? origin : "https://" + origin) : "";
}

module.exports = async function handler(req, res) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Headers", "authorization,content-type");
  res.setHeader("Access-Control-Allow-Methods", "GET,POST,OPTIONS");
  if (req.method === "OPTIONS") return U.send(res, 204, {});

  if (!configured()) return U.send(res, 500, { ok: false, error: "storage_not_configured", build: BUILD, net: NET });

  try {
    if (req.method === "GET") {
      const q = req.query || {};

      if (q.whoami) {
        const auth = String((req.headers && (req.headers.authorization || req.headers.Authorization)) || "");
        const bearer = auth.replace(/^Bearer\s+/i, "").trim();
        const me = await piMe(bearer);
        return U.send(res, 200, {
          ok: true, build: BUILD, step: me.step, status: me.status,
          username: me.username || "", expected: ownerUser(), detail: me.detail || "",
          token_len: bearer.length, owner: !!(me.ok && String(me.username || "").toLowerCase() === ownerUser()),
          net: NET
        });
      }

      if (q.admin) {
        const auth = String((req.headers && (req.headers.authorization || req.headers.Authorization)) || "");
        const bearer = auth.replace(/^Bearer\s+/i, "").trim();
        if (!bearer) return U.send(res, 401, { ok: false, error: "not_signed_in", step: "no_token", build: BUILD });
        const me = await piMe(bearer);
        if (!me.ok) return U.send(res, 401, { ok: false, error: "bad_token", step: me.step, status: me.status, detail: me.detail, build: BUILD });
        if (String(me.username || "").toLowerCase() !== ownerUser()) {
          return U.send(res, 403, { ok: false, error: "not_owner", step: "username_mismatch", username: me.username, expected: ownerUser(), build: BUILD });
        }
        const rows = await listAll();
        const withCounts = [];
        for (let i = 0; i < rows.length; i++) {
          const r = rows[i];
          let c = null;
          try { c = counts(await loadGuests(r.id), 0); } catch (e) { c = null; }
          withCounts.push(Object.assign({}, r, { counts: c }));
        }
        return U.send(res, 200, { ok: true, build: BUILD, net: NET, list: withCounts });
      }

      if (q.mine) {
        const raw = U.str(q.mine, 80);
        if (raw === "1") {
          const auth = String((req.headers && (req.headers.authorization || req.headers.Authorization)) || "");
          const bearer = auth.replace(/^Bearer\s+/i, "").trim();
          const me = bearer ? await piMe(bearer) : null;
          if (!me || !me.ok) return U.send(res, 401, { ok: false, error: "not_signed_in", step: (me && me.step) || "no_token", build: BUILD });
          const who = String(me.username || "").toLowerCase();
          const all1 = await listAll();
          const mine1 = all1.filter(function (x) { return String(x.by || "").toLowerCase() === who; });
          const out1 = [];
          for (let i = 0; i < mine1.length; i++) {
            const r = mine1[i];
            let c = null;
            try { c = counts(await loadGuests(r.id), 0); } catch (e) { c = null; }
            out1.push(Object.assign({}, r, { counts: c }));
          }
          return U.send(res, 200, { ok: true, build: BUILD, user: me.username, list: out1 });
        }
        const key = U.str(raw, 80);
        if (!key) return U.send(res, 400, { ok: false, error: "missing_key", build: BUILD });
        const h = sha(key).slice(0, 24);
        const all = await listAll();
        const mine = all.filter(function (x) { return x.o === h; });
        return U.send(res, 200, { ok: true, build: BUILD, list: mine });
      }

      const id = U.str(q.manage || q.d || q.id, 40);
      if (!id) return U.send(res, 400, { ok: false, error: "missing_id", build: BUILD });
      if (!/^[a-z0-9]{4,40}$/.test(id)) return U.send(res, 400, { ok: false, error: "bad_id", build: BUILD });
      const meta = await blobGet(ROOT + id + "/m.json");
      if (!meta) return U.send(res, 404, { ok: false, error: "not_found", build: BUILD });

      if (q.manage) {
        const mk = U.str(q.k, 60);
        let allowed = !!(mk && sha(mk).slice(0, 32) === meta.mk);
        if (!allowed) {
          const a2 = String((req.headers && (req.headers.authorization || req.headers.Authorization)) || "");
          const b2 = a2.replace(/^Bearer\s+/i, "").trim();
          if (b2) {
            const me2 = await piMe(b2);
            if (me2 && me2.ok && meta.by && String(meta.by).toLowerCase() === String(me2.username || "").toLowerCase()) allowed = true;
          }
        }
        if (!allowed && q.admin) {
          const auth = String((req.headers && (req.headers.authorization || req.headers.Authorization)) || "");
          const bearer = auth.replace(/^Bearer\s+/i, "").trim();
          const me = bearer ? await piMe(bearer) : null;
          allowed = !!(me && me.ok && String(me.username || "").toLowerCase() === ownerUser());
        }
        if (!allowed) return U.send(res, 403, { ok: false, error: "bad_key", build: BUILD });
        const guests = await loadGuests(id);
        return U.send(res, 200, {
          ok: true, build: BUILD, cap: freeCap(),
          inv: { id: meta.id, data: meta.data, at: meta.at, pub: meta.pub, mode: meta.mode || "all", capG: meta.capG || 0, capB: meta.capB || 0, want: meta.want || "", price: meta.price || "", state: meta.state || "" },
          guests: guests.map(function (g) { return { gid: g.gid, n: g.n, ph: g.ph || "", side: g.side || "", rsvp: g.rsvp, pax: g.pax || 1, meal: g.meal || "", at: g.at, upd: g.upd || g.at }; }),
          counts: counts(guests, await countOpens(id))
        });
      }

      if (meta.pub === 0) return U.send(res, 410, { ok: false, error: "unpublished", build: BUILD });
      const guests = await loadGuests(id);
      return U.send(res, 200, {
        ok: true, build: BUILD,
        inv: { id: meta.id, data: meta.data, at: meta.at },
        counts: counts(guests, 0)
      });
    }

    if (req.method !== "POST") return U.send(res, 405, { ok: false, error: "method_not_allowed", build: BUILD });

    const body = U.readBody(req);
    const action = U.str(body.action, 20) || "create";

    if (action === "create") {
      const data = clean(body.data || {});
      if (!data.n) return U.send(res, 400, { ok: false, error: "missing_names", build: BUILD });
      if (!data.p) return U.send(res, 400, { ok: false, error: "missing_place", build: BUILD });

      const id = rid(10);
      const mk = rid(20);
      const ownerKey = U.str(body.owner, 80);
      const mode = body.mode === "split" ? "split" : "all";
      const capG = Math.max(0, Math.min(freeCap(), Number(body.capG) || 0));
      const capB = Math.max(0, Math.min(freeCap(), Number(body.capB) || 0));
      if (mode === "split" && (capG + capB) < 1) {
        return U.send(res, 400, { ok: false, error: "missing_split", build: BUILD });
      }
      const meta = {
        v: 3, id: id, data: data, mk: sha(mk).slice(0, 32),
        o: ownerKey ? sha(ownerKey).slice(0, 24) : "",
        at: Date.now(), paid: null, pub: 1,
        by: U.str(body.by, 40), price: null, state: "new",
        mode: mode, capG: mode === "split" ? capG : 0, capB: mode === "split" ? capB : 0,
        want: mode === "split" ? (capG + capB) : (U.str(body.want, 6) || "")
      };
      await blobPut(ROOT + id + "/m.json", JSON.stringify(meta));
      await blobPut(ROOT + "_all/" + id + ".json", JSON.stringify({
        id: id, n: data.n, t: data.t, d: data.d, o: meta.o, at: meta.at, paid: null,
        by: meta.by, price: null, state: "new", mode: mode
      }));
      const b = base(req);
      const links = mode === "split"
        ? { g: b + "/#i/" + id + "/g", b: b + "/#i/" + id + "/b" }
        : { all: b + "/#i/" + id };
      return U.send(res, 200, {
        ok: true, build: BUILD, id: id, mk: mk, cap: freeCap(),
        mode: mode, capG: meta.capG, capB: meta.capB, want: meta.want || "", links: links
      });
    }

    if (action === "admin-set") {
      const auth = String((req.headers && (req.headers.authorization || req.headers.Authorization)) || "");
      const bearer = auth.replace(/^Bearer\s+/i, "").trim();
      const me = bearer ? await piMe(bearer) : null;
      if (!me || !me.ok) return U.send(res, 401, { ok: false, error: "bad_token", step: (me && me.step) || "no_token", status: (me && me.status) || 0, detail: (me && me.detail) || "", build: BUILD });
      if (String(me.username || "").toLowerCase() !== ownerUser()) return U.send(res, 403, { ok: false, error: "not_owner", step: "username_mismatch", username: me.username, expected: ownerUser(), build: BUILD });
      const aid = U.str(body.id, 40);
      if (!/^[a-z0-9]{4,40}$/.test(aid)) return U.send(res, 400, { ok: false, error: "bad_id", build: BUILD });
      const m = await blobGet(ROOT + aid + "/m.json");
      if (!m) return U.send(res, 404, { ok: false, error: "not_found", build: BUILD });
      if (body.price !== undefined) m.price = U.str(body.price, 20) || null;
      if (body.state) m.state = U.str(body.state, 16);
      await blobPut(ROOT + aid + "/m.json", JSON.stringify(m));
      const ix = await blobGet(ROOT + "_all/" + aid + ".json");
      if (ix) { ix.price = m.price; ix.state = m.state; await blobPut(ROOT + "_all/" + aid + ".json", JSON.stringify(ix)); }
      return U.send(res, 200, { ok: true, build: BUILD, id: aid, price: m.price, state: m.state });
    }

    const id = U.str(body.id, 40);
    if (!/^[a-z0-9]{4,40}$/.test(id)) return U.send(res, 400, { ok: false, error: "bad_id", build: BUILD });
    const meta = await blobGet(ROOT + id + "/m.json");
    if (!meta) return U.send(res, 404, { ok: false, error: "not_found", build: BUILD });

    if (action === "open") {
      const side = (body.side === "g" || body.side === "b") ? body.side : "";
      await blobPut(ROOT + id + "/o/" + rid(10) + ".json", JSON.stringify({ side: side, at: Date.now() }));
      return U.send(res, 200, { ok: true, build: BUILD });
    }

    const mk = U.str(body.mk, 60);
    const keyOk = !!(mk && sha(mk).slice(0, 32) === meta.mk);

    if (action === "set") {
      if (!keyOk) return U.send(res, 403, { ok: false, error: "bad_key", build: BUILD });
      meta.pub = body.published ? 1 : 0;
      await blobPut(ROOT + id + "/m.json", JSON.stringify(meta));
      return U.send(res, 200, { ok: true, build: BUILD, id: id, published: !!meta.pub });
    }

    if (action === "guests") {
      if (!keyOk) return U.send(res, 403, { ok: false, error: "bad_key", build: BUILD });
      const list = Array.isArray(body.list) ? body.list.slice(0, 300) : [];
      const existing = await loadGuests(id);
      const have = {};
      existing.forEach(function (g) { have[g.gid] = true; });
      let added = 0, count = existing.length;
      for (let i = 0; i < list.length; i++) {
        const n = U.str(list[i] && list[i].n, 60);
        if (!n) continue;
        const gid = guestId(id, n);
        if (have[gid]) continue;
        if (count >= freeCap()) break;
        const rec = {
          gid: gid, n: n, ph: U.str(list[i] && list[i].ph, 24), side: (list[i] && list[i].side) === "b" ? "b" : (list[i] && list[i].side === "g" ? "g" : ""),
          rsvp: 0, pax: 1, at: Date.now(), upd: Date.now()
        };
        await blobPut(ROOT + id + "/g/" + gid + ".json", JSON.stringify(rec));
        have[gid] = true; added++; count++;
      }
      return U.send(res, 200, { ok: true, build: BUILD, added: added, count: count, cap: freeCap() });
    }

    if (action === "rsvp") {
      const name = U.str(body.name, 60);
      if (!name) return U.send(res, 400, { ok: false, error: "missing_name", build: BUILD });
      const side = (body.side === "g" || body.side === "b") ? body.side : "";
      const coming = body.coming === false || body.coming === 0 || body.coming === "0" ? -1 : 1;
      const pax = Math.max(1, Math.min(20, Number(body.pax) || 1));
      const gid = guestId(id, name);
      const prev = await blobGet(ROOT + id + "/g/" + gid + ".json");
      if (!prev && meta.mode === "split" && coming === 1 && side) {
        const all0 = await loadGuests(id);
        let used = 0;
        all0.forEach(function (x) {
          if ((x.side || "") === side && x.rsvp === 1) used += Math.max(1, Math.min(20, Number(x.pax) || 1));
        });
        const limit = side === "g" ? (meta.capG || 0) : (meta.capB || 0);
        if (limit && used + pax > limit) {
          return U.send(res, 409, { ok: false, error: "side_full", side: side, limit: limit, used: used, build: BUILD });
        }
      }
      if (!prev) {
        const existing = await loadGuests(id);
        /* الحد المجاني في مكان واحد: FREE_CAP (٥٠ دلوقتي، ويرتفع لـ ٤٠٠ لما الخدمة تتسعّر). */
        if (existing.length >= freeCap()) {
          return U.send(res, 409, { ok: false, error: "cap_reached", cap: freeCap(), build: BUILD });
        }
      }
      const rec = {
        gid: gid, n: name, ph: U.str(body.ph, 24) || (prev && prev.ph) || "",
        side: side || (prev && prev.side) || "",
        rsvp: coming, pax: coming === 1 ? pax : 0,
        meal: U.str(body.meal, 20) || (prev && prev.meal) || "",
        at: (prev && prev.at) || Date.now(), upd: Date.now()
      };
      await blobPut(ROOT + id + "/g/" + gid + ".json", JSON.stringify(rec));
      const all = await loadGuests(id);
      return U.send(res, 200, { ok: true, build: BUILD, guest: { gid: gid, n: rec.n, rsvp: rec.rsvp, pax: rec.pax }, counts: counts(all, 0), cap: freeCap(), left: Math.max(0, freeCap() - all.length) });
    }

    return U.send(res, 400, { ok: false, error: "bad_action", build: BUILD });
  } catch (e) {
    const m = String((e && e.message) || e);
    return U.send(res, 502, { ok: false, error: "server_error", message: m.slice(0, 200), build: BUILD });
  }
};

module.exports.BUILD = BUILD;
