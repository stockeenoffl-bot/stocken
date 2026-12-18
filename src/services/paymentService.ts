// Manual UPI payments: customer submits UTR + screenshot, admin approves in one tap.
// The rules (price, unique UTR, who may approve) live in supabase_self_signup_payments.sql.
import { supabase } from '@/lib/supabase'

const PROOF_BUCKET = 'payment-proofs'
const SELECTED_PLAN_KEY = 'zonal_edge_selected_plan'

export interface PaymentSettings {
  upi_id: string
  payee_name: string
}

/** Remember the plan chosen on the landing page until the payment step. */
export const selectedPlan = {
  get: () => localStorage.getItem(SELECTED_PLAN_KEY) || '',
  set: (slug: string) => localStorage.setItem(SELECTED_PLAN_KEY, slug),
  clear: () => localStorage.removeItem(SELECTED_PLAN_KEY),
}

export function buildUpiLink(settings: PaymentSettings, amount: number, note: string): string {
  const params = [
    `pa=${encodeURIComponent(settings.upi_id).replace(/%40/g, '@')}`,
    // The payee name may list aliases ("A / B"); UPI apps expect a single one
    `pn=${encodeURIComponent(settings.payee_name.split('/')[0].trim() || 'Zonal Edge')}`,
    `am=${amount.toFixed(2)}`,
    'cu=INR',
    `tn=${encodeURIComponent(note)}`,
  ]
  return `upi://pay?${params.join('&')}`
}

/** wa.me link to a customer's number. Bare 10-digit numbers are treated as Indian. */
export function whatsappLink(phone: string | null | undefined, text: string): string | null {
  const digits = (phone || '').replace(/\D/g, '').replace(/^0+/, '')
  if (digits.length < 10) return null
  const full = digits.length === 10 ? `91${digits}` : digits
  return `https://wa.me/${full}?text=${encodeURIComponent(text)}`
}

export const paymentService = {
  async getSettings(): Promise<PaymentSettings> {
    const { data, error } = await supabase
      .from('payment_settings')
      .select('upi_id, payee_name')
      .eq('id', 1)
      .maybeSingle()
    if (error) throw new Error(error.message)
    return (data as PaymentSettings | null) || { upi_id: '', payee_name: '' }
  },

  async saveSettings(settings: PaymentSettings): Promise<void> {
    const { data, error } = await supabase
      .from('payment_settings')
      .update({ ...settings, updated_at: new Date().toISOString() })
      .eq('id', 1)
      .select('id')
    if (error) throw new Error(error.message)
    if (!data?.length) throw new Error('Could not save. Run supabase_self_signup_payments.sql and sign in as admin.')
  },

  async submitRequest(opts: {
    planSlug: string
    utr: string
    proof: File
    note: string
    couponCode?: string
  }): Promise<void> {
    const { data: sessionData } = await supabase.auth.getSession()
    const session = sessionData.session
    if (!session) throw new Error('Please sign in again.')

    const ext = { 'image/png': 'png', 'image/webp': 'webp' }[opts.proof.type] || 'jpg'
    const path = `${session.user.id}/${crypto.randomUUID()}.${ext}`
    const { error: uploadError } = await supabase.storage
      .from(PROOF_BUCKET)
      .upload(path, opts.proof, { contentType: opts.proof.type })
    if (uploadError) throw new Error(`Screenshot upload failed: ${uploadError.message}`)

    const { data: paymentId, error } = await supabase.rpc('submit_payment_request', {
      p_plan_slug: opts.planSlug,
      p_utr: opts.utr,
      p_proof_path: path,
      p_note: opts.note || null,
      p_coupon_code: opts.couponCode || null,
    })
    if (error) throw new Error(error.message)

    // Phone alert for the admin (optional; does nothing until Telegram is configured)
    void fetch('/api/payment-alert', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${session.access_token}` },
      body: JSON.stringify({ paymentId }),
    }).catch(() => {})
  },

  /** Records the payment, starts the plan and unlocks the account. Returns the expiry date. */
  async approve(paymentId: string): Promise<string> {
    const { data, error } = await supabase.rpc('approve_payment_request', { p_payment_id: paymentId })
    if (error) throw new Error(error.message)
    return data as string
  },

  /** Short-lived link to a private payment screenshot. */
  async getProofUrl(path: string): Promise<string> {
    const { data, error } = await supabase.storage.from(PROOF_BUCKET).createSignedUrl(path, 300)
    if (error) throw new Error(error.message)
    return data.signedUrl
  },
}
