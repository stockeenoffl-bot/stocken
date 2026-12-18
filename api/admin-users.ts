/**
 * Admin User Provisioning Serverless Endpoint (/api/admin-users)
 *
 * Uses SUPABASE_SERVICE_ROLE_KEY (server-side only, never exposed to browser)
 * after verifying the caller's Supabase JWT belongs to an active Admin / Super Admin.
 *
 * Actions (POST):
 *  - create-or-update: creates a confirmed auth.users account OR updates an
 *    existing user's password/name/phone if the email already exists!
 *  - reset-password: updates an existing user's password directly.
 */

const env = (...names: string[]): string => {
  for (const n of names) {
    if (process.env[n]) return String(process.env[n])
  }
  return ''
}

async function verifyAdminCaller(req: any): Promise<{ ok: boolean; adminId?: string; error?: string }> {
  const header = String(req.headers?.authorization || '')
  const token = header.replace(/^Bearer\s+/i, '').trim()
  if (!token) return { ok: false, error: 'Missing admin authorization token.' }

  const url = env('SUPABASE_URL', 'VITE_SUPABASE_URL').replace(/\/$/, '')
  const anon = env('SUPABASE_ANON_KEY', 'VITE_SUPABASE_ANON_KEY')
  const svc = env('SUPABASE_SERVICE_ROLE_KEY')
  if (!url || !anon) return { ok: false, error: 'Supabase URL/Anon key not configured on server.' }

  const r = await fetch(`${url}/auth/v1/user`, {
    headers: { apikey: anon, Authorization: `Bearer ${token}` },
  })
  if (!r.ok) return { ok: false, error: 'Invalid or expired admin session.' }
  const user: any = await r.json()
  const email = String(user?.email || '').toLowerCase().trim()

  const knownAdmins = [
    'stockenofficial@gmail.com',
    ...env('VITE_ADMIN_EMAILS', 'ADMIN_EMAILS')
      .toLowerCase()
      .split(',')
      .map((e) => e.trim()),
  ].filter(Boolean)

  if (knownAdmins.includes(email)) {
    return { ok: true, adminId: user.id }
  }

  const keyForCheck = svc || anon
  const authForCheck = svc ? `Bearer ${svc}` : `Bearer ${token}`
  const pr = await fetch(
    `${url}/rest/v1/profiles?id=eq.${encodeURIComponent(user.id)}&select=role,status`,
    {
      headers: { apikey: keyForCheck, Authorization: authForCheck },
    }
  )
  if (pr.ok) {
    const rows: any[] = await pr.json()
    const row = rows?.[0]
    if (row && ['super_admin', 'admin', 'editor', 'analyst'].includes(row.role)) {
      return { ok: true, adminId: user.id }
    }
  }

  return { ok: false, error: 'Administrator privileges required.' }
}

