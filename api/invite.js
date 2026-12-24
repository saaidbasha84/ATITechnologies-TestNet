/* ATI — الدعوات: التوقيع والتحقق من غير أي قاعدة بيانات.

   الفكرة: بيانات الدعوة نفسها بتتحوّل نص مضغوط ومتشفر ومتوقّع، وبتتحط في اللينك.
   يعني اللينك هو الدعوة، ومفيش أي تخزين على السيرفر.

   POST /api/invite  {data:{...}, paymentId}
     بيتأكد من الدفع عند Pi (مدفوع ومتحقق منه)، وبعدها بيرجّع {token, url}
   GET  /api/invite?d=<token>
     بيتأكد من التوقيع وبيرجّع البيانات {ok, data}

   المفتاح السري: INVITE_SECRET، ولو مش موجود بنستخدم PI_API_KEY. */

const crypto = require("crypto");
const U = require("./_util");

const PRICE_PI = (function () {   /* سعر الدعوة بالـ Pi، من متغير البيئة INVITE_PRICE_PI */
  const raw = String(process.env.INVITE_PRICE_PI == null ? "" : process.env.INVITE_PRICE_PI).trim();
  if (!raw) return null;
  const n = Number(raw);
  return isFinite(n) && n > 0 ? n : null;
})();
const MAX_TOKEN = 4000;           /* أقصى طول للينك */
const FIELDS = { t: 40, n: 80, d: 20, h: 12, p: 120, m: 220, c: 12 };

function secret() {
  /* INVITE_SECRET لو متظبط، وإلا مفتاح التطبيق نفسه (PI_SECRET_KEY أو PI_API_KEY) */
  return U.asciiOnly(process.env.INVITE_SECRET) || U.piKey();
}

function b64url(buf) {
  return Buffer.from(buf).toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function unb64url(s) {
  const t = String(s).replace(/-/g, "+").replace(/_/g, "/");
  return Buffer.from(t + "===".slice((t.length + 3) % 4), "base64");
}

function sign(payloadB64) {
  return b64url(crypto.createHmac("sha256", secret()).update(payloadB64).digest());
}

function clean(src) {
  const out = {};
  Object.keys(FIELDS).forEach(function (k) {
    out[k] = U.str(src && src[k], FIELDS[k]);
  });
  if (!out.t) out.t = "مناسبة";
  if (!out.n) out.n = "";
  if (!out.c) out.c = "gold";
  return out;
}

module.exports = async function handler(req, res) {
  if (!secret()) return U.send(res, 500, { ok: false, error: "invite_secret_missing" });

  if (req.method === "GET") {
    const q = req.query || {};
    const token = U.str(q.d || q.token, MAX_TOKEN);
    if (!token) return U.send(res, 400, { ok: false, error: "missing_token" });
    const parts = token.split(".");
    if (parts.length !== 2) return U.send(res, 400, { ok: false, error: "bad_token" });
    const good = sign(parts[0]);
    const a = Buffer.from(good), b = Buffer.from(parts[1]);
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
      return U.send(res, 403, { ok: false, error: "bad_signature" });
    }
    let data = null;
    try { data = JSON.parse(unb64url(parts[0]).toString("utf8")); } catch (e) { return U.send(res, 400, { ok: false, error: "bad_payload" }); }
    return U.send(res, 200, { ok: true, data: clean(data) });
  }

  if (req.method !== "POST") return U.send(res, 405, { ok: false, error: "method_not_allowed" });
  if (PRICE_PI == null) return U.send(res, 409, { ok: false, error: "price_not_set" });

  const body = U.readBody(req);
  const paymentId = U.str(body.paymentId, 80);
  if (!paymentId) return U.send(res, 400, { ok: false, error: "missing_paymentId" });
  const data = clean(body.data || {});

  try {
    const p = await U.piGet("/v2/payments/" + encodeURIComponent(paymentId));
    if (!p || !p.identifier) return U.send(res, 404, { ok: false, error: "payment_not_found" });
    const st = p.status || {};
    const tx = p.transaction || {};
    if (st.cancelled) return U.send(res, 409, { ok: false, error: "payment_cancelled" });
    if (!st.developer_completed) return U.send(res, 409, { ok: false, error: "payment_not_completed" });
    if (!tx.verified) return U.send(res, 409, { ok: false, error: "transaction_not_verified" });
    if (U.round2(p.amount) < PRICE_PI) return U.send(res, 409, { ok: false, error: "amount_too_low", price: PRICE_PI });

    const payload = b64url(Buffer.from(JSON.stringify(data), "utf8"));
    const token = payload + "." + sign(payload);
    const origin = String((req.headers && (req.headers.origin || req.headers.host)) || "").replace(/\/+$/, "");
    const base = origin ? (origin.indexOf("http") === 0 ? origin : "https://" + origin) : "";
    return U.send(res, 200, { ok: true, token: token, url: base + "/#i=" + token, price: PRICE_PI });
  } catch (e) {
    const m = String((e && e.message) || e);
    if (m.indexOf("pi_error:404") === 0) return U.send(res, 404, { ok: false, error: "payment_not_found" });
    return U.send(res, 502, { ok: false, error: "verify_failed", message: m.slice(0, 200) });
  }
};

module.exports.PRICE_PI = PRICE_PI;
