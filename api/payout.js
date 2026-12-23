/* ATI — دفعات تجريبية من التطبيق للمستخدم (A2U).

   TestNet بس، ومفيش أي طريقة يبعت مين نت من هنا:
   1) الشبكة بتيجي من PI_NETWORK، ولو مش متحددة بنفترض testnet
   2) لو PI_NETWORK أي حاجة تانية غير testnet، البوابة بترفض من غير ما تعمل حاجة
   3) الهوست بتاع مشروع المين نت مرفوض كمان
   4) بعد إنشاء الدفعة، لو Pi رجّعت الشبكة مش "Pi Testnet" بنلغي الدفعة فورًا قبل أي توقيع

   المالك بس اللي يقدر يستخدمها: التوكن بيتأكد من سيرفر Pi نفسه (GET /v2/me)،
   ومفيش أي حاجة جاية من المتصفح بتقول مين المستخدم.
   الـ seed بيتقري من البيئة وعمره ما بيرجع في أي رد ولا بيتكتب في أي لوج.

   GET  /api/payout?action=info   جاهزية الإعداد + عنوان المحفظة + الرصيد (من غير أي دفع)
   POST /api/payout  {uid, amount}  ينشئ الدفعة، يوقعها، يبعت المعاملة، يكملها، ويرجّع الـ txid

   الهيدرز المقبولة للمالك:
     Authorization: Bearer <Pi access token>   (الطريقة الأساسية)
     x-payout-key: <PAYOUT_KEY>                (لو المتغير متظبط، للاستدعاء من الطرفية) */

const U = require("./_util");

const BUILD = "ati-payout-2026-12-23";
const MAX_AMOUNT = 100;
const TESTNET_NAME = "Pi Testnet";
const MAINNET_HOST = /mainnet/i;
const PI_BASE = "https://api.minepi.com/v2";

/* بنسمح للاختبارات تحط عميل Pi وهمي */
let piFactory = null;
function setPiFactory(fn) { piFactory = fn; }

/* المفاتيح بتيجي من البيئة، وبنشيل أي حرف مش ASCII
   (لصق المفتاح من كيبورد عربي بيدخّل حروف مخفية بتخلي Pi ترفضه). */
function asciiOnly(v) {
  return String(v == null ? "" : v).replace(/[^\x20-\x7E]/g, "").trim();
}

function keyValue() {
  return asciiOnly(process.env.PI_SECRET_KEY || process.env.PI_API_KEY || "");
}

function seedValue() {
  return asciiOnly(process.env.PI_WALLET_SEED || process.env.PIWALLETSEED || "");
}

function networkValue() {
  const v = asciiOnly(process.env.PI_NETWORK).toLowerCase();
  return v || "testnet";
}

function ownerName() {
  return asciiOnly(process.env.PI_OWNER_USERNAME || process.env.OWNER_USERNAME || "saaid1984").toLowerCase();
}

function envProblem() {
  if (networkValue() !== "testnet") {
    return { ok: false, error: "not_testnet_project", detail: "PI_NETWORK must be testnet (or unset)" };
  }
  if (!keyValue()) return { ok: false, error: "pi_key_missing", detail: "PI_SECRET_KEY is not set" };
  if (!seedValue()) return { ok: false, error: "wallet_seed_missing", detail: "PI_WALLET_SEED is not set" };
  return { ok: true };
}

function hostOf(req) {
  const h = (req && req.headers) || {};
  return String(h.host || h["x-forwarded-host"] || "").toLowerCase().split(",")[0].trim();
}

function guard(req) {
  const env = envProblem();
  if (!env.ok) return env;
  const host = hostOf(req);
  if (host && MAINNET_HOST.test(host)) {
    return { ok: false, error: "mainnet_blocked", detail: "this endpoint only runs on the testnet project", host: host };
  }
  return { ok: true, host: host };
}

