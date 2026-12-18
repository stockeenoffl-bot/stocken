/**
 * Phone alert for new payment requests (/api/payment-alert) - OPTIONAL.
 *
 * Sends a Telegram message to the admin when a customer submits a payment.
 * Does nothing until TELEGRAM_BOT_TOKEN and TELEGRAM_CHAT_ID are set on the server.
 * All message details are read from the database, never from the request.
 */
const env = (...names: string[]): string => {
  for (const n of names) {
    if (process.env[n]) return String(process.env[n])
  }
  return ''
}

export default async function handler(req: any, res: any) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' })

  const bot = env('TELEGRAM_BOT_TOKEN')
  const chat = env('TELEGRAM_CHAT_ID')
  const svc = env('SUPABASE_SERVICE_ROLE_KEY')
  const url = env('SUPABASE_URL', 'VITE_SUPABASE_URL').replace(/\/$/, '')
  if (!bot || !chat || !svc || !url) return res.status(200).json({ sent: false, configured: false })

  try {
    const token = String(req.headers?.authorization || '').replace(/^Bearer\s+/i, '')
    const userRes = await fetch(`${url}/auth/v1/user`, {
      headers: { apikey: svc, Authorization: `Bearer ${token}` },
    })
    if (!token || !userRes.ok) return res.status(401).json({ error: 'Please sign in.' })
    const user: any = await userRes.json()

    const body = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : req.body || {}
    const paymentId = String(body.paymentId || '')
    if (!/^[0-9a-f-]{36}$/i.test(paymentId)) return res.status(400).json({ error: 'Invalid payment.' })

    const headers = { 'Content-Type': 'application/json', apikey: svc, Authorization: `Bearer ${svc}` }
    const own = `id=eq.${paymentId}&user_id=eq.${encodeURIComponent(user.id)}&status=eq.created`
    const payRes = await fetch(`${url}/rest/v1/payments?${own}&select=amount,utr,metadata`, { headers })
    const payment = payRes.ok ? ((await payRes.json()) as any[])[0] : null
    if (!payment) return res.status(404).json({ error: 'Payment not found.' })

    // Claim the alert first, so repeated calls can never send it twice
    const claim = await fetch(`${url}/rest/v1/payments?${own}&metadata->>alerted_at=is.null`, {
      method: 'PATCH',
      headers: { ...headers, Prefer: 'return=representation' },
      body: JSON.stringify({ metadata: { ...payment.metadata, alerted_at: new Date().toISOString() } }),
    })
    const claimed = claim.ok ? ((await claim.json()) as any[]) : []
    if (!claimed.length) return res.status(200).json({ sent: false })

    const profRes = await fetch(
      `${url}/rest/v1/profiles?id=eq.${encodeURIComponent(user.id)}&select=full_name,phone`,
      { headers }
    )
    const profile = profRes.ok ? ((await profRes.json()) as any[])[0] : null

    const text = [
      'New payment to verify',
      `${profile?.full_name || 'Customer'}${profile?.phone ? ` (${profile.phone})` : ''}`,
      `${payment.metadata?.plan_name || 'Plan'} - Rs ${payment.amount}`,
      `UTR: ${payment.utr}`,
      'Check your bank / UPI app, then approve in Billing > Payment Requests.',
    ].join('\n')

    const tg = await fetch(`https://api.telegram.org/bot${bot}/sendMessage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ chat_id: chat, text }),
    })
    return res.status(200).json({ sent: tg.ok })
  } catch {
    return res.status(500).json({ error: 'Alert failed.' })
  }
}
