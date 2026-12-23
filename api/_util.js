/* ATI — أدوات مشتركة بين دوال الـ API. ملف بيبدأ بـ _ مش بيتحوّل لدالة على Vercel. */

function send(res, code, obj) {
  res.statusCode = code;
  try {
    res.setHeader("Content-Type", "application/json; charset=utf-8");
    res.setHeader("Cache-Control", "no-store");
  } catch (e) {}
  res.end(JSON.stringify(obj));
}

function str(v, max) {
  if (v == null) return "";
  var s = String(v).replace(/[\u0000-\u001F\u007F]/g, " ").trim();
  if (max && s.length > max) s = s.slice(0, max);
  return s;
}

function round2(n) {
  var x = Number(n);
  if (!isFinite(x)) return 0;
  return Math.round(x * 100) / 100;
}

function readBody(req) {
  var b = req && req.body;
  if (b && typeof b === "object" && !Buffer.isBuffer(b)) return b;
  if (Buffer.isBuffer(b)) { try { return JSON.parse(b.toString("utf8")); } catch (e) { return {}; } }
  if (typeof b === "string") { try { return JSON.parse(b); } catch (e) { return {}; } }
  return {};
}

/* المفتاح بتيجي من البيئة، وبنشيل أي حرف مش ASCII
   (لصق المفتاح من كيبورد عربي بيدخّل حروف مخفية بتخلي Pi ترفضه).
   ATI بيستخدم PI_SECRET_KEY، وبنقبل PI_API_KEY كمان لو المشروع متظبط بيه. */
function asciiOnly(v) {
  return String(v == null ? "" : v).replace(/[^\x20-\x7E]/g, "").trim();
}

function piKey() {
  return asciiOnly(process.env.PI_SECRET_KEY || process.env.PI_API_KEY || "");
}

async function piGet(path) {
  const key = piKey();
  if (!key) throw new Error("pi_key_missing");
  const r = await fetch("https://api.minepi.com" + path, { headers: { Authorization: "Key " + key } });
  let j = null;
  try { j = await r.json(); } catch (e) { throw new Error("pi_bad_response"); }
  if (!r.ok) throw new Error("pi_error:" + ((j && j.error) || r.status));
  return j;
}

async function piPost(path, body) {
  const key = piKey();
  if (!key) throw new Error("pi_key_missing");
  const r = await fetch("https://api.minepi.com" + path, {
    method: "POST",
    headers: { Authorization: "Key " + key, "Content-Type": "application/json" },
    body: JSON.stringify(body || {})
  });
  let j = null;
  try { j = await r.json(); } catch (e) { throw new Error("pi_bad_response"); }
  if (!r.ok) throw new Error("pi_error:" + ((j && j.error) || r.status));
  return j;
}

module.exports = {
  send: send, str: str, round2: round2, readBody: readBody,
  asciiOnly: asciiOnly, piKey: piKey, piGet: piGet, piPost: piPost
};