/* pi-backend 0.1.3 بتصدّر dist/index.js بـ exports.default بس،
   فـ require بيرجّع {default: PiNetwork} مش الكلاس نفسه. بنقبل الشكلين
   عشان الملف يشتغل سواء الحزمة اتحمّلت كده أو كده. */
function pickPiCtor(m) {
  if (typeof m === "function") return m;
  if (m && typeof m.default === "function") return m.default;
  if (m && typeof m.PiNetwork === "function") return m.PiNetwork;
  return null;
}

function pickStellar(m) {
  if (m && m.Keypair) return m;
  if (m && m.default && m.default.Keypair) return m.default;
  return m;
}

/* ===== تسجيل نداءات Pi =====
   بنلف axios.create قبل ما pi-backend يشتغل، فكل نداء لـ Pi بيتسجل:
   الطريقة، المسار، حالة الرد، جسم الرد، والجسم اللي اتبعت (uid مقصوص).
   المفتاح والـ seed بيتشالوا من أي نص قبل ما يتسجل أو يترجع. */
let lastPiCall = null;

function scrubText(v) {
  var t = String(v == null ? "" : v);
  var k = keyValue(), sd = seedValue();
  if (k) t = t.split(k).join("[redacted-key]");
  if (sd) t = t.split(sd).join("[redacted-seed]");
  return t;
}

function clip(v, max) { return scrubText(v).slice(0, max || 300); }

function sentBody(cfg) {
  try {
    var d = cfg && cfg.data;
    if (!d) return "";
    var o = typeof d === "string" ? JSON.parse(d) : d;
    var j = JSON.parse(JSON.stringify(o));
    if (j && j.payment && typeof j.payment.uid === "string") {
      j.payment.uid = j.payment.uid.slice(0, 8) + "…";
    }
    return clip(JSON.stringify(j), 400);
  } catch (e) { return ""; }
}

function instrumentAxios() {
  try {
    var axios = require("axios");
    if (!axios || axios.__atiInstrumented) return;
    var orig = axios.create.bind(axios);
    axios.create = function (cfg) {
      var c = orig(cfg);
      try {
        c.interceptors.response.use(
          function (r) {
            var rec = {
              ok: true,
              method: String((r.config && r.config.method) || "").toUpperCase(),
              url: String((r.config && r.config.url) || ""),
              status: r.status,
              sent: sentBody(r.config),
              body: clip(JSON.stringify(r.data))
            };
            lastPiCall = rec;
            try { console.log("[pi] " + JSON.stringify(rec)); } catch (e) {}
            return r;
          },
          function (err) {
            var cfg2 = (err && err.config) || {};
            var res = err && err.response;
            var rec = {
              ok: false,
              method: String(cfg2.method || "").toUpperCase(),
              url: String(cfg2.url || ""),
              status: res ? res.status : 0,
              sent: sentBody(cfg2),
              body: clip(res ? JSON.stringify(res.data) : (err && err.message))
            };
            lastPiCall = rec;
            try { console.log("[pi] " + JSON.stringify(rec)); } catch (e) {}
            return Promise.reject(err);
          }
        );
      } catch (e) {}
      return c;
    };
    axios.__atiInstrumented = true;
  } catch (e) {}
}

function defaultPi() {

  instrumentAxios();
  const PiNetwork = pickPiCtor(require("pi-backend"));
  if (!PiNetwork) throw new Error("pi_backend_unavailable");
  const StellarSdk = pickStellar(require("stellar-sdk"));
  if (!StellarSdk || !StellarSdk.Keypair) throw new Error("stellar_sdk_unavailable");
  const pi = new PiNetwork(keyValue(), seedValue());
  return { pi: pi, StellarSdk: StellarSdk };
}

function getPi() {
  if (piFactory) return piFactory();
  return defaultPi();
}

function safeMsg(e) {
  /* من غير أي تفاصيل ممكن تحتوي على الـ seed */
  const m = String((e && e.message) || e || "");
  if (/^S[A-Z0-9]{55}$/.test(m)) return "sdk_error";
  return m.replace(/S[A-Z0-9]{55}/g, "[seed]").slice(0, 200);
}

