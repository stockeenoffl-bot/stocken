import { useCallback, useEffect, useState } from 'react'
import { QRCodeSVG } from 'qrcode.react'
import { AlertTriangle, CheckCircle2, Clock, Copy, Loader2, MessageCircle, Smartphone, Tag, Upload, X } from 'lucide-react'
import { toast } from 'sonner'
import {
  COMPLIANCE_PLANS,
  MANUAL_PAYMENT,
  errMsg,
  subscriptionService,
  type PaymentRow,
  type SubscriptionPlan,
} from '@/services/subscriptionService'
import { buildUpiLink, paymentService, selectedPlan, type PaymentSettings } from '@/services/paymentService'
import { couponService, normaliseCode, periodLabel, selectedCoupon, type CouponCheck } from '@/services/couponService'

const MAX_PROOF_BYTES = 5 * 1024 * 1024
const PROOF_TYPES = ['image/jpeg', 'image/png', 'image/webp']

const inputCls =
  'w-full px-3 py-2.5 rounded-lg border text-sm outline-none bg-[var(--bg-tertiary)] border-[var(--border-subtle)] text-[var(--text-primary)] focus:border-[var(--accent-indigo)]'

interface Props {
  initialPlan?: string
  /** Payment details were sent and now wait for approval. */
  onSubmitted?: () => void
  /** A free code started access right away. */
  onActivated?: () => void
}

