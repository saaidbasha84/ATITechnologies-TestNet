/* ATI v3 — الدعوات: التخزين على Vercel Blob (متجر خاص) من غير أي قاعدة بيانات.

   كل دعوة ليها مجلد: v3/<id>/m.json فيه بياناتها.
   وملف فهرس صغير: v3/_all/<id>.json عشان صفحة المالك تقدر تسرد كل الدعوات من غير ما تفتح كل ملف.

   POST /api/invite {action:"create", data, owner}   -> {ok, id, mk, url}
   POST /api/invite {action:"set", id, mk, published} -> {ok}
   GET  /api/invite?d=<id>                           -> {ok, inv:{id, data, at, pub}}
   GET  /api/invite?mine=<ownerKey>                  -> {ok, list:[...]}
   GET  /api/invite?admin=1   (Authorization: Bearer <Pi access token>) -> {ok, list:[...]}

   المتغيرات: BLOB_READ_WRITE_TOKEN و BLOB_STORE_ID (بيضيفهم Vercel لما المتجر يتوصل بالمشروع)،
   و INVITE_SECRET أو PI_SECRET_KEY للتوقيع، و OWNER_USERNAME (افتراضيًا saaid1984). */

const crypto = require("crypto");
const U = require("./_util");

const BUILD = "ati-invite-v3-2026-12-25";
const API = "https://vercel.com/api/blob";
const API_VERSION = "13";
const FIELDS = { t: 40, n: 80, d: 20, h: 12, p: 120, m: 220, c: 12, s: 12 };
const MAX_LIST = 500;

function token() { return String(process.env.BLOB_READ_WRITE_TOKEN || "").trim(); }
function storeRaw() { return String(process.env.BLOB_STORE_ID || "").trim(); }
function storeBare() { return storeRaw().replace(/^store_/, ""); }
function ownerUser() { return String(process.env.OWNER_USERNAME || "saaid1984").trim().toLowerCase(); }
function secret() { return String(process.env.INVITE_SECRET || "").trim() || U.piKey() || "ati-invite"; }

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

/* ---------- Pi: التأكد إن اللي بيفتح صفحة المالك هو صاحب الحساب ---------- */
async function piMe(bearer) {
  const r = await fetch("https://api.minepi.com/v2/me", { headers: { Authorization: "Bearer " + bearer } });
  if (!r.ok) return null;
  try { const j = await r.json(); return j && j.username ? j : null; } catch (e) { return null; }
}

async function listAll() {
  const paths = await blobList("v3/_all/");
  const ids = paths.filter(function (p) { return /\/[a-z0-9]+\.json$/.test(p); }).slice(0, MAX_LIST);
  const rows = [];
  for (let i = 0; i < ids.length; i += 20) {
    const chunk = ids.slice(i, i + 20);
    const got = await Promise.all(chunk.map(function (p) {
      return blobGet(p).catch(function () { return null; });
    }));
    got.forEach(function (g) { if (g && g.id) rows.push(g); });
  }
  rows.sort(function (a, b) { return (b.at || 0) - (a.at || 0); });
  return rows;
}

module.exports = async function handler(req, res) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Headers", "authorization,content-type");
  res.setHeader("Access-Control-Allow-Methods", "GET,POST,OPTIONS");
  if (req.method === "OPTIONS") return U.send(res, 204, {});

  if (!configured()) return U.send(res, 500, { ok: false, error: "storage_not_configured", build: BUILD });

  try {
    if (req.method === "GET") {
      const q = req.query || {};

      if (q.admin) {
        const auth = String((req.headers && (req.headers.authorization || req.headers.Authorization)) || "");
        const bearer = auth.replace(/^Bearer\s+/i, "").trim();
        if (!bearer) return U.send(res, 401, { ok: false, error: "not_signed_in", build: BUILD });
        const me = await piMe(bearer);
        if (!me) return U.send(res, 401, { ok: false, error: "bad_token", build: BUILD });
        if (String(me.username || "").toLowerCase() !== ownerUser()) {
          return U.send(res, 403, { ok: false, error: "not_owner", build: BUILD });
        }
        return U.send(res, 200, { ok: true, build: BUILD, list: await listAll() });
      }

      if (q.mine) {
        const key = U.str(q.mine, 80);
        if (!key) return U.send(res, 400, { ok: false, error: "missing_key", build: BUILD });
        const h = sha(key).slice(0, 24);
        const all = await listAll();
        const mine = all.filter(function (x) { return x.o === h; });
        return U.send(res, 200, { ok: true, build: BUILD, list: mine });
      }

      const id = U.str(q.d || q.id, 40);
      if (!id) return U.send(res, 400, { ok: false, error: "missing_id", build: BUILD });
      if (!/^[a-z0-9]{4,40}$/.test(id)) return U.send(res, 400, { ok: false, error: "bad_id", build: BUILD });
      const meta = await blobGet("v3/" + id + "/m.json");
      if (!meta) return U.send(res, 404, { ok: false, error: "not_found", build: BUILD });
      if (meta.pub === 0) return U.send(res, 410, { ok: false, error: "unpublished", build: BUILD });
      return U.send(res, 200, { ok: true, build: BUILD, inv: { id: meta.id, data: meta.data, at: meta.at } });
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
      const meta = {
        v: 3, id: id, data: data, mk: sha(mk).slice(0, 32),
        o: ownerKey ? sha(ownerKey).slice(0, 24) : "",
        at: Date.now(), paid: null, pub: 1
      };
      await blobPut("v3/" + id + "/m.json", JSON.stringify(meta));
      await blobPut("v3/_all/" + id + ".json", JSON.stringify({
        id: id, n: data.n, t: data.t, d: data.d, o: meta.o, at: meta.at, paid: null
      }));

      const origin = String((req.headers && (req.headers.origin || req.headers.host)) || "").replace(/\/+$/, "");
      const base = origin ? (origin.indexOf("http") === 0 ? origin : "https://" + origin) : "";
      return U.send(res, 200, { ok: true, build: BUILD, id: id, mk: mk, url: base + "/#i/" + id });
    }

    if (action === "set") {
      const id = U.str(body.id, 40);
      const mk = U.str(body.mk, 60);
      if (!/^[a-z0-9]{4,40}$/.test(id)) return U.send(res, 400, { ok: false, error: "bad_id", build: BUILD });
      const meta = await blobGet("v3/" + id + "/m.json");
      if (!meta) return U.send(res, 404, { ok: false, error: "not_found", build: BUILD });
      if (!mk || sha(mk).slice(0, 32) !== meta.mk) return U.send(res, 403, { ok: false, error: "bad_key", build: BUILD });
      meta.pub = body.published ? 1 : 0;
      await blobPut("v3/" + id + "/m.json", JSON.stringify(meta));
      return U.send(res, 200, { ok: true, build: BUILD, id: id, published: !!meta.pub });
    }

    return U.send(res, 400, { ok: false, error: "bad_action", build: BUILD });
  } catch (e) {
    const m = String((e && e.message) || e);
    return U.send(res, 502, { ok: false, error: "server_error", message: m.slice(0, 200), build: BUILD });
  }
};

module.exports.BUILD = BUILD;
