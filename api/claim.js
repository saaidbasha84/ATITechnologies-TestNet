/* ATI — «استلم»: أي حد داخل بحساب Pi بياخد 1 Pi تجريبي على التيست نتوورك.

   قواعد الأمان:
   - الـ uid بييجي من توكن Pi بتاع صاحب الطلب نفسه (GET /v2/me). مفيش uid بيتقري
     من جسم الطلب ولا حد بيكتبه. لو الطلب فيه uid مختلف عن صاحب التوكن، بنرفض.
   - المبلغ ثابت 1 Pi على السيرفر، والطلب مش بيقدر يختار.
   - نفس أقفال الشبكة اللي في payout.js: PI_NETWORK لازم testnet أو مش متحدد،
     هوست المين نت مرفوض، والدفعة بتتقري تاني وبتتلغي لو الشبكة مش "Pi Testnet".
   - الإرسال نفسه بيعدي من sendTestPayout في payout.js: مصدر واحد لتعامل الـ seed،
     والـ seed عمره ما بيرجع في رد ولا بيتكتب في لوج.

   POST /api/claim   (Authorization: Bearer <Pi access token>)  -> {ok, txid, ...}
   GET  /api/claim   -> معلومات بسيطة عن الصفحة، من غير أي دفع */

const U = require("./_util");
const payout = require("./payout");

const BUILD = "ati-claim-2026-12-23";
const CLAIM_AMOUNT = 1;
const inr = payout.__internal;

module.exports = async function handler(req, res) {
  const g = inr.guard(req);
  if (!g.ok) return U.send(res, 403, Object.assign({ build: BUILD, claim: CLAIM_AMOUNT }, g));

  if (req.method === "GET") {
    return U.send(res, 200, { ok: true, build: BUILD, claim: CLAIM_AMOUNT, network: inr.networkValue(), testnet: true });
  }
  if (req.method !== "POST") return U.send(res, 405, { ok: false, error: "method_not_allowed", build: BUILD });

  /* مين صاحب الطلب: من توكن Pi نفسه */
  const token = inr.tokenFrom(req);
  if (!token) return U.send(res, 401, { ok: false, error: "not_signed_in", build: BUILD });
  let user = null;
  try { user = await inr.piMe(token); } catch (e) { user = null; }
  if (!user || !user.uid) return U.send(res, 401, { ok: false, error: "not_signed_in", build: BUILD });

  /* لو الطلب بيسمّي uid تاني، بنرفض. الـ uid الصح هو بتاع صاحب التوكن وبس. */
  const body = U.readBody(req);
  const named = U.str(body.uid, 80);
  if (named && named !== user.uid) {
    return U.send(res, 403, { ok: false, error: "uid_mismatch", build: BUILD });
  }

  const out = await inr.sendTestPayout({
    uid: user.uid,
    amount: CLAIM_AMOUNT,
    memo: "ATI claim 1 test Pi",
    metadata: { app: "ati", kind: "claim", username: user.username || "" }
  });

  const payload = Object.assign({}, out.body, {
    build: BUILD,
    claim: CLAIM_AMOUNT,
    to: { uid: user.uid, username: user.username || "" }
  });
  return U.send(res, out.code, payload);
};

module.exports.CLAIM_AMOUNT = CLAIM_AMOUNT;
module.exports.BUILD = BUILD;
