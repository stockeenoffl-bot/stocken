import { useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import PasswordInput from '@/components/PasswordInput'
import AuthShell from '@/components/layout/AuthShell'
import { Loader2, MailCheck, MessageCircle } from 'lucide-react'
import { supabase } from '@/lib/supabase'
import { COMPLIANCE_PLANS, MANUAL_PAYMENT } from '@/services/subscriptionService'
import { selectedPlan } from '@/services/paymentService'
import { normaliseCode, selectedCoupon } from '@/services/couponService'

const labelCls = 'mb-1.5 block text-[13px] font-semibold text-[#C6C1DD]'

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
    <AuthShell
      title={confirmEmail ? 'Check your email' : 'Create your account'}
      about={
        confirmEmail ? undefined : (
          <>
            {plan
              ? `${plan.name}, ₹${plan.price.toLocaleString('en-IN')} for ${plan.billing_interval}`
              : coupon
                ? 'Create your account to use your code.'
                : 'Next, choose a plan and pay by UPI.'}
            {coupon && (
              <span className="ze-tag t-bull mt-2 !flex w-fit">
                Code {coupon} is added in the next step
              </span>
            )}
          </>
        )
      }
      footer={
        <>
          <Link to="/" className="inline-flex min-h-[44px] items-center hover:text-white">
            Back to home
          </Link>
          <a href={MANUAL_PAYMENT.whatsappUrl} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-[44px] items-center gap-1.5 hover:text-white">
            <MessageCircle size={15} /> Get help on WhatsApp
          </a>
        </>
      }
    >
      {confirmEmail ? (
        <p className="flex items-start gap-3 text-sm leading-relaxed text-[#C6C1DD]">
          <MailCheck size={24} className="flex-none c-bull" />
          <span>
            We sent a link to <strong className="text-white">{confirmEmail}</strong>. Open it, then{' '}
            <Link to="/login" className="text-[#BBAAFF] underline">
              sign in
            </Link>{' '}
            to pay for your plan.
          </span>
        </p>
      ) : (
        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <label htmlFor="reg-name" className={labelCls}>
              Full name
            </label>
            <input id="reg-name" required autoComplete="name" value={form.name} onChange={set('name')} className="ze-in" />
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
              className="ze-in"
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
              className="ze-in"
            />
          </div>
          <div>
            <label htmlFor="reg-password" className={labelCls}>
              Choose a password (at least 8 characters)
            </label>
            <PasswordInput id="reg-password" required autoComplete="new-password" value={form.password} onChange={set('password')} />
          </div>

          <label className="flex cursor-pointer items-start gap-3 text-sm leading-relaxed text-[#A9A4C4]">
            <input
              type="checkbox"
              checked={agreed}
              onChange={(e) => setAgreed(e.target.checked)}
              className="mt-0.5 h-5 w-5 flex-none accent-[#7C5CFF]"
            />
            <span>
              I agree to the <Link to="/terms" target="_blank" className="text-[#BBAAFF] underline">Terms</Link>,{' '}
              <Link to="/privacy" target="_blank" className="text-[#BBAAFF] underline">Privacy Policy</Link> and{' '}
              <Link to="/refund-policy" target="_blank" className="text-[#BBAAFF] underline">Refund Policy</Link>{' '}
              (payments are non-refundable).
            </span>
          </label>

          {exists && (
            <p role="alert" className="rounded-[10px] bg-[#33240F] px-3.5 py-3 text-sm text-[#FFD9A8]">
              This email already has an account.{' '}
              <Link to="/login" className="underline">Sign in</Link> or{' '}
              <Link to="/forgot-password" className="underline">reset your password</Link>.
            </p>
          )}
          {error && (
            <p role="alert" className="rounded-[10px] bg-[#351726] px-3.5 py-3 text-sm text-[#FFC2CC]">
              {error}
            </p>
          )}

          <button
            type="submit"
            disabled={loading}
            className="ze-btn ze-pri !min-h-[48px] w-full"
          >
            {loading && <Loader2 className="animate-spin" size={16} />}
            {loading ? 'Creating account' : coupon ? 'Continue' : 'Continue to payment'}
          </button>

          <p className="text-center text-sm text-[#A9A4C4]">
            Already a member?{' '}
            <Link to="/login" className="text-[#BBAAFF] underline">
              Sign in
            </Link>
          </p>
        </form>
      )}
    </AuthShell>
  )
}