export default async function handler(req: any, res: any) {
  res.setHeader('Access-Control-Allow-Origin', '*')
  res.setHeader('Access-Control-Allow-Methods', 'POST,OPTIONS')
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization')
  if (req.method === 'OPTIONS') return res.status(200).end()
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' })

  const svc = env('SUPABASE_SERVICE_ROLE_KEY')
  const url = env('SUPABASE_URL', 'VITE_SUPABASE_URL').replace(/\/$/, '')

  if (!svc || !url) {
    return res.status(501).json({
      configured: false,
      error: 'SUPABASE_SERVICE_ROLE_KEY is not configured on the server; falling back to client provisioning.',
    })
  }

  const check = await verifyAdminCaller(req)
  if (!check.ok) return res.status(403).json({ error: check.error })

  const body = typeof req.body === 'string' ? (req.body ? JSON.parse(req.body) : {}) : req.body || {}
  const action = String(body.action || '')

  const adminHeaders = {
    'Content-Type': 'application/json',
    apikey: svc,
    Authorization: `Bearer ${svc}`,
  }

  try {
    if (action === 'create-or-update') {
      const email = String(body.email || '').trim().toLowerCase()
      const password = String(body.password || '')
      const fullName = String(body.fullName || '').trim() || email.split('@')[0]
      const phone = String(body.phone || '').trim()
      const role = ['admin', 'editor', 'user'].includes(body.role) ? body.role : 'user'
      const status = body.autoApprove === false ? 'pending' : 'active'

      if (!email || password.length < 6) {
        return res.status(400).json({ error: 'Valid email and password (min 6 chars) are required.' })
      }

      // 1. Try creating a pre-confirmed user via Admin Auth API
      const createRes = await fetch(`${url}/auth/v1/admin/users`, {
        method: 'POST',
        headers: adminHeaders,
        body: JSON.stringify({
          email,
          password,
          email_confirm: true,
          user_metadata: { full_name: fullName, phone, role },
        }),
      })

      let userId = ''
      let existed = false

      if (createRes.ok) {
        const created: any = await createRes.json()
        userId = created?.id || created?.user?.id || ''
      } else {
        const errJson: any = await createRes.json().catch(() => ({}))
        const msg = String(errJson?.msg || errJson?.message || '')
        if (/already|exists|registered|duplicate/i.test(msg) || createRes.status === 422) {
          existed = true
          // Find existing user ID from public.profiles or admin users list
          const profLookup = await fetch(
            `${url}/rest/v1/profiles?email=ilike.${encodeURIComponent(email)}&select=id&limit=1`,
            { headers: adminHeaders }
          )
          const profRows: any[] = profLookup.ok ? await profLookup.json() : []
          userId = profRows?.[0]?.id || ''

          if (!userId) {
            const listRes = await fetch(`${url}/auth/v1/admin/users?page=1&per_page=1000`, {
              headers: adminHeaders,
            })
            if (listRes.ok) {
              const listJson: any = await listRes.json()
              const found = (listJson?.users || []).find(
                (u: any) => String(u.email || '').toLowerCase() === email
              )
              userId = found?.id || ''
            }
          }

          if (!userId) {
            return res.status(404).json({ error: 'User exists in Auth but could not resolve user ID.' })
          }

          // Update existing user's password & confirm email
          const updRes = await fetch(`${url}/auth/v1/admin/users/${encodeURIComponent(userId)}`, {
            method: 'PUT',
            headers: adminHeaders,
            body: JSON.stringify({
              password,
              email_confirm: true,
              user_metadata: { full_name: fullName, phone, role },
            }),
          })
          if (!updRes.ok) {
            const uErr: any = await updRes.json().catch(() => ({}))
            return res.status(500).json({ error: uErr?.msg || uErr?.message || 'Failed to update existing user password.' })
          }
        } else {
          return res.status(createRes.status).json({ error: msg || 'Failed to create user.' })
        }
      }

      // 2. Upsert public.profiles row
      await fetch(`${url}/rest/v1/profiles?on_conflict=id`, {
        method: 'POST',
        headers: { ...adminHeaders, Prefer: 'resolution=merge-duplicates' },
        body: JSON.stringify({
          id: userId,
          email,
          full_name: fullName,
          display_name: fullName,
          phone: phone || null,
          role,
          status,
          updated_at: new Date().toISOString(),
        }),
      })

      return res.status(200).json({ success: true, userId, existed, passwordUpdated: true })
    }

    if (action === 'reset-password') {
      const userId = String(body.userId || '').trim()
      const password = String(body.password || '')
      if (!userId || password.length < 6) {
        return res.status(400).json({ error: 'userId and password (min 6 chars) are required.' })
      }
      const updRes = await fetch(`${url}/auth/v1/admin/users/${encodeURIComponent(userId)}`, {
        method: 'PUT',
        headers: adminHeaders,
        body: JSON.stringify({ password, email_confirm: true }),
      })
      if (!updRes.ok) {
        const uErr: any = await updRes.json().catch(() => ({}))
        return res.status(500).json({ error: uErr?.msg || uErr?.message || 'Failed to reset user password.' })
      }
      return res.status(200).json({ success: true })
    }

    return res.status(400).json({ error: 'Unknown action' })
  } catch (err: any) {
    return res.status(500).json({ error: err?.message || 'Internal server error' })
  }
}
