/* ATI — إكمال الدفعة بعد ما المعاملة تتأكد على الشبكة. */

const U = require("../_util");

module.exports = async function handler(req, res) {
  if (req.method !== "POST") return U.send(res, 405, { ok: false, error: "method_not_allowed" });
  if (!U.piKey()) return U.send(res, 500, { ok: false, error: "pi_key_missing" });

  const body = U.readBody(req);
  const paymentId = U.str(body.paymentId, 80);
  const txid = U.str(body.txid, 120);
  if (!paymentId) return U.send(res, 400, { ok: false, error: "missing_paymentId" });
  if (!txid) return U.send(res, 400, { ok: false, error: "missing_txid" });

  try {
    const p = await U.piGet("/v2/payments/" + encodeURIComponent(paymentId));
    if (!p || !p.identifier) return U.send(res, 404, { ok: false, error: "payment_not_found" });
    const tx = p.transaction || null;
    if (!tx || tx.txid !== txid || tx.verified !== true) {
      return U.send(res, 409, { ok: false, error: "txid_not_verified" });
    }
    const out = await U.piPost("/v2/payments/" + encodeURIComponent(paymentId) + "/complete", { txid: txid });
    return U.send(res, 200, { ok: true, paymentId: paymentId, txid: txid, status: out && out.status });
  } catch (e) {
    const m = String((e && e.message) || e);
    if (m.indexOf("pi_error:404") === 0) return U.send(res, 404, { ok: false, error: "payment_not_found" });
    return U.send(res, 502, { ok: false, error: "complete_failed", message: m.slice(0, 200) });
  }
};