/* ---------- مين اللي بيكلم ---------- */

function tokenFrom(req) {
  const h = (req && req.headers) || {};
  const raw = h.authorization || h.Authorization || "";
  const m = /^Bearer\s+(.+)$/i.exec(String(raw).trim());
  return m ? m[1].trim() : "";
}

async function piMe(token) {
  if (!token) return null;
  const r = await fetch(PI_BASE + "/me", { headers: { Authorization: "Bearer " + token } });
  if (!r || !r.ok) return null;
  let j = null;
  try { j = await r.json(); } catch (e) { return null; }
  if (!j || !j.uid) return null;
  return { uid: String(j.uid), username: j.username ? String(j.username) : "" };
}

function timingSafeEq(a, b) {
  const A = Buffer.from(String(a)), B = Buffer.from(String(b));
  if (A.length !== B.length) return false;
  try { return require("crypto").timingSafeEqual(A, B); } catch (e) { return false; }
}

async function whoami(req) {
  const token = tokenFrom(req);
  if (!token) return null;
  try { return await piMe(token); } catch (e) { return null; }
}

/* المالك: يا توكن Pi متأكد من سيرفر Pi واسمه هو اسم المالك،
   يا إما مفتاح PAYOUT_KEY متظبط في البيئة والهيدر بيطابقه. */
async function ownerCheck(req) {
  const keyHeader = String(((req && req.headers) || {})["x-payout-key"] || "").trim();
  const envKey = asciiOnly(process.env.PAYOUT_KEY);
  if (envKey && keyHeader && timingSafeEq(keyHeader, envKey)) {
    return { ok: true, via: "payout_key", username: ownerName() };
  }
  const user = await whoami(req);
  if (!user) return { ok: false, code: 401, error: "not_signed_in" };
  if (!user.username || String(user.username).trim().toLowerCase() !== ownerName()) {
    return { ok: false, code: 403, error: "not_owner", username: user.username || "" };
  }
  return { ok: true, via: "pi_token", username: user.username, uid: user.uid };
}

/* ---------- المحفظة ---------- */

async function walletInfo(pi, StellarSdk) {
  const seed = seedValue();
  if (!seed) return { ok: false, error: "wallet_seed_missing" };
  let publicKey = "";
  try { publicKey = StellarSdk.Keypair.fromSecret(seed).publicKey(); } catch (e) { return { ok: false, error: "bad_wallet_seed" }; }
  try {
    const horizon = pi.getHorizonClient(TESTNET_NAME);
    const acct = await horizon.loadAccount(publicKey);
    const native = (acct.balances || []).filter(function (b) { return b.asset_type === "native"; })[0];
    return { ok: true, publicKey: publicKey, balance: native ? U.round2(native.balance) : 0 };
  } catch (e) {
    return { ok: true, publicKey: publicKey, balance: 0, warning: "wallet_not_funded_or_unreachable" };
  }
}

function badUid(uid) {
  return !/^[A-Za-z0-9_-]{8,64}$/.test(uid);
}

/* ---------- القلب: إرسال دفعة A2U واحدة ----------
   كل حاجة بتبعت فلوس بتعدي من هنا: api/payout.js و api/claim.js.
   مصدر واحد لتعامل الـ seed، ومفيش أي مكان بيرجّع الـ seed ولا بيكتبه في لوج. */
/* فحص قراءة فقط للمفتاح: بنسأل Pi عن دفعة مش موجودة.
   404 معناها المفتاح مقبول، 401 معناها مرفوض. مفيش أي دفعة بتتعمل،
   والمفتاح عمره ما بيرجع في الرد - الحالة بس. */
