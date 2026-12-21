// Vercel Serverless Function — ATI Technologies
// Route: POST /api/pi/approve
// Env: PI_SECRET_KEY (the Pi app's server API key, set in Vercel — never in the repo)
// Body: { paymentId }
// Nothing in the ATI app calls this yet; it exists so the payment flow can be
// wired later without touching the front end's shape.

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method Not Allowed' });
  }

  const body = typeof req.body === 'string' ? JSON.parse(req.body) : req.body || {};
  const { paymentId } = body;

  if (!paymentId) {
    return res.status(400).json({ error: 'Missing paymentId' });
  }

  // Keys pasted from a phone keyboard can carry invisible right-to-left marks,
  // which break fetch() headers. Strip anything outside printable ASCII.
  const PI_SECRET_KEY = (process.env.PI_SECRET_KEY || '').replace(/[^\x20-\x7E]/g, '').trim();
  if (!PI_SECRET_KEY) {
    return res.status(500).json({ error: 'PI_SECRET_KEY is not configured' });
  }

  try {
    const response = await fetch(`https://api.minepi.com/v2/payments/${paymentId}/approve`, {
      method: 'POST',
      headers: {
        Authorization: `Key ${PI_SECRET_KEY}`,
        'Content-Type': 'application/json',
      },
    });

    if (response.ok) {
      return res.status(200).json({ approved: true });
    }
    const error = await response.json().catch(() => ({ message: 'Pi API error' }));
    return res.status(response.status).json({ error });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
}
