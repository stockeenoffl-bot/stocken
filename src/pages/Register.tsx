import { useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { motion } from 'framer-motion'
import { ArrowLeft, Eye, EyeOff, Loader2, MailCheck, MessageCircle } from 'lucide-react'
import { supabase } from '@/lib/supabase'
import { COMPLIANCE_PLANS, MANUAL_PAYMENT } from '@/services/subscriptionService'
import { selectedPlan } from '@/services/paymentService'
import { normaliseCode, selectedCoupon } from '@/services/couponService'

const inputCls =
  'w-full px-3.5 py-2.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-tertiary)] text-[var(--text-primary)] text-sm focus:outline-none focus:border-[var(--accent-indigo)]'
const labelCls = 'block text-xs font-medium text-[var(--text-secondary)] mb-1.5'

/** 10-digit Indian mobile, or a full international number starting with +. */
function normalisePhone(input: string): string | null {
  const trimmed = input.trim()
  const digits = trimmed.replace(/\D/g, '')
  if (trimmed.startsWith('+') && !digits.startsWith('91')) {
    return digits.length >= 10 && digits.length <= 15 ? `+${digits}` : null
  }
  const local = digits.replace(/^(91|0)(?=\d{10}$)/, '')
  return /^[6-9]\d{9}$/.test(local) ? local : null
}

/** Step 1 of joining: create a pending account. Payment follows at /app. */
export default function Register() {
  const navigate = useNavigate()
  const [params] = useSearchParams()
  const plan = COMPLIANCE_PLANS.find((p) => p.slug === params.get('plan'))
  const coupon = normaliseCode(params.get('code') || '').slice(0, 30)

  const [form, setForm] = useState({ name: '', phone: '', email: '', password: '' })
  const [agreed, setAgreed] = useState(false)
  const [showPassword, setShowPassword] = useState(false)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [exists, setExists] = useState(false)
  const [confirmEmail, setConfirmEmail] = useState('')

  const set = (key: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement>) =>
    setForm((f) => ({ ...f, [key]: e.target.value }))

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setError('')
    setExists(false)

    const phone = normalisePhone(form.phone)
    if (form.name.trim().length < 2) return setError('Please enter your full name.')
    if (!phone) return setError('Please enter a valid 10-digit mobile number.')
    if (form.password.length < 8) return setError('Password must be at least 8 characters.')
    if (!agreed) return setError('Please accept the terms to continue.')

    setLoading(true)
    try {
      if (plan) selectedPlan.set(plan.slug)
      if (coupon) selectedCoupon.set(coupon)
      const email = form.email.trim().toLowerCase()
      const { data, error: signUpError } = await supabase.auth.signUp({
        email,
        password: form.password,
        options: { data: { full_name: form.name.trim(), phone } },
      })

      // Supabase hides duplicates behind an empty identities list when email confirmation is on
      if (/already|registered/i.test(signUpError?.message || '') || data.user?.identities?.length === 0) {
        setExists(true)
        return
      }
      if (signUpError) throw signUpError
      if (!data.session) {
        setConfirmEmail(email)
        return
      }
      navigate('/app', { replace: true })
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not create your account. Please try again.')
    } finally {
      setLoading(false)
    }
  }

  return (
    <div className="min-h-screen flex items-center justify-center bg-[var(--bg-primary)] p-4 py-10">
      <motion.div
        initial={{ opacity: 0, y: 14 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.25 }}
        className="w-full max-w-md p-6 sm:p-8 rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-secondary)] shadow-2xl"
      >
        <div className="text-center mb-6">
          <Link to="/" className="inline-flex items-center gap-2.5 mb-4">
            <img
              src="/images/ZonalEdge.jpeg"
              alt=""
              className="w-9 h-9 rounded-lg object-cover ring-1 ring-white/10"
            />
            <span className="text-lg font-bold tracking-tight text-white">Zonal Edge</span>
          </Link>
          <h1 className="text-2xl font-bold text-[var(--text-primary)] tracking-tight">Create your account</h1>
          <p className="text-xs text-[var(--text-muted)] mt-1.5">
            {plan
              ? `${plan.name} · ₹${plan.price.toLocaleString('en-IN')} / ${plan.billing_interval}`
              : coupon
                ? 'Create your account to use your code'
                : 'Next, choose a plan and pay by UPI'}
          </p>
          {coupon && (
            <p className="inline-block mt-3 px-3 py-1.5 rounded-lg border border-emerald-500/30 bg-emerald-500/10 text-xs text-emerald-300">
              Code <strong className="font-mono">{coupon}</strong> will be applied in the next step
            </p>
          )}
        </div>

        {confirmEmail ? (
          <div className="text-center space-y-3">
            <MailCheck size={30} className="mx-auto text-emerald-400" />
            <p className="text-sm text-[var(--text-secondary)]">
              We sent a link to <strong className="text-[var(--text-primary)]">{confirmEmail}</strong>. Open it, then{' '}
              <Link to="/login" className="text-indigo-300 underline">
                sign in
              </Link>{' '}
              to pay for your plan.
            </p>
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="space-y-4">
            <div>
              <label htmlFor="reg-name" className={labelCls}>
                Full name
              </label>
              <input id="reg-name" required autoComplete="name" value={form.name} onChange={set('name')} className={inputCls} />
            </div>
            <div>
              <label htmlFor="reg-phone" className={labelCls}>
                WhatsApp number
              </label>
              <input
                id="reg-phone"
                required
                type="tel"
                autoComplete="tel"
                placeholder="98765 43210"
                value={form.phone}
                onChange={set('phone')}
                className={inputCls}
              />
            </div>
            <div>
              <label htmlFor="reg-email" className={labelCls}>
                Email address
              </label>
              <input
                id="reg-email"
                required
                type="email"
                autoComplete="email"
                value={form.email}
                onChange={set('email')}
                className={inputCls}
              />
            </div>
            <div>
              <label htmlFor="reg-password" className={labelCls}>
                Choose a password (at least 8 characters)
              </label>
              <div className="relative">
                <input
                  id="reg-password"
                  required
                  type={showPassword ? 'text' : 'password'}
                  autoComplete="new-password"
                  value={form.password}
                  onChange={set('password')}
                  className={`${inputCls} pr-10`}
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((s) => !s)}
                  aria-label={showPassword ? 'Hide password' : 'Show password'}
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-[var(--text-muted)] hover:text-white"
                >
                  {showPassword ? <EyeOff size={16} /> : <Eye size={16} />}
                </button>
              </div>
            </div>

            <label className="flex items-start gap-2.5 text-xs text-[var(--text-secondary)] leading-relaxed">
              <input
                type="checkbox"
                checked={agreed}
                onChange={(e) => setAgreed(e.target.checked)}
                className="mt-0.5 accent-indigo-500"
              />
              <span>
                I agree to the <Link to="/terms" target="_blank" className="text-indigo-300 underline">Terms</Link>,{' '}
                <Link to="/privacy" target="_blank" className="text-indigo-300 underline">Privacy Policy</Link> and{' '}
                <Link to="/refund-policy" target="_blank" className="text-indigo-300 underline">Refund Policy</Link>{' '}
                (payments are non-refundable).
              </span>
            </label>

            {exists && (
              <p role="alert" className="text-xs text-amber-300">
                This email already has an account.{' '}
                <Link to="/login" className="underline">Sign in</Link> or{' '}
                <Link to="/forgot-password" className="underline">reset your password</Link>.
              </p>
            )}
            {error && (
              <p role="alert" className="text-xs text-rose-300">
                {error}
              </p>
            )}

            <button
              type="submit"
              disabled={loading}
              className="w-full py-2.5 rounded-lg bg-[var(--accent-indigo)] text-white text-sm font-semibold hover:brightness-110 flex items-center justify-center gap-2 disabled:opacity-60"
            >
              {loading && <Loader2 className="animate-spin" size={16} />}
              {loading ? 'Creating account...' : coupon ? 'Continue' : 'Continue to payment'}
            </button>

            <p className="text-center text-xs text-[var(--text-muted)]">
              Already a member?{' '}
              <Link to="/login" className="text-indigo-300 underline">
                Sign in
              </Link>
            </p>
          </form>
        )}

        <div className="mt-6 pt-4 border-t border-[var(--border-subtle)] flex items-center justify-between text-xs">
          <Link to="/" className="inline-flex items-center gap-1.5 text-[var(--text-muted)] hover:text-white">
            <ArrowLeft size={13} /> Home
          </Link>
          <a
            href={MANUAL_PAYMENT.whatsappUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1.5 text-emerald-400 hover:underline"
          >
            <MessageCircle size={13} /> Need help?
          </a>
        </div>
      </motion.div>
    </div>
  )
}