/** Pay by UPI, then submit UTR + screenshot - or use a coupon code. For new accounts and renewals. */
export default function PaymentPanel({ initialPlan, onSubmitted, onActivated }: Props) {
  const [plans, setPlans] = useState<SubscriptionPlan[]>(COMPLIANCE_PLANS)
  const [settings, setSettings] = useState<PaymentSettings | null>(null)
  const [lastRequest, setLastRequest] = useState<PaymentRow | null>(null)
  const [loading, setLoading] = useState(true)

  const [planSlug, setPlanSlug] = useState(initialPlan || selectedPlan.get() || 'quarterly')
  const [utr, setUtr] = useState('')
  const [note, setNote] = useState('')
  const [proof, setProof] = useState<File | null>(null)
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState('')

  const [codeInput, setCodeInput] = useState('')
  const [coupon, setCoupon] = useState<CouponCheck | null>(null)
  const [couponError, setCouponError] = useState('')
  const [checkingCode, setCheckingCode] = useState(false)

  const applyCode = useCallback(async (code: string, slug: string) => {
    const clean = normaliseCode(code)
    if (!clean) return
    setCheckingCode(true)
    setCouponError('')
    try {
      setCoupon(await couponService.check(clean, slug))
    } catch (err) {
      setCoupon(null)
      setCodeInput(clean)
      setCouponError(errMsg(err))
    } finally {
      setCheckingCode(false)
    }
  }, [])

  const removeCode = () => {
    selectedCoupon.clear()
    setCoupon(null)
    setCodeInput('')
    setCouponError('')
  }

  const loadRequests = useCallback(async () => {
    const rows = (await subscriptionService.getMyActivationRequests()) as PaymentRow[]
    setLastRequest(rows[0] || null)
  }, [])

  useEffect(() => {
    let alive = true
    void (async () => {
      const [p, s] = await Promise.all([
        subscriptionService.getPlans(),
        paymentService.getSettings().catch(() => ({ upi_id: '', payee_name: '' })),
        loadRequests(),
      ])
      if (!alive) return
      setPlans(p)
      setSettings(s)
      setLoading(false)
      // A code from a shared signup link is applied by itself
      const saved = selectedCoupon.get()
      if (saved) void applyCode(saved, initialPlan || selectedPlan.get() || 'quarterly')
    })()
    return () => {
      alive = false
    }
  }, [loadRequests, applyCode, initialPlan])

  const waiting = lastRequest?.status === 'created'

  // Notice a decline without a page reload
  useEffect(() => {
    if (!waiting) return
    const t = setInterval(() => void loadRequests(), 20000)
    return () => clearInterval(t)
  }, [waiting, loadRequests])

  const plan = plans.find((p) => p.slug === planSlug) || plans[0]

  const handleFile = (file: File | null) => {
    setError('')
    if (file && !PROOF_TYPES.includes(file.type)) {
      setError('Please choose a JPG, PNG or WebP image.')
      return
    }
    if (file && file.size > MAX_PROOF_BYTES) {
      setError('The screenshot must be smaller than 5 MB.')
      return
    }
    setProof(file)
  }

  const choosePlan = (slug: string) => {
    setPlanSlug(slug)
    // The price, and whether the code fits, depend on the plan
    if (coupon && coupon.kind !== 'free') void applyCode(coupon.code, slug)
  }

  const handleRedeem = async () => {
    if (!coupon) return
    setError('')
    setSubmitting(true)
    try {
      const until = await couponService.redeemFree(coupon.code)
      selectedPlan.clear()
      toast.success(
        `Your access is active until ${new Date(until).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' })}.`
      )
      onActivated?.()
    } catch (err) {
      setError(errMsg(err))
    } finally {
      setSubmitting(false)
    }
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setError('')
    if (checkingCode) return
    const cleanUtr = utr.replace(/\s/g, '').toUpperCase()
    if (!/^[A-Z0-9]{12,22}$/.test(cleanUtr) || !/[0-9]{6}/.test(cleanUtr)) {
      setError('Please enter the full UTR / UPI transaction ID (12 digits for UPI).')
      return
    }
    if (!proof) {
      setError('Please attach your payment screenshot.')
      return
    }
    setSubmitting(true)
    try {
      await paymentService.submitRequest({
        planSlug: plan.slug,
        utr: cleanUtr,
        proof,
        note: note.trim(),
        couponCode: coupon?.code,
      })
      selectedPlan.clear()
      removeCode()
      toast.success('Payment details sent. We will check and activate your plan.')
      setUtr('')
      setNote('')
      setProof(null)
      await loadRequests()
      onSubmitted?.()
    } catch (err) {
      setError(errMsg(err))
    } finally {
      setSubmitting(false)
    }
  }

  if (loading) {
    return (
      <div className="py-10 flex justify-center">
        <Loader2 className="animate-spin text-[var(--accent-indigo)]" />
      </div>
    )
  }

  if (waiting && lastRequest) {
    return (
      <div className="p-4 rounded-xl border border-amber-500/30 bg-amber-500/10 text-left space-y-2">
        <div className="flex items-center gap-2 text-sm font-bold text-amber-300">
          <Clock size={16} /> We are checking your payment
        </div>
        <p className="text-xs text-[var(--text-secondary)] leading-relaxed">
          {lastRequest.metadata?.plan_name} · ₹{Number(lastRequest.amount).toLocaleString('en-IN')} · UTR{' '}
          <span className="font-mono text-[var(--text-primary)]">{lastRequest.metadata?.reference}</span>
        </p>
        <p className="text-xs text-[var(--text-secondary)] leading-relaxed">
          Your plan starts as soon as our team confirms it. You don't need to pay again or message us.
        </p>
      </div>
    )
  }

  const upiReady = Boolean(settings?.upi_id)
  const amount = coupon && coupon.kind !== 'free' ? Number(coupon.final_price) : Number(plan.price)
  const upiLink = upiReady ? buildUpiLink(settings!, amount, `Zonal Edge ${plan.slug}`) : ''

  const couponBox = coupon ? (
    <div className="p-3 rounded-xl border border-emerald-500/30 bg-emerald-500/10 flex items-start justify-between gap-2">
      <div className="text-xs text-emerald-200 leading-relaxed">
        <span className="font-mono font-bold">{coupon.code}</span> applied:{' '}
        {coupon.kind === 'free' ? (
          <strong>{periodLabel(coupon.access_period)} of free access</strong>
        ) : (
          <>
            <strong>₹{(Number(coupon.original_price) - amount).toLocaleString('en-IN')} off</strong>
            {coupon.access_period && <> · {periodLabel(coupon.access_period)} of access</>}
          </>
        )}
      </div>
      <button type="button" onClick={removeCode} aria-label="Remove code" className="p-1 -m-1 text-emerald-300 hover:text-white">
        <X size={14} />
      </button>
    </div>
  ) : (
    <div>
      <label htmlFor="pay-code" className="flex items-center gap-1.5 text-xs font-semibold text-[var(--text-primary)] mb-2">
        <Tag size={13} /> Have a coupon code?
      </label>
      <div className="flex gap-2">
        <input
          id="pay-code"
          value={codeInput}
          onChange={(e) => setCodeInput(e.target.value.toUpperCase())}
          onKeyDown={(e) => {
            if (e.key !== 'Enter') return
            e.preventDefault()
            void applyCode(codeInput, plan.slug)
          }}
          maxLength={30}
          autoComplete="off"
          placeholder="Enter code"
          className={`${inputCls} font-mono`}
        />
        <button
          type="button"
          onClick={() => void applyCode(codeInput, plan.slug)}
          disabled={checkingCode || !codeInput.trim()}
          className="px-4 rounded-lg border text-xs font-bold bg-[var(--bg-tertiary)] border-[var(--border-subtle)] text-[var(--text-primary)] hover:border-[var(--accent-indigo)] disabled:opacity-50"
        >
          {checkingCode ? <Loader2 size={14} className="animate-spin" /> : 'Apply'}
        </button>
      </div>
      {couponError && (
        <p role="alert" className="mt-1.5 text-xs text-rose-300">
          {couponError}
        </p>
      )}
    </div>
  )

  if (coupon?.kind === 'free') {
    return (
      <div className="space-y-4 text-left">
        {couponBox}
        {error && (
          <p role="alert" className="text-xs text-rose-300">
            {error}
          </p>
        )}
        <button
          type="button"
          onClick={() => void handleRedeem()}
          disabled={submitting}
          className="w-full py-3 rounded-lg bg-emerald-600 text-white text-sm font-bold hover:bg-emerald-700 flex items-center justify-center gap-2 disabled:opacity-60"
        >
          {submitting && <Loader2 size={15} className="animate-spin" />}
          {submitting ? 'Starting...' : `Start ${periodLabel(coupon.access_period)} free access`}
        </button>
        <p className="text-[11px] text-center text-[var(--text-muted)]">No payment needed.</p>
      </div>
    )
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-5 text-left">
      {lastRequest?.status === 'failed' && (
        <div className="p-3 rounded-xl border border-rose-500/30 bg-rose-500/10 text-xs text-rose-200 flex gap-2">
          <AlertTriangle size={15} className="shrink-0 mt-0.5 text-rose-400" />
          <span>
            We could not confirm your last payment
            {lastRequest.metadata?.rejection_reason ? `: ${lastRequest.metadata.rejection_reason}` : ''}. Check the
            details and send them again. If you already paid, don't pay twice.
          </span>
        </div>
      )}

      <fieldset>
        <legend className="text-xs font-semibold text-[var(--text-primary)] mb-2">1. Choose your plan</legend>
        <div className="grid grid-cols-2 gap-2">
          {plans.map((p) => (
            <button
              key={p.slug}
              type="button"
              aria-pressed={p.slug === plan.slug}
              onClick={() => choosePlan(p.slug)}
              className={`p-3 rounded-xl border text-left transition-colors ${
                p.slug === plan.slug
                  ? 'border-[var(--accent-indigo)] bg-indigo-500/10'
                  : 'border-[var(--border-subtle)] bg-[var(--bg-tertiary)]'
              }`}
            >
              <span className="block text-base font-bold text-[var(--text-primary)]">
                ₹{Number(p.price).toLocaleString('en-IN')}
              </span>
              <span className="block text-[11px] text-[var(--text-muted)]">{p.billing_interval}</span>
            </button>
          ))}
        </div>
      </fieldset>

      {couponBox}

      <div>
        <p className="text-xs font-semibold text-[var(--text-primary)] mb-2">
          2. Pay ₹{amount.toLocaleString('en-IN')} by UPI{' '}
          {amount < Number(plan.price) && (
            <s className="font-normal text-[var(--text-muted)]">₹{Number(plan.price).toLocaleString('en-IN')}</s>
          )}
        </p>
        {upiReady ? (
          <div className="p-4 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-tertiary)] flex flex-col items-center gap-3">
            <div className="p-3 bg-white rounded-lg">
              <QRCodeSVG value={upiLink} size={168} title={`UPI QR code for ₹${amount}`} />
            </div>
            <button
              type="button"
              onClick={() =>
                void navigator.clipboard
                  .writeText(settings!.upi_id)
                  .then(() => toast.success('UPI ID copied'))
                  .catch(() => toast.error('Could not copy. Please type the UPI ID.'))
              }
              className="max-w-full flex items-center gap-2 text-xs font-mono text-[var(--text-primary)] hover:text-indigo-300"
            >
              <span className="break-all">{settings!.upi_id}</span>
              <Copy size={13} className="shrink-0" aria-label="Copy UPI ID" />
            </button>
            {settings!.payee_name && (
              <p className="text-[11px] text-[var(--text-muted)] text-center">
                Your UPI app will show the name <strong>{settings!.payee_name.replace(/\s*\/\s*/g, ' or ')}</strong>
              </p>
            )}
            <a
              href={upiLink}
              className="sm:hidden w-full py-2.5 rounded-lg bg-[var(--accent-indigo)] text-white text-xs font-semibold flex items-center justify-center gap-2"
            >
              <Smartphone size={14} /> Open UPI app
            </a>
          </div>
        ) : (
          <a
            href={MANUAL_PAYMENT.whatsappUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="p-3 rounded-xl border border-emerald-500/30 bg-emerald-500/10 text-xs text-emerald-300 flex items-center gap-2"
          >
            <MessageCircle size={15} /> Message us on WhatsApp for the payment details
          </a>
        )}
      </div>

      <div className="space-y-3">
        <p className="text-xs font-semibold text-[var(--text-primary)]">3. Send us the payment details</p>
        <div>
          <label htmlFor="pay-utr" className="block text-[11px] text-[var(--text-secondary)] mb-1">
            UTR / UPI transaction ID (12 digits, shown in your UPI app)
          </label>
          <input
            id="pay-utr"
            value={utr}
            onChange={(e) => setUtr(e.target.value)}
            maxLength={30}
            autoComplete="off"
            placeholder="e.g. 412345678901"
            className={`${inputCls} font-mono`}
          />
        </div>
        <div>
          <label
            htmlFor="pay-proof"
            className="flex items-center gap-2 px-3 py-2.5 rounded-lg border border-dashed cursor-pointer text-xs bg-[var(--bg-tertiary)] border-[var(--border-subtle)] text-[var(--text-secondary)] hover:border-[var(--accent-indigo)] focus-within:border-[var(--accent-indigo)]"
          >
            {proof ? (
              <CheckCircle2 size={15} className="shrink-0 text-emerald-400" />
            ) : (
              <Upload size={15} className="shrink-0" />
            )}
            <span className="truncate">{proof ? proof.name : 'Attach payment screenshot'}</span>
            <input
              id="pay-proof"
              type="file"
              accept={PROOF_TYPES.join(',')}
              onChange={(e) => handleFile(e.target.files?.[0] || null)}
              className="sr-only"
            />
          </label>
        </div>
        <div>
          <label htmlFor="pay-note" className="block text-[11px] text-[var(--text-secondary)] mb-1">
            Note (optional)
          </label>
          <input
            id="pay-note"
            value={note}
            onChange={(e) => setNote(e.target.value)}
            maxLength={500}
            placeholder="e.g. Paid from my father's account"
            className={inputCls}
          />
        </div>
      </div>

      {error && (
        <p role="alert" className="text-xs text-rose-300">
          {error}
        </p>
      )}

      <button
        type="submit"
        disabled={submitting}
        className="w-full py-3 rounded-lg bg-emerald-600 text-white text-sm font-bold hover:bg-emerald-700 flex items-center justify-center gap-2 disabled:opacity-60"
      >
        {submitting && <Loader2 size={15} className="animate-spin" />}
        {submitting ? 'Sending...' : 'I have paid — send for approval'}
      </button>
    </form>
  )
}
