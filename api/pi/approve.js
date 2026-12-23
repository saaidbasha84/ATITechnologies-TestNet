/* ATI — موافقة السيرفر على دفعة Pi (U2A).
   العميل بيعمل createPayment، وبعدها بينادي هنا بـ paymentId.
   إحنا بنتأكد من Pi نفسها إن الدفعة موجودة وبتاعت التطبيق، وبعدها نوافق. */

const U = require("../_util");

module.exports = async function handler(req, res) {
  if (req.method !== "POST") return U.send(res, 405, { ok: false, error: "method_not_allowed" });
  if (!U.piKey()) return U.send(res, 500, { ok: false, error: "pi_key_missing" });

  const body = U.readBody(req);
  const paymentId = U.str(body.paymentId, 80);
  if (!paymentId) return U.send(res, 400, { ok: false, error: "missing_paymentId" });

  try {
    const p = await U.piGet("/v2/payments/" + encodeURIComponent(paymentId));
    if (!p || !p.identifier) return U.send(res, 404, { ok: false, error: "payment_not_found" });
    if (p.status && p.status.cancelled) return U.send(res, 409, { ok: false, error: "payment_cancelled" });

    const out = await U.piPost("/v2/payments/" + encodeURIComponent(paymentId) + "/approve", {});
    return U.send(res, 200, { ok: true, paymentId: paymentId, amount: out && out.amount, status: out && out.status });
  } catch (e) {
    const m = String((e && e.message) || e);
    if (m.indexOf("pi_error:404") === 0) return U.send(res, 404, { ok: false, error: "payment_not_found" });
    return U.send(res, 502, { ok: false, error: "approve_failed", message: m.slice(0, 200) });
  }
};