async function keyProbe() {
  try {
    const key = keyValue();
    if (!key) return { ok: false, status: 0, error: "pi_key_missing" };
    const hdr = { Authorization: "Key " + key };
    const r = await fetch(PI_BASE + "/payments/ati-keycheck-" + Date.now(), { headers: hdr });
    /* فحص تاني قراءة فقط: قايمة دفعات A2U الناقصة. لو المفتاح مش مسموح له
       بدفعات السيرفر، Pi بترد 401 هنا. مفيش أي دفعة بتتعمل. */
    const r2 = await fetch(PI_BASE + "/payments/incomplete_server_payments", { headers: hdr });
    let list = null;
    try { list = await r2.json(); } catch (e) {}
    let count = null;
    if (Array.isArray(list)) count = list.length;
    else if (list && Array.isArray(list.payments)) count = list.payments.length;
    return { ok: r.status !== 401, status: r.status, a2u: { status: r2.status, count: count } };
  } catch (e) {
    return { ok: false, status: 0, error: safeMsg(e) };
  }
}

/* فحص إنشاء دفعة بجسم فاضي بالظبط: مفيش uid ولا مبلغ ولا metadata،
   فمستحيل تتكوّن دفعة. الغرض بس نشوف Pi بترد 400 (المفتاح مسموح)
   ولا 401 (الإنشاء نفسه مرفوض). المفتاح عمره ما بيرجع في الرد. */
async function createProbe() {
  try {
    const key = keyValue();
    if (!key) return { ok: false, status: 0, error: "pi_key_missing" };
    const r = await fetch(PI_BASE + "/payments", {
      method: "POST",
      headers: { Authorization: "Key " + key, "Content-Type": "application/json" },
      body: "{}"
    });
    const raw = await r.text();
    let parsed = null;
    try { parsed = JSON.parse(raw); } catch (e) {}
    return { ok: r.status >= 200 && r.status < 300, status: r.status, body: String(parsed ? JSON.stringify(parsed) : raw).slice(0, 400) };
  } catch (e) {
    return { ok: false, status: 0, error: safeMsg(e) };
  }
}

async function sendTestPayout(o) {
  const uid = String((o && o.uid) || "");
  const amount = U.round2(o && o.amount);
  const memo = String((o && o.memo) || "ATI test payout");
  const metadata = (o && o.metadata) || { app: "ati", kind: "test_payout" };
  const steps = [];

  let client = null;
  try {
    client = getPi();
  } catch (e) {
    return { code: 500, body: { ok: false, error: "sdk_unavailable", message: safeMsg(e), build: BUILD, steps: steps, pi: lastPiCall } };
  }
  const pi = client.pi, StellarSdk = client.StellarSdk;

  lastPiCall = null;
  try { console.log("[payout] start amount=" + amount + " uid=" + String(uid).slice(0, 8) + "..."); } catch (e) {}
  let paymentId = "";
  let txid = "";
  let net = "";
  try {
    /* 1) إنشاء الدفعة عند Pi (لسه مفيش أي معاملة على الشبكة) */
    paymentId = await pi.createPayment({ amount: amount, memo: memo, metadata: metadata, uid: uid });
    steps.push({ step: "create", ok: true, paymentId: paymentId });

    /* 2) تأكيد الشبكة قبل أي توقيع أو إرسال */
    const dto = await pi.getPayment(paymentId);
    net = String((dto && dto.network) || "");
    if (net !== TESTNET_NAME) {
      try { await pi.cancelPayment(paymentId); } catch (e) {}
      steps.push({ step: "network", ok: false, network: net });
      return { code: 403, body: { ok: false, error: "not_testnet_payment", network: net, paymentId: paymentId, build: BUILD, steps: steps } };
    }
    steps.push({ step: "network", ok: true, network: net });

    /* 3) رصيد المحفظة قبل الإرسال */
    const wallet = await walletInfo(pi, StellarSdk);
    const balance = wallet.ok ? Number(wallet.balance) : 0;
    if (!(balance >= amount)) {
      try { await pi.cancelPayment(paymentId); } catch (e) {}
      steps.push({ step: "balance", ok: false, balance: balance, needed: amount });
      return { code: 409, body: { ok: false, error: "insufficient_balance", balance: balance, needed: amount, wallet: wallet.publicKey || "", build: BUILD, steps: steps } };
    }
    steps.push({ step: "balance", ok: true, balance: balance });

    /* 4) توقيع وإرسال المعاملة */
    txid = await pi.submitPayment(paymentId);
    steps.push({ step: "submit", ok: true, txid: txid });

    /* 5) إكمال الدفعة */
    await pi.completePayment(paymentId, txid);
    steps.push({ step: "complete", ok: true });

    /* 6) قراءة أخيرة للتأكيد */
    const fin = await pi.getPayment(paymentId);
    const verified = !!(fin && fin.transaction && fin.transaction.verified);
    steps.push({ step: "verify", ok: verified, verified: verified });

    return { code: 200, body: { ok: verified, verified: verified, paymentId: paymentId, txid: txid, amount: amount, uid: uid, network: net, build: BUILD, steps: steps } };
  } catch (e) {
    const msg = safeMsg(e);
    if (paymentId) { try { await pi.cancelPayment(paymentId); } catch (e2) {} }
    steps.push({ step: "error", ok: false, message: msg });
    return { code: 502, body: { ok: false, error: "payout_failed", message: msg, paymentId: paymentId, txid: txid, build: BUILD, steps: steps } };
  }
}

