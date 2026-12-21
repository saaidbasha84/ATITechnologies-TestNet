// Vercel Serverless Function — ATI Technologies
// Route: POST /api/pi/complete
// Env: PI_SECRET_KEY (the Pi app's server API key, set in Vercel — never in the repo)
// Body: { paymentId, txid }
// The ATI app takes no payments today and stores nothing on a server, so this
// completes the payment with Pi and returns Pi's own answer. Nothing else is
// recorded anywhere.

const PI_API_BASE = 'https://api.minepi.com/v2';

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method Not Allowed' });
  }

  const body = typeof req.body === 'string' ? JSON.parse(req.body) : req.body || {};
  const { paymentId, txid } = body;

  if (!paymentId || !txid) {
    return res.status(400).json({ error: 'Missing paymentId or txid' });
  }

  const PI_SECRET_KEY = (process.env.PI_SECRET_KEY || '').replace(/[^\x20-\x7E]/g, '').trim();
  if (!PI_SECRET_KEY) {
    return res.status(500).json({ error: 'PI_SECRET_KEY is not configured' });
  }

  try {
    const response = await fetch(`${PI_API_BASE}/payments/${paymentId}/complete`, {
      method: 'POST',
      headers: {
        Authorization: `Key ${PI_SECRET_KEY}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ txid }),
    });

    if (!response.ok) {
      const error = await response.json().catch(() => ({ message: 'Pi API error' }));
      return res.status(response.status).json({ error });
    }

    const data = await response.json().catch(() => ({}));
    return res.status(200).json({ completed: true, data });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
}