module.exports = async function handler(req, res) {  const g = guard(req);
  if (!g.ok) return U.send(res, 403, Object.assign({ build: BUILD }, g));

  const who = await ownerCheck(req);
  if (!who.ok) return U.send(res, who.code, { ok: false, error: who.error, build: BUILD });

  if (req.method === "GET") {
    const q = req.query || {};
    if (q.action === "info" || q.action === "list") {
      let wallet = { ok: false };
      try {
        const c = getPi();
        wallet = await walletInfo(c.pi, c.StellarSdk);
      } catch (e) {
        wallet = { ok: false, error: safeMsg(e) };
      }
      const out = {
        ok: true, build: BUILD, testnet: true, network: networkValue(),
        owner: ownerName(), by: who.via, wallet: wallet,
        limits: { maxAmount: MAX_AMOUNT }
      };
      if (q.probe === "1") out.pi = await keyProbe();
      if (q.probe === "create") out.piCreate = await createProbe();
      return U.send(res, 200, out);
    }
    return U.send(res, 400, { ok: false, error: "bad_request", build: BUILD });
  }

  if (req.method !== "POST") return U.send(res, 405, { ok: false, error: "method_not_allowed", build: BUILD });

  const body = U.readBody(req);
  const uid = U.str(body.uid, 80);
  const amount = U.round2(body.amount);
  if (!uid) return U.send(res, 400, { ok: false, error: "missing_uid", build: BUILD });
  if (badUid(uid)) return U.send(res, 400, { ok: false, error: "bad_uid", build: BUILD });
  if (!(amount > 0) || amount > MAX_AMOUNT) return U.send(res, 400, { ok: false, error: "bad_amount", maxAmount: MAX_AMOUNT, build: BUILD });

  const out = await sendTestPayout({
    uid: uid, amount: amount, memo: "ATI test payout",
    metadata: { app: "ati", kind: "test_payout", by: who.username || "owner" }
  });
  return U.send(res, out.code, out.body);
};

module.exports.__setPiFactory = setPiFactory;
module.exports.BUILD = BUILD;
module.exports.__internal = {
  sendTestPayout: sendTestPayout,
  walletInfo: walletInfo,
  guard: guard,
  networkValue: networkValue,
  keyValue: keyValue,
  seedValue: seedValue,
  ownerName: ownerName,
  piMe: piMe,
  tokenFrom: tokenFrom,
  safeMsg: safeMsg,
  pickPiCtor: pickPiCtor,
  pickStellar: pickStellar,
  TESTNET_NAME: TESTNET_NAME,
  MAX_AMOUNT: MAX_AMOUNT
};
