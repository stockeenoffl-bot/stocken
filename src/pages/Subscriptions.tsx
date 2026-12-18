import { useState, useEffect, useCallback } from 'react'
import { motion, AnimatePresence } from 'framer-motion'
import {
  CheckCircle2,
  XCircle,
  Plus,
  Loader2,
  Trash2,
  Calendar,
  Clock,
  RotateCcw,
  AlertTriangle,
  Lock,
  BadgeCheck,
  Hourglass,
  HandCoins,
  UserCheck,
  Ban,
  Send,
  Download,
  FileText,
  Image as ImageIcon,
  MessageCircle,
} from 'lucide-react'
import { userService, formatISTDate, formatISTTime } from '@/services/userService'
import { exportUsersToCSV, exportUsersToPDF } from '@/lib/exportUsers'
import {
  subscriptionService,
  COMPLIANCE_PLANS,
  MANUAL_PAYMENT,
  computePeriodEnd,
  errMsg,
  type SubscriptionPlan,
  type MySubscription,
  type EffectiveStatus,
  type AdminSubscriber,
  type PaymentRow,
} from '@/services/subscriptionService'
import { paymentService, whatsappLink } from '@/services/paymentService'
import PaymentPanel from '@/components/billing/PaymentPanel'
import PaymentSettingsForm from '@/components/billing/PaymentSettingsForm'
import { useAuth } from '@/contexts/AuthContext'
import { toast } from 'sonner'
import { Link } from 'react-router-dom'

const containerVariants = {
  hidden: { opacity: 0 },
  show: { opacity: 1, transition: { staggerChildren: 0.05 } },
}

const itemVariants = {
  hidden: { opacity: 0, y: 12 },
  show: { opacity: 1, y: 0 },
}

const fmtDate = (iso?: string | null) =>
  iso
    ? new Date(iso).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' })
    : '—'

const PAYMENT_METHODS = ['UPI', 'Bank Transfer', 'Cash', 'Other']

/** Status chip config for a subscriber's computed status. */
function statusChip(status: EffectiveStatus) {
  switch (status) {
    case 'active':
      return { label: 'ACTIVE', cls: 'bg-emerald-500/10 text-emerald-400 border border-emerald-500/30' }
    case 'trialing':
      return { label: 'FREE TRIAL', cls: 'bg-indigo-500/10 text-indigo-300 border border-indigo-500/30' }
    case 'cancelling':
      return { label: 'CANCELLING', cls: 'bg-amber-500/10 text-amber-400 border border-amber-500/30' }
    case 'cancelled':
      return { label: 'CANCELLED', cls: 'bg-rose-500/10 text-rose-400 border border-rose-500/30' }
    case 'none':
      return { label: 'NO ACTIVE PLAN', cls: 'bg-slate-500/10 text-slate-400 border border-slate-500/30' }
    default:
      return { label: 'EXPIRED', cls: 'bg-rose-500/10 text-rose-400 border border-rose-500/30' }
  }
}

const activeLike = (s?: EffectiveStatus | null) => s === 'active' || s === 'trialing' || s === 'cancelling'

export default function Subscriptions({ isClient = false }: { isClient?: boolean }) {
  const { profile, hasAdminAccess, isEditor } = useAuth()

  // ---------------------------------------------------------------- CLIENT STATE
  const [plans, setPlans] = useState<SubscriptionPlan[]>(COMPLIANCE_PLANS)
  const [mySubscription, setMySubscription] = useState<MySubscription | null>(null)
  const [loadingSub, setLoadingSub] = useState(true)
  const [myRequests, setMyRequests] = useState<PaymentRow[]>([])

  // "I have paid" request modal
  const [requestPlan, setRequestPlan] = useState<SubscriptionPlan | null>(null)

  // ---------------------------------------------------------------- ADMIN STATE
  const [activeSubTab, setActiveSubTab] = useState('subscribers')
  const [subscribers, setSubscribers] = useState<AdminSubscriber[]>([])
  const [adminPayments, setAdminPayments] = useState<PaymentRow[]>([])
  const [loadingAdmin, setLoadingAdmin] = useState(true)

  // Grant / Update plan modal (manual activation after receiving payment)
  const [showGrantModal, setShowGrantModal] = useState(false)
  const [grant, setGrant] = useState({
    userId: '',
    userName: '',
    planSlug: 'quarterly',
    startMode: 'today' as 'today' | 'extend',
    amount: '499',
    method: 'UPI',
    reference: '',
    notes: '',
    paymentRowId: '' as string | null,
  })
  const [granting, setGranting] = useState(false)

  // Revoke & reject confirmations
  const [revokeTarget, setRevokeTarget] = useState<AdminSubscriber['subscription'] | null>(null)
  const [revoking, setRevoking] = useState(false)
  const [rejectTarget, setRejectTarget] = useState<PaymentRow | null>(null)
  const [rejectReason, setRejectReason] = useState('')
  const [rejecting, setRejecting] = useState(false)
  const [extendingId, setExtendingId] = useState<string | null>(null)
  const [approvingId, setApprovingId] = useState<string | null>(null)
  const [justApproved, setJustApproved] = useState<{ name: string; until: string; link: string | null } | null>(null)

  // Coupon Management State (unchanged)
  const [coupons, setCoupons] = useState([
    { code: 'SUMMER50', discount: '50%', type: 'Percentage', status: 'Active' },
    { code: 'WELCOME10', discount: '₹100 Fixed', type: 'Fixed Amt', status: 'Active' },
    { code: 'VIPDEAL', discount: '30%', type: 'Percentage', status: 'Expired' },
  ])
  const [newCouponCode, setNewCouponCode] = useState('')
  const [newCouponDiscount, setNewCouponDiscount] = useState('')

  const handleAddCoupon = (e: React.FormEvent) => {
    e.preventDefault()
    if (!newCouponCode || !newCouponDiscount) return
    setCoupons((prev) => [
      ...prev,
      { code: newCouponCode.toUpperCase().trim(), discount: newCouponDiscount, type: 'Percentage', status: 'Active' },
    ])
    setNewCouponCode('')
    setNewCouponDiscount('')
    toast.success(`Coupon ${newCouponCode.toUpperCase().trim()} added!`)
  }

  const handleDeleteCoupon = (code: string) => {
    setCoupons((prev) => prev.filter((c) => c.code !== code))
    toast.success(`Coupon ${code} removed`)
  }

  const handleToggleCouponStatus = (code: string) => {
    setCoupons((prev) =>
      prev.map((c) => (c.code === code ? { ...c, status: c.status === 'Active' ? 'Expired' : 'Active' } : c))
    )
    toast.success(`Coupon status updated`)
  }

  // ---------------------------------------------------------------- DATA LOADING
  const loadClientData = async () => {
    try {
      const [fetchedPlans, mySub, requests] = await Promise.all([
        subscriptionService.getPlans(),
        subscriptionService.getMySubscription(),
        subscriptionService.getMyActivationRequests(),
      ])
      setPlans(fetchedPlans && fetchedPlans.length > 0 ? fetchedPlans : COMPLIANCE_PLANS)
      setMySubscription(mySub)
      setMyRequests(requests || [])
    } catch (err) {
      console.error('Failed to load subscription data', err)
    } finally {
      setLoadingSub(false)
    }
  }

  const loadAdminData = async () => {
    try {
      setLoadingAdmin(true)
      const [subs, payments] = await Promise.all([
        subscriptionService.getAllSubscribers(),
        subscriptionService.getAdminPayments(),
      ])
      setSubscribers(subs || [])
      setAdminPayments((payments as PaymentRow[]) || [])
    } catch (err) {
      toast.error('Failed to load billing data: ' + errMsg(err))
    } finally {
      setLoadingAdmin(false)
    }
  }

  useEffect(() => {
    if (isClient) {
      loadClientData()
    } else if (hasAdminAccess) {
      loadAdminData()
    }
  }, [isClient, hasAdminAccess])

  // A waiting customer sees the new plan without reloading
  const hasWaitingRequest = myRequests.some((r) => r.status === 'created')
  useEffect(() => {
    if (!isClient || !hasWaitingRequest) return
    const t = setInterval(() => void loadClientData(), 20000)
    return () => clearInterval(t)
  }, [isClient, hasWaitingRequest])

  // Keep the request queue fresh while the page is open
  const refreshPayments = useCallback(async () => {
    const rows = await subscriptionService.getAdminPayments()
    if (rows.length) setAdminPayments(rows)
  }, [])

  useEffect(() => {
    if (isClient || !hasAdminAccess) return
    const t = setInterval(() => void refreshPayments(), 30000)
    return () => clearInterval(t)
  }, [isClient, hasAdminAccess, refreshPayments])

  // ---------------------------------------------------------------- CLIENT HANDLERS
  const openRequestModal = (plan: SubscriptionPlan) => {
    // Duplicate pending request for the same plan?
    const pendingDuplicate = myRequests.some(
      (r) => r.status === 'created'
    )
    if (pendingDuplicate) {
      toast.info('We are still checking your last payment. Your plan starts as soon as it is confirmed.')
      return
    }
    setRequestPlan(plan)
  }

  // ---------------------------------------------------------------- ADMIN HANDLERS
  const welcomeLink = (p: PaymentRow, until: string) =>
    whatsappLink(
      p.profiles?.phone,
      `Hi ${p.profiles?.full_name || ''}, welcome to Zonal Edge! Your ${p.metadata?.plan_name || 'plan'} is active until ${fmtDate(until)}. Sign in with ${p.profiles?.email} at ${window.location.origin}/login`
    )

  const handleApprove = async (request: PaymentRow) => {
    setApprovingId(request.id)
    try {
      const until = await paymentService.approve(request.id)
      const name = request.profiles?.full_name || request.profiles?.email || 'Subscriber'
      toast.success(`${name} is active until ${fmtDate(until)}.`)
      setJustApproved({ name, until, link: welcomeLink(request, until) })
      await loadAdminData()
    } catch (err) {
      toast.error(errMsg(err))
      await refreshPayments()
    } finally {
      setApprovingId(null)
    }
  }

  const handleViewProof = async (path: string) => {
    // Open the tab right away: browsers block pop-ups opened after a network call
    const tab = window.open('', '_blank')
    try {
      const url = await paymentService.getProofUrl(path)
      if (tab) {
        tab.opener = null
        tab.location.href = url
      } else {
        toast.error('Allow pop-ups to view the screenshot.')
      }
    } catch (err) {
      tab?.close()
      toast.error('Could not open the screenshot: ' + errMsg(err))
    }
  }

  const planPrice = (slug: string) => plans.find((p) => p.slug === slug)?.price ?? 0

  const openGrantModal = (user?: AdminSubscriber | null, request?: PaymentRow | null) => {
    if (request) {
      // Confirming a subscriber's "I have paid" request - prefill everything
      setGrant({
        userId: request.user_id,
        userName: request.profiles?.full_name || request.profiles?.email || 'Subscriber',
        planSlug: request.metadata?.plan_slug || 'quarterly',
        startMode: activeLike(
          subscribers.find((s) => s.user_id === request.user_id)?.subscription?.effective_status
        )
          ? 'extend'
          : 'today',
        amount: String(request.amount ?? planPrice(request.metadata?.plan_slug || 'quarterly')),
        method: request.metadata?.method || 'UPI',
        reference: request.metadata?.reference || '',
        notes: `Confirmed request ${request.id.slice(0, 8)}`,
        paymentRowId: request.id,
      })
    } else if (user) {
      const curSlug = user.subscription?.plan_slug || 'free-trial'
      // Default to the current paid plan; unknown/legacy slugs fall back to quarterly
      const initialSlug = ['quarterly', 'annual'].includes(curSlug) ? curSlug : 'quarterly'
      setGrant({
        userId: user.user_id,
        userName: user.full_name || user.email,
        planSlug: initialSlug,
        startMode: activeLike(user.subscription?.effective_status) ? 'extend' : 'today',
        amount: String(planPrice(initialSlug)),
        method: 'UPI',
        reference: '',
        notes: '',
        paymentRowId: null,
      })
    } else {
      setGrant({
        userId: '',
        userName: '',
        planSlug: 'quarterly',
        startMode: 'today',
        amount: String(planPrice('quarterly')),
        method: 'UPI',
        reference: '',
        notes: '',
        paymentRowId: null,
      })
    }
    setShowGrantModal(true)
  }

  /** Preview the resulting expiry date for the current grant modal selections. */
  const grantPreviewEnd = () => {
    const sub = subscribers.find((s) => s.user_id === grant.userId)
    const curEnd = sub?.subscription?.current_period_end
      ? new Date(sub.subscription.current_period_end)
      : null
    const start =
      grant.startMode === 'extend' && curEnd && curEnd > new Date() ? curEnd : new Date()
    return computePeriodEnd(grant.planSlug, start)
  }

  const handleGrant = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!grant.userId) {
      toast.error('Select a subscriber first.')
      return
    }
    setGranting(true)
    try {
      const end = grantPreviewEnd()
      await subscriptionService.grantSubscription({
        userId: grant.userId,
        planSlug: grant.planSlug,
        startMode: grant.startMode,
        amount: grant.amount === '' ? undefined : Number(grant.amount),
        method: grant.method,
        reference: grant.reference,
        notes: grant.notes,
        paymentRowId: grant.paymentRowId || undefined,
      })
      toast.success(
        `${grant.userName || 'Subscriber'} activated on the ${grant.planSlug} plan until ${fmtDate(
          end.toISOString()
        )}.`
      )
      setShowGrantModal(false)
      await loadAdminData()
    } catch (err) {
      toast.error(errMsg(err) || 'Failed to update subscription')
    } finally {
      setGranting(false)
    }
  }

  const handleQuickExtend = async (user: AdminSubscriber, days: number) => {
    setExtendingId(user.user_id)
    try {
      const newEnd = await subscriptionService.extendSubscription(user.user_id, days)
      toast.success(`${user.full_name}'s plan extended to ${fmtDate(newEnd.toISOString())}.`)
      await loadAdminData()
    } catch (err) {
      toast.error(errMsg(err) || 'Failed to extend subscription')
    } finally {
      setExtendingId(null)
    }
  }

  const handleRevoke = async () => {
    if (!revokeTarget) return
    setRevoking(true)
    try {
      await subscriptionService.revokeSubscription(revokeTarget.id)
      toast.success('Subscription revoked. The subscriber no longer has paid access.')
      setRevokeTarget(null)
      await loadAdminData()
    } catch (err) {
      toast.error(errMsg(err) || 'Failed to revoke subscription')
    } finally {
      setRevoking(false)
    }
  }

  const handleRejectRequest = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!rejectTarget) return
    setRejecting(true)
    try {
      await subscriptionService.rejectPaymentRequest(rejectTarget.id, rejectReason)
      toast.success('Request declined. The subscriber has been notified.')
      setRejectTarget(null)
      setRejectReason('')
      await loadAdminData()
    } catch (err) {
      toast.error(errMsg(err) || 'Failed to decline request')
    } finally {
      setRejecting(false)
    }
  }

  // If Editor is viewing the admin subscriptions page, block access:
  if (!isClient && isEditor && !hasAdminAccess) {
    return (
      <div className="p-8 rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-secondary)] text-center max-w-xl mx-auto space-y-4">
        <div className="w-12 h-12 rounded-full bg-amber-500/10 text-amber-400 flex items-center justify-center mx-auto">
          <Lock size={24} />
        </div>
        <h2 className="text-lg font-bold text-[var(--text-primary)]">Restricted Access</h2>
        <p className="text-xs text-[var(--text-secondary)] leading-relaxed">
          Customer subscription data and payment revenue records are confidential and restricted to the Super Administrator.
        </p>
        <Link
          to="/dashboard"
          className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-[var(--accent-indigo)] text-white text-xs font-semibold hover:brightness-110"
        >
          Return to Dashboard
        </Link>
      </div>
    )
  }

  // ============================================================================
  // SUBSCRIBER CLIENT VIEW
  // ============================================================================
  if (isClient) {
    const eff = mySubscription?.effective_status
    const chip = mySubscription ? statusChip(eff!) : statusChip('none')
    const isActive = activeLike(eff)
    const planName = mySubscription?.plan_name || 'No Active Plan'

    const startDate = mySubscription?.current_period_start
    const endDate = mySubscription?.current_period_end
    const daysLeft = mySubscription?.days_remaining ?? 0

    // Progress across the plan's full length
    const periodDays = mySubscription?.plan_slug === 'annual' ? 365 : 90
    const progress = mySubscription && isActive ? Math.min(100, (daysLeft / periodDays) * 100) : 0

    return (
      <motion.div variants={containerVariants} initial="hidden" animate="show" className="space-y-6">
        <div>
          <h1 className="text-xl font-bold text-[var(--text-primary)]">My Subscription & Profile</h1>
          <p className="text-xs mt-1 text-[var(--text-muted)]">
            Manage your active plan, track validity dates, or upgrade your membership.
          </p>
        </div>

        {/* Current Subscription Card */}
        <motion.div
          variants={itemVariants}
          className="p-5 sm:p-6 rounded-2xl border bg-[var(--bg-secondary)] border-[var(--border-subtle)] shadow-sm space-y-4"
        >
          {loadingSub ? (
            <div className="flex items-center justify-center py-8">
              <Loader2 className="animate-spin text-[var(--accent-indigo)]" />
            </div>
          ) : (
            <>
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-4 border-b border-[var(--border-subtle)]">
                <div>
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="text-base sm:text-lg font-bold text-[var(--text-primary)]">{planName}</span>
                    <span className={`px-2.5 py-0.5 rounded-full text-[10px] font-extrabold uppercase tracking-wider ${chip.cls}`}>
                      {chip.label}
                    </span>
                    {mySubscription?.is_paid && (
                      <span className="px-2.5 py-0.5 rounded-full text-[10px] font-extrabold uppercase tracking-wider bg-emerald-500/10 text-emerald-300 border border-emerald-500/30 flex items-center gap-1">
                        <BadgeCheck size={11} /> Paid
                      </span>
                    )}
                  </div>
                  <p className="text-xs text-[var(--text-muted)] mt-1">
                    Account Email: <strong className="text-[var(--text-secondary)]">{profile?.email}</strong>
                    {mySubscription && !mySubscription.has_no_plan && (
                      <span className="block mt-0.5 text-[10px]">
                        Activated manually by the Zonal Edge team after payment verification.
                      </span>
                    )}
                  </p>
                </div>

                {eff === 'none' && (
                  <a
                    href={MANUAL_PAYMENT.whatsappUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="px-3.5 py-1.5 rounded-lg bg-emerald-500 text-white text-xs font-bold hover:bg-emerald-600 transition-all self-start sm:self-auto flex items-center gap-1.5 shadow-md"
                  >
                    <Send size={13} />
                    Subscribe via WhatsApp
                  </a>
                )}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 pt-1">
                <div className="p-3 rounded-xl bg-[var(--bg-tertiary)] border border-[var(--border-subtle)]">
                  <span className="text-[10px] text-[var(--text-muted)] font-semibold uppercase block">Start Date</span>
                  <div className="flex items-center gap-1.5 mt-1 text-xs font-mono font-bold text-[var(--text-primary)]">
                    <Calendar size={13} className="text-indigo-400" />
                    <span>{eff === 'none' ? '—' : fmtDate(startDate)}</span>
                  </div>
                </div>

                <div className="p-3 rounded-xl bg-[var(--bg-tertiary)] border border-[var(--border-subtle)]">
                  <span className="text-[10px] text-[var(--text-muted)] font-semibold uppercase block">Expiry / End Date</span>
                  <div className="flex items-center gap-1.5 mt-1 text-xs font-mono font-bold text-[var(--text-primary)]">
                    <Clock size={13} className="text-amber-400" />
                    <span>{eff === 'none' ? '—' : fmtDate(endDate)}</span>
                  </div>
                </div>

                <div className="p-3 rounded-xl bg-[var(--bg-tertiary)] border border-[var(--border-subtle)]">
                  <span className="text-[10px] text-[var(--text-muted)] font-semibold uppercase block">Days Remaining</span>
                  <div
                    className={`flex items-center gap-1.5 mt-1 text-xs font-mono font-bold ${
                      eff === 'none'
                        ? 'text-[var(--text-muted)]'
                        : !isActive
                        ? 'text-rose-400'
                        : daysLeft <= 3
                        ? 'text-amber-400'
                        : 'text-emerald-400'
                    }`}
                  >
                    <Hourglass size={13} />
                    <span>
                      {eff === 'none'
                        ? 'No active plan'
                        : isActive
                        ? `${daysLeft} day${daysLeft === 1 ? '' : 's'}`
                        : eff === 'cancelled'
                        ? 'Ended'
                        : 'Expired'}
                    </span>
                  </div>
                </div>
              </div>

              {/* Validity progress bar */}
              {isActive && (
                <div className="space-y-1.5">
                  <div className="flex justify-between text-[10px] text-[var(--text-muted)] font-semibold uppercase">
                    <span>Plan validity</span>
                    <span>{Math.round(progress)}%</span>
                  </div>
                  <div className="h-2 rounded-full bg-[var(--bg-tertiary)] border border-[var(--border-subtle)] overflow-hidden">
                    <motion.div
                      initial={{ width: 0 }}
                      animate={{ width: `${progress}%` }}
                      transition={{ duration: 0.8, ease: 'easeOut' }}
                      className={`h-full rounded-full ${
                        progress < 25 ? 'bg-gradient-to-r from-amber-500 to-orange-500' : 'bg-gradient-to-r from-emerald-500 to-teal-500'
                      }`}
                    />
                  </div>
                </div>
              )}

              {/* No plan yet - invite to subscribe via WhatsApp */}
              {eff === 'none' && (
                <div className="p-3.5 rounded-xl border border-indigo-500/30 bg-indigo-500/10 text-xs text-indigo-200 leading-relaxed flex items-start gap-3">
                  <HandCoins size={16} className="text-indigo-400 shrink-0 mt-0.5" />
                  <div>
                    <strong className="text-white block font-semibold mb-0.5">No active plan yet</strong>
                    You don't have an active subscription. Choose a plan below, pay by UPI and send us the
                    UTR number. We activate it after checking the payment.
                  </div>
                </div>
              )}

              {/* Expired notice */}
              {(eff === 'expired' || eff === 'cancelled') && (
                <div className="p-3.5 rounded-xl border border-rose-500/30 bg-rose-500/10 text-xs text-rose-200 leading-relaxed flex items-start gap-3">
                  <AlertTriangle size={16} className="text-rose-400 shrink-0 mt-0.5" />
                  <div>
                    <strong className="text-white block font-semibold mb-0.5">
                      {eff === 'cancelled' ? 'Subscription Cancelled' : 'Subscription Expired'}
                    </strong>
                    Your paid analytical access has ended. Daily zones, liquidation levels, and OI models are paused.
                    Pay for a plan below and request activation — our team will restore your access after verification.
                  </div>
                </div>
              )}
            </>
          )}
        </motion.div>

        {/* Manual Payment Instructions */}
        <motion.div
          variants={itemVariants}
          className="p-4 sm:p-5 rounded-xl border border-emerald-500/30 bg-emerald-500/5 text-xs leading-relaxed space-y-3"
        >
          <div className="flex items-center gap-2 text-emerald-400 font-bold uppercase tracking-wider">
            <HandCoins size={15} />
            <span>How to pay</span>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            {[
              {
                n: 1,
                title: 'Pay by UPI',
                body: 'Choose a plan below and scan the QR code with any UPI app.',
              },
              {
                n: 2,
                title: 'Send the details',
                body: 'Enter the UTR number and attach your payment screenshot.',
              },
              {
                n: 3,
                title: 'We verify & activate',
                body: 'We check the payment and your plan goes live. Renewing early adds to your current expiry.',
              },
            ].map((step) => (
              <div key={step.n} className="p-3 rounded-xl bg-[var(--bg-secondary)] border border-[var(--border-subtle)]">
                <span className="w-5 h-5 rounded-full bg-emerald-500/15 text-emerald-400 text-[10px] font-black flex items-center justify-center">
                  {step.n}
                </span>
                <span className="block text-[11px] font-bold text-[var(--text-primary)] mt-1.5">{step.title}</span>
                <span className="block text-[10px] text-[var(--text-muted)] mt-0.5">{step.body}</span>
              </div>
            ))}
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2 p-3 rounded-xl bg-[var(--bg-secondary)] border border-[var(--border-subtle)]">
            <p className="text-[10px] text-[var(--text-muted)]">
              No online gateway is used — payments are collected manually by the Zonal Edge team and your subscription
              is activated by an administrator after verification.
            </p>
            <a
              href={MANUAL_PAYMENT.whatsappUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-emerald-500 text-white text-[10px] font-bold hover:bg-emerald-600 transition-colors shadow-md shrink-0"
            >
              <Send size={12} />
              {MANUAL_PAYMENT.whatsappLabel}
            </a>
          </div>
        </motion.div>

        {/* My Activation Requests */}
        {myRequests.length > 0 && (
          <motion.div variants={itemVariants} className="p-4 sm:p-5 rounded-2xl border bg-[var(--bg-secondary)] border-[var(--border-subtle)] space-y-3">
            <div className="flex items-center gap-2">
              <Send size={14} className="text-[var(--accent-indigo)]" />
              <h3 className="text-sm font-bold text-[var(--text-primary)]">My Payment / Activation Requests</h3>
            </div>
            <div className="space-y-2">
              {myRequests.map((r) => {
                const pending = r.status === 'created'
                const ok = r.status === 'captured'
                return (
                  <div
                    key={r.id}
                    className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 p-3 rounded-xl bg-[var(--bg-tertiary)] border border-[var(--border-subtle)]"
                  >
                    <div>
                      <span className="text-xs font-bold text-[var(--text-primary)]">
                        {r.metadata?.plan_name || 'Plan'} · ₹{Number(r.amount).toLocaleString('en-IN')}
                      </span>
                      <span className="block text-[10px] text-[var(--text-muted)] mt-0.5">
                        via {r.metadata?.method || '—'}
                        {r.metadata?.reference ? ` · Ref: ${r.metadata.reference}` : ''} ·{' '}
                        {new Date(r.created_at).toLocaleString('en-GB', {
                          day: '2-digit',
                          month: 'short',
                          hour: '2-digit',
                          minute: '2-digit',
                        })}
                      </span>
                    </div>
                    <span
                      className={`px-2.5 py-0.5 rounded-full text-[10px] font-extrabold uppercase tracking-wider w-fit ${
                        pending
                          ? 'bg-amber-500/10 text-amber-400 border border-amber-500/30'
                          : ok
                          ? 'bg-emerald-500/10 text-emerald-400 border border-emerald-500/30'
                          : 'bg-rose-500/10 text-rose-400 border border-rose-500/30'
                      }`}
                    >
                      {pending ? 'Pending verification' : ok ? 'Activated' : 'Declined'}
                    </span>
                  </div>
                )
              })}
            </div>
          </motion.div>
        )}

        {/* Products & Plans Grid (Manual payment - INR) */}
        <div className="space-y-3 pt-2">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <h2 className="text-lg font-bold text-[var(--text-primary)]">Available Subscription Plans</h2>
            <span className="text-xs text-[var(--text-muted)]">All prices displayed in Indian Rupees (INR)</span>
          </div>

          <motion.div variants={itemVariants} className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            {plans.map((plan) => {
              const isCurrent =
                activeLike(mySubscription?.effective_status) && mySubscription?.plan_slug === plan.slug
              return (
                <div
                  key={plan.id}
                  className={`p-5 rounded-2xl border flex flex-col justify-between transition-all relative ${
                    plan.slug === 'annual'
                      ? 'bg-indigo-500/10 border-indigo-500/40 shadow-lg'
                      : 'bg-[var(--bg-secondary)] border-[var(--border-subtle)]'
                  }`}
                >
                  {plan.slug === 'annual' && (
                    <div className="absolute -top-2.5 right-4">
                      <span className="px-2.5 py-0.5 bg-gradient-to-r from-indigo-500 to-purple-500 text-white text-[9px] font-black rounded-full uppercase tracking-wider shadow">
                        BEST VALUE
                      </span>
                    </div>
                  )}

                  <div>
                    <h3 className="text-base font-bold text-[var(--text-primary)] mb-1">{plan.name}</h3>
                    <p className="text-[11px] text-[var(--text-muted)] mb-3 min-h-[32px] leading-tight">
                      {plan.description}
                    </p>

                    <div className="flex items-baseline gap-1 mb-4 pb-3 border-b border-[var(--border-subtle)]">
                      <span className="text-2xl sm:text-3xl font-extrabold text-[var(--text-primary)]">
                        ₹{plan.price.toLocaleString('en-IN')}
                      </span>
                      <span className="text-[11px] text-[var(--text-muted)]">/{plan.billing_interval}</span>
                    </div>

                    <div className="space-y-2 mb-6">
                      {plan.features?.map((feature: string, idx: number) => (
                        <div key={idx} className="flex items-start gap-2 text-xs text-[var(--text-secondary)]">
                          <CheckCircle2 size={13} className="text-emerald-400 shrink-0 mt-0.5" />
                          <span className="leading-tight">{feature}</span>
                        </div>
                      ))}
                    </div>
                  </div>

                  <div>
                    <button
                      onClick={() => openRequestModal(plan)}
                      className={`w-full py-2.5 rounded-xl text-xs font-bold transition-all flex items-center justify-center gap-2 ${
                        plan.slug === 'annual'
                          ? 'bg-[var(--accent-indigo)] text-white hover:brightness-110 shadow-md'
                          : 'bg-[var(--bg-tertiary)] text-white border border-[var(--border-subtle)] hover:border-[var(--accent-indigo)]'
                      } disabled:opacity-60`}
                    >
                      {isCurrent ? 'Renew this plan' : isActive ? 'Switch to this plan' : 'Pay & activate'}
                    </button>
                    <p className="text-[9px] text-center text-[var(--text-muted)] mt-1.5">
                      Pay by UPI · We activate it after checking the payment
                    </p>
                  </div>
                </div>
              )
            })}
          </motion.div>
        </div>

        {/* MANDATORY PRE-CHECKOUT COMPLIANCE POLICIES */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-4">
          {/* Refund Policy Card */}
          <div className="p-5 rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-secondary)] space-y-2">
            <div className="flex items-center gap-2 text-rose-400 font-bold text-xs uppercase tracking-wider">
              <RotateCcw size={14} />
              <span>Return & Refund Policy</span>
            </div>
            <p className="text-xs text-[var(--text-secondary)] leading-relaxed italic bg-[var(--bg-tertiary)] p-3 rounded-xl border border-[var(--border-subtle)]">
              “All purchases and subscription payments made on Zonal Edge are final and non-refundable. Once a purchase is completed, no refunds will be issued. Users are advised to review the subscription plan and service details carefully before making a payment.”
            </p>
            <div className="text-[11px] text-[var(--text-muted)] flex justify-between items-center pt-1">
              <span>Non-refundable digital analytics.</span>
              <Link to="/refund-policy" className="text-[var(--accent-indigo)] hover:underline">
                Read Full Refund Policy &rarr;
              </Link>
            </div>
          </div>

          {/* Cancellation Policy Card */}
          <div className="p-5 rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-secondary)] space-y-2">
            <div className="flex items-center gap-2 text-amber-400 font-bold text-xs uppercase tracking-wider">
              <Clock size={14} />
              <span>Cancellation Policy</span>
            </div>
            <p className="text-xs text-[var(--text-secondary)] leading-relaxed italic bg-[var(--bg-tertiary)] p-3 rounded-xl border border-[var(--border-subtle)]">
              “Subscriptions are available for three or twelve months and will automatically cancel at the end of the selected subscription term. The free cancellation policy does not apply. No further action is required to cancel your subscription.”
            </p>
            <div className="text-[11px] text-[var(--text-muted)] flex justify-between items-center pt-1">
              <span>Plans end automatically at term expiry.</span>
              <Link to="/cancellation-policy" className="text-[var(--accent-indigo)] hover:underline">
                Read Cancellation Terms &rarr;
              </Link>
            </div>
          </div>
        </div>

        {/* "I Have Paid" Request Modal */}
        <AnimatePresence>
          {requestPlan && (
            <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/75 backdrop-blur-sm">
              <motion.div
                initial={{ opacity: 0, scale: 0.95 }}
                animate={{ opacity: 1, scale: 1 }}
                exit={{ opacity: 0, scale: 0.95 }}
                className="w-full max-w-md rounded-2xl border p-6 bg-[var(--bg-secondary)] border-[var(--border-subtle)] shadow-2xl space-y-4 max-h-[90vh] overflow-y-auto"
              >
                <div className="flex items-center gap-2 text-emerald-400">
                  <HandCoins size={20} />
                  <h3 className="text-base font-bold text-white">Pay for {requestPlan.name}</h3>
                </div>

                <PaymentPanel initialPlan={requestPlan.slug} onSubmitted={() => void loadClientData()} />
                <button
                  type="button"
                  onClick={() => setRequestPlan(null)}
                  className="w-full py-2 rounded-lg text-xs font-semibold bg-[var(--bg-tertiary)] border border-[var(--border-subtle)] text-[var(--text-secondary)] hover:text-white"
                >
                  Close
                </button>
              </motion.div>
            </div>
          )}
        </AnimatePresence>
      </motion.div>
    )
  }

  // ============================================================================
  // SUPER ADMIN BILLING MANAGEMENT VIEW (100% manual - no gateway)
  // ============================================================================
  const pendingRequests = adminPayments.filter((p) => p.status === 'created')
  const settledPayments = adminPayments.filter((p) => p.status !== 'created')
  const paidActiveCount = subscribers.filter(
    (s) => s.subscription && s.subscription.effective_status === 'active'
  ).length
  const trialsCount = subscribers.filter((s) => !s.subscription).length
  const expiringSoon = subscribers.filter(
    (s) =>
      s.subscription &&
      activeLike(s.subscription.effective_status) &&
      s.subscription.days_remaining > 0 &&
      s.subscription.days_remaining <= 7
  ).length

  const subTabs: { id: string; label: string; badge?: number }[] = [
    { id: 'subscribers', label: 'Subscribers' },
    {
      id: 'requests',
      label: 'Payment Requests',
      badge: pendingRequests.length,
    },
    { id: 'payments', label: 'Payments History' },
    { id: 'payment-details', label: 'Payment Details' },
    { id: 'coupon-management', label: 'Coupon management' },
  ]

  return (
    <motion.div variants={containerVariants} initial="hidden" animate="show" className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-[var(--text-primary)]">Subscription & Billing Management</h1>
          <p className="text-xs mt-1 text-[var(--text-muted)]">
            Manual billing — verify payments you received, then grant, extend or revoke subscriber plans.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={async () => {
              try {
                const rows = await userService.getAllUsersForExport()
                exportUsersToCSV(rows, 'zonal-edge-subscribers')
                toast.success(`Exported ${rows.length} subscribers to CSV`)
              } catch (e) {
                toast.error('Export failed: ' + errMsg(e))
              }
            }}
            className="flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-semibold bg-emerald-500/10 border border-emerald-500/30 text-emerald-300 hover:bg-emerald-500/20"
          >
            <Download size={14} />
            <span>Export CSV</span>
          </button>
          <button
            type="button"
            onClick={async () => {
              try {
                const rows = await userService.getAllUsersForExport()
                exportUsersToPDF(rows, 'zonal-edge-subscribers')
                toast.success(`Exported ${rows.length} subscribers to PDF`)
              } catch (e) {
                toast.error('Export failed: ' + errMsg(e))
              }
            }}
            className="flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-semibold bg-amber-500/10 border border-amber-500/30 text-amber-300 hover:bg-amber-500/20"
          >
            <FileText size={14} />
            <span>Export PDF</span>
          </button>
          <button
            onClick={() => openGrantModal(null, null)}
            className="flex items-center justify-center gap-2 px-4 py-2 rounded-lg text-xs font-bold bg-[var(--accent-indigo)] text-white hover:brightness-110 transition-all shadow-md"
          >
            <Plus size={15} />
            <span>Grant Subscription</span>
          </button>
        </div>
      </div>

      {/* Quick Metrics Bar */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        <div className="p-3.5 rounded-xl border bg-[var(--bg-secondary)] border-[var(--border-subtle)]">
          <span className="text-[10px] uppercase font-bold text-[var(--text-muted)] block">Total Users</span>
          <h4 className="text-xl font-mono font-bold text-[var(--text-primary)] mt-0.5">{subscribers.length}</h4>
        </div>
        <div className="p-3.5 rounded-xl border bg-[var(--bg-secondary)] border-[var(--border-subtle)]">
          <span className="text-[10px] uppercase font-bold text-[var(--text-muted)] block">Active Paid</span>
          <h4 className="text-xl font-mono font-bold text-emerald-400 mt-0.5">{paidActiveCount}</h4>
        </div>
        <div className="p-3.5 rounded-xl border bg-[var(--bg-secondary)] border-[var(--border-subtle)]">
          <span className="text-[10px] uppercase font-bold text-[var(--text-muted)] block">Without Plan</span>
          <h4 className="text-xl font-mono font-bold text-[var(--accent-indigo)] mt-0.5">{trialsCount}</h4>
        </div>
        <div className="p-3.5 rounded-xl border bg-[var(--bg-secondary)] border-[var(--border-subtle)]">
          <span className="text-[10px] uppercase font-bold text-[var(--text-muted)] block">Pending Requests</span>
          <h4 className="text-xl font-mono font-bold text-amber-400 mt-0.5">{pendingRequests.length}</h4>
        </div>
      </div>

      {/* Horizontal Sub-tabs Bar */}
      <motion.div
        variants={itemVariants}
        className="flex flex-wrap items-center gap-1.5 p-1 rounded-lg bg-[var(--bg-tertiary)] border border-[var(--border-subtle)] w-fit mb-2"
      >
        {subTabs.map((sub) => {
          const isSubActive = activeSubTab === sub.id
          return (
            <button
              key={sub.id}
              onClick={() => setActiveSubTab(sub.id)}
              className="px-4 py-1.5 rounded-md text-sm font-medium transition-all duration-200 flex items-center gap-1.5"
              style={{
                backgroundColor: isSubActive ? 'var(--accent-indigo)' : 'transparent',
                color: isSubActive ? '#fff' : 'var(--text-secondary)',
              }}
            >
              {sub.label}
              {sub.badge != null && sub.badge > 0 && (
                <span
                  className={`px-1.5 py-0.5 rounded-full text-[9px] font-black ${
                    isSubActive ? 'bg-white/25 text-white' : 'bg-amber-500/20 text-amber-400'
                  }`}
                >
                  {sub.badge}
                </span>
              )}
            </button>
          )
        })}
      </motion.div>

      {/* Details Area */}
      <AnimatePresence mode="wait">
        <motion.div
          key={activeSubTab}
          initial={{ opacity: 0, y: 10 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: -10 }}
          transition={{ duration: 0.2 }}
          className="rounded-xl border p-4 sm:p-6 bg-[var(--bg-secondary)] border-[var(--border-subtle)] space-y-6"
        >
          {/* ---------------------------------------------------------------- SUBSCRIBERS */}
          {activeSubTab === 'subscribers' && (
            <div className="space-y-4">
              <div className="pb-4 border-b border-[var(--border-subtle)] flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
                <div>
                  <h3 className="text-sm font-semibold text-[var(--text-primary)]">Subscriber Plans & Validity</h3>
                  <p className="text-[10px] text-[var(--text-muted)] mt-0.5">
                    After receiving payment manually (UPI / bank transfer / cash), grant or extend the subscriber's plan here.
                  </p>
                </div>
              </div>

              {loadingAdmin ? (
                <div className="py-10 flex justify-center">
                  <Loader2 className="animate-spin text-[var(--accent-indigo)]" />
                </div>
              ) : (
                <div className="overflow-x-auto rounded-lg border border-[var(--border-subtle)]">
                  <table className="w-full text-left text-xs bg-[var(--bg-tertiary)] min-w-[860px]">
                    <thead>
                      <tr className="border-b border-[var(--border-subtle)] bg-[var(--bg-secondary)] text-[var(--text-muted)]">
                        <th className="p-3">Subscriber</th>
                        <th className="p-3">Mobile</th>
                        <th className="p-3">Created</th>
                        <th className="p-3">Plan</th>
                        <th className="p-3">Status</th>
                        <th className="p-3">Expiry</th>
                        <th className="p-3 text-right">Actions</th>
                      </tr>
                    </thead>
                    <tbody>
                      {subscribers.length > 0 ? (
                        subscribers.map((s) => {
                          const sub = s.subscription
                          // Users with no subscription row have never been granted a plan
                          const eff: EffectiveStatus = sub ? sub.effective_status : 'none'
                          const chip = statusChip(eff)
                          const isRunning = activeLike(eff)
                          return (
                            <tr
                              key={s.user_id}
                              className="border-b border-[var(--border-subtle)] text-[var(--text-secondary)] hover:bg-[var(--bg-secondary)]/50"
                            >
                              <td className="p-3">
                                <div className="font-semibold text-[var(--text-primary)]">{s.full_name}</div>
                                <div className="font-mono text-[10px] text-[var(--text-muted)]">{s.email}</div>
                              </td>
                              <td className="p-3 font-mono text-[11px] text-[var(--text-primary)]">
                                {s.phone || '—'}
                              </td>
                              <td className="p-3 font-mono text-[11px] whitespace-nowrap">
                                <div className="text-[var(--text-primary)]">{formatISTDate(s.created_at)}</div>
                                <div className="text-[10px] text-[var(--text-muted)]">{formatISTTime(s.created_at)}</div>
                              </td>
                              <td className="p-3">
                                <div className="font-semibold text-[var(--text-primary)]">
                                  {sub ? sub.plan_name : '—'}
                                </div>
                                {sub && Number(sub.price) > 0 && (
                                  <div className="font-mono text-[10px] text-[var(--text-muted)]">
                                    ₹{Number(sub.price).toLocaleString('en-IN')}
                                  </div>
                                )}
                              </td>
                              <td className="p-3">
                                <span className={`px-2 py-0.5 rounded-full text-[9px] font-extrabold uppercase tracking-wider ${chip.cls}`}>
                                  {chip.label}
                                </span>
                              </td>
                              <td className="p-3">
                                <div className="font-mono text-[11px] text-[var(--text-primary)]">
                                  {sub ? fmtDate(sub.current_period_end) : '—'}
                                </div>
                                {sub && (
                                  <div
                                    className={`text-[10px] font-mono mt-0.5 ${
                                      !isRunning
                                        ? 'text-rose-400'
                                        : sub.days_remaining <= 7
                                        ? 'text-amber-400'
                                        : 'text-emerald-400'
                                    }`}
                                  >
                                    {isRunning ? `${sub.days_remaining} day${sub.days_remaining === 1 ? '' : 's'} left` : '—'}
                                  </div>
                                )}
                              </td>
                              <td className="p-3">
                                <div className="flex flex-wrap items-center justify-end gap-1.5">
                                  <button
                                    onClick={() => openGrantModal(s, null)}
                                    className="text-[10px] font-bold px-2.5 py-1 rounded bg-[var(--accent-indigo)] text-white hover:brightness-110 flex items-center gap-1"
                                  >
                                    <Plus size={11} />
                                    {sub ? 'Change Plan' : 'Grant Plan'}
                                  </button>
                                  {isRunning && (
                                    <>
                                      <button
                                        onClick={() => handleQuickExtend(s, 30)}
                                        disabled={extendingId === s.user_id}
                                        className="text-[10px] font-bold px-2.5 py-1 rounded bg-[var(--bg-secondary)] border border-[var(--border-subtle)] hover:text-white flex items-center gap-1 disabled:opacity-50"
                                      >
                                        {extendingId === s.user_id ? (
                                          <Loader2 size={11} className="animate-spin" />
                                        ) : (
                                          <Clock size={11} />
                                        )}
                                        +30d
                                      </button>
                                      <button
                                        onClick={() => setRevokeTarget(sub)}
                                        className="text-[10px] font-bold px-2.5 py-1 rounded bg-rose-500/10 border border-rose-500/30 text-rose-300 hover:bg-rose-500/20 flex items-center gap-1"
                                      >
                                        <Ban size={11} />
                                        Revoke
                                      </button>
                                    </>
                                  )}
                                </div>
                              </td>
                            </tr>
                          )
                        })
                      ) : (
                        <tr>
                          <td colSpan={7} className="p-6 text-center text-[var(--text-muted)]">
                            No registered users yet.
                          </td>
                        </tr>
                      )}
                    </tbody>
                  </table>
                </div>
              )}

              {expiringSoon > 0 && (
                <div className="p-3 rounded-xl border border-amber-500/30 bg-amber-500/10 text-[11px] text-amber-200 flex items-center gap-2">
                  <AlertTriangle size={14} className="text-amber-400 shrink-0" />
                  {expiringSoon} subscriber{expiringSoon === 1 ? '' : 's'} expire within 7 days — remind them to renew.
                </div>
              )}
            </div>
          )}

          {/* -------------------------------------------------------- PAYMENT REQUESTS */}
          {activeSubTab === 'requests' && (
            <div className="space-y-4">
              <div className="pb-4 border-b border-[var(--border-subtle)]">
                <h3 className="text-sm font-semibold text-[var(--text-primary)]">Pending Payment Verifications</h3>
                <p className="text-[10px] text-[var(--text-muted)] mt-0.5">
                  First check that the UTR and amount are in your bank or UPI app, because screenshots can be faked.
                  Approve then unlocks the account and starts the plan.
                </p>
              </div>

              {justApproved && (
                <div className="p-3 rounded-xl border border-emerald-500/30 bg-emerald-500/10 text-xs text-emerald-200 flex flex-wrap items-center justify-between gap-2">
                  <span>
                    <strong>{justApproved.name}</strong> is active until {fmtDate(justApproved.until)}.
                  </span>
                  {justApproved.link ? (
                    <a
                      href={justApproved.link}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="px-3 py-1.5 rounded-lg bg-emerald-600 text-white font-bold flex items-center gap-1.5 hover:bg-emerald-700"
                    >
                      <MessageCircle size={13} /> Send welcome on WhatsApp
                    </a>
                  ) : (
                    <span className="text-[var(--text-muted)]">No phone number saved</span>
                  )}
                </div>
              )}

              <div className="overflow-x-auto rounded-lg border border-[var(--border-subtle)]">
                <table className="w-full text-left text-xs bg-[var(--bg-tertiary)] min-w-[760px]">
                  <thead>
                    <tr className="border-b border-[var(--border-subtle)] bg-[var(--bg-secondary)] text-[var(--text-muted)]">
                      <th className="p-3">Subscriber</th>
                      <th className="p-3">Plan Requested</th>
                      <th className="p-3">Amount</th>
                      <th className="p-3">Method / Ref</th>
                      <th className="p-3">Requested</th>
                      <th className="p-3 text-right">Verify</th>
                    </tr>
                  </thead>
                  <tbody>
                    {pendingRequests.length > 0 ? (
                      pendingRequests.map((r) => (
                        <tr key={r.id} className="border-b border-[var(--border-subtle)] text-[var(--text-secondary)]">
                          <td className="p-3">
                            <div className="font-semibold text-[var(--text-primary)]">
                              {r.profiles?.full_name || 'Subscriber'}
                            </div>
                            <div className="font-mono text-[10px] text-[var(--text-muted)]">{r.profiles?.email}</div>
                            <div className="font-mono text-[10px] text-[var(--text-muted)]">{r.profiles?.phone}</div>
                          </td>
                          <td className="p-3 font-semibold text-[var(--text-primary)]">{r.metadata?.plan_name || '—'}</td>
                          <td className="p-3 font-mono">₹{Number(r.amount).toLocaleString('en-IN')}</td>
                          <td className="p-3">
                            <div>{r.metadata?.method || '—'}</div>
                            {r.metadata?.reference && (
                              <div className="font-mono text-xs font-bold text-[var(--text-primary)] select-all">
                                {r.metadata.reference}
                              </div>
                            )}
                            {r.proof_path && (
                              <button
                                onClick={() => void handleViewProof(r.proof_path!)}
                                className="mt-1 text-[10px] text-indigo-300 underline flex items-center gap-1"
                              >
                                <ImageIcon size={11} /> View screenshot
                              </button>
                            )}
                            {r.metadata?.note && (
                              <div className="text-[10px] text-[var(--text-muted)] italic mt-0.5">{r.metadata.note}</div>
                            )}
                          </td>
                          <td className="p-3 font-mono text-[11px]">
                            {new Date(r.created_at).toLocaleString('en-GB', {
                              day: '2-digit',
                              month: 'short',
                              hour: '2-digit',
                              minute: '2-digit',
                            })}
                          </td>
                          <td className="p-3">
                            <div className="flex items-center justify-end gap-1.5">
                              <button
                                onClick={() => void handleApprove(r)}
                                disabled={approvingId !== null}
                                className="text-xs font-bold px-3 py-1.5 rounded bg-emerald-600 text-white hover:bg-emerald-700 flex items-center gap-1 disabled:opacity-60"
                              >
                                {approvingId === r.id ? (
                                  <Loader2 size={12} className="animate-spin" />
                                ) : (
                                  <CheckCircle2 size={12} />
                                )}
                                Approve
                              </button>
                              <button
                                onClick={() => openGrantModal(null, r)}
                                title="Change the plan or amount before approving"
                                className="text-[10px] font-bold px-2.5 py-1.5 rounded bg-[var(--bg-secondary)] border border-[var(--border-subtle)] hover:text-white"
                              >
                                Edit & approve
                              </button>
                              <button
                                onClick={() => setRejectTarget(r)}
                                className="text-[10px] font-bold px-2.5 py-1 rounded bg-rose-500/10 border border-rose-500/30 text-rose-300 hover:bg-rose-500/20 flex items-center gap-1"
                              >
                                <XCircle size={11} />
                                Decline
                              </button>
                            </div>
                          </td>
                        </tr>
                      ))
                    ) : (
                      <tr>
                        <td colSpan={6} className="p-6 text-center text-[var(--text-muted)]">
                          No payments waiting. New ones appear here automatically.
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* --------------------------------------------------------- PAYMENTS HISTORY */}
          {activeSubTab === 'payments' && (
            <div className="space-y-4">
              <div className="pb-4 border-b border-[var(--border-subtle)]">
                <h3 className="text-sm font-semibold text-[var(--text-primary)]">Manual Payments History</h3>
                <p className="text-[10px] text-[var(--text-muted)] mt-0.5">
                  Every payment you recorded by hand (UPI, bank transfer, cash) plus declined requests.
                </p>
              </div>

              <div className="overflow-x-auto rounded-lg border border-[var(--border-subtle)]">
                <table className="w-full text-left text-xs bg-[var(--bg-tertiary)] min-w-[720px]">
                  <thead>
                    <tr className="border-b border-[var(--border-subtle)] bg-[var(--bg-secondary)] text-[var(--text-muted)]">
                      <th className="p-3">Subscriber</th>
                      <th className="p-3">Plan</th>
                      <th className="p-3">Amount</th>
                      <th className="p-3">Method / Ref</th>
                      <th className="p-3">Date</th>
                      <th className="p-3">Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {settledPayments.length > 0 ? (
                      settledPayments.map((p) => (
                        <tr key={p.id} className="border-b border-[var(--border-subtle)] text-[var(--text-secondary)]">
                          <td className="p-3">
                            <div className="font-semibold text-[var(--text-primary)]">
                              {p.profiles?.full_name || p.profiles?.email || 'Customer'}
                            </div>
                          </td>
                          <td className="p-3">{p.metadata?.plan_name || '—'}</td>
                          <td className="p-3 font-mono">₹{Number(p.amount).toLocaleString('en-IN')}</td>
                          <td className="p-3">
                            <div>{p.metadata?.method || '—'}</div>
                            {p.metadata?.reference && (
                              <div className="font-mono text-[10px] text-[var(--text-muted)]">{p.metadata.reference}</div>
                            )}
                          </td>
                          <td className="p-3 font-mono">
                            {new Date(p.paid_at || p.created_at).toLocaleDateString('en-GB')}
                          </td>
                          <td className="p-3">
                            <span
                              className={`inline-flex items-center gap-1 text-[10px] font-bold ${
                                p.status === 'captured' ? 'text-emerald-400' : 'text-rose-400'
                              }`}
                            >
                              {p.status === 'captured' ? <CheckCircle2 size={11} /> : <XCircle size={11} />}
                              {p.status === 'captured' ? 'Received' : 'Declined'}
                            </span>
                          </td>
                        </tr>
                      ))
                    ) : (
                      <tr>
                        <td colSpan={6} className="p-6 text-center text-[var(--text-muted)]">
                          No payments recorded yet. Granted plans with a paid amount will appear here.
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {activeSubTab === 'payment-details' && <PaymentSettingsForm />}

          {/* -------------------------------------------------------- COUPON MANAGEMENT */}
          {activeSubTab === 'coupon-management' && (
            <div className="space-y-4">
              <div className="flex flex-col sm:flex-row justify-between sm:items-center gap-4 pb-4 border-b border-[var(--border-subtle)]">
                <div>
                  <h3 className="text-sm font-semibold text-[var(--text-primary)]">Promotional Coupons</h3>
                  <p className="text-[10px] text-[var(--text-muted)] mt-0.5">
                    Create and manage coupon discounts (applied manually when you grant a plan).
                  </p>
                </div>

                <form onSubmit={handleAddCoupon} className="flex flex-wrap items-center gap-2">
                  <input
                    type="text"
                    placeholder="CODE"
                    value={newCouponCode}
                    onChange={(e) => setNewCouponCode(e.target.value)}
                    className="w-24 px-2 py-1 rounded border text-xs bg-[var(--bg-tertiary)] border-[var(--border-subtle)] text-[var(--text-primary)]"
                  />
                  <input
                    type="text"
                    placeholder="Discount (e.g. 20%)"
                    value={newCouponDiscount}
                    onChange={(e) => setNewCouponDiscount(e.target.value)}
                    className="w-32 px-2 py-1 rounded border text-xs bg-[var(--bg-tertiary)] border-[var(--border-subtle)] text-[var(--text-primary)]"
                  />
                  <button
                    type="submit"
                    className="px-3 py-1 rounded bg-[var(--accent-indigo)] text-white text-xs font-semibold hover:brightness-110 flex items-center gap-1"
                  >
                    <Plus size={12} /> Add
                  </button>
                </form>
              </div>

              <div className="overflow-x-auto rounded-lg border border-[var(--border-subtle)]">
                <table className="w-full text-left text-xs bg-[var(--bg-tertiary)]">
                  <thead>
                    <tr className="border-b border-[var(--border-subtle)] bg-[var(--bg-secondary)] text-[var(--text-muted)]">
                      <th className="p-3">Coupon Code</th>
                      <th className="p-3">Discount</th>
                      <th className="p-3">Type</th>
                      <th className="p-3">Status</th>
                      <th className="p-3 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {coupons.map((coupon) => (
                      <tr key={coupon.code} className="border-b border-[var(--border-subtle)] text-[var(--text-secondary)]">
                        <td className="p-3 font-mono font-bold text-[var(--text-primary)]">{coupon.code}</td>
                        <td className="p-3 font-mono">{coupon.discount}</td>
                        <td className="p-3">{coupon.type}</td>
                        <td className="p-3">
                          <button
                            onClick={() => handleToggleCouponStatus(coupon.code)}
                            className={`px-2 py-0.5 rounded text-[9px] font-bold ${
                              coupon.status === 'Active'
                                ? 'bg-emerald-500/10 text-emerald-400'
                                : 'bg-rose-500/10 text-rose-400'
                            }`}
                          >
                            {coupon.status}
                          </button>
                        </td>
                        <td className="p-3 text-right">
                          <button
                            onClick={() => handleDeleteCoupon(coupon.code)}
                            className="text-rose-400 hover:text-rose-300 p-1"
                          >
                            <Trash2 size={13} />
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </motion.div>
      </AnimatePresence>

      {/* Grant / Update Subscription Modal */}
      <AnimatePresence>
        {showGrantModal && (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/75 backdrop-blur-sm">
            <motion.div
              initial={{ opacity: 0, scale: 0.95 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.95 }}
              className="w-full max-w-md rounded-2xl border p-6 bg-[var(--bg-secondary)] border-[var(--border-subtle)] shadow-2xl space-y-4 max-h-[90vh] overflow-y-auto"
            >
              <div className="flex items-center justify-between pb-3 border-b border-[var(--border-subtle)]">
                <div className="flex items-center gap-2">
                  <UserCheck size={18} className="text-[var(--accent-indigo)]" />
                  <h3 className="text-sm font-bold text-[var(--text-primary)]">
                    {grant.paymentRowId ? 'Verify Payment & Activate' : 'Grant / Update Subscription'}
                  </h3>
                </div>
              </div>

              <form onSubmit={handleGrant} className="space-y-3.5">
                {/* Subscriber */}
                <div className="space-y-1">
                  <label className="text-xs font-semibold text-[var(--text-primary)]">Subscriber</label>
                  {grant.paymentRowId || grant.userId ? (
                    <div className="px-3 py-2 rounded-lg bg-[var(--bg-tertiary)] border border-[var(--border-subtle)] text-xs font-semibold text-[var(--text-primary)]">
                      {grant.userName}
                    </div>
                  ) : (
                    <select
                      value={grant.userId}
                      onChange={(e) => {
                        const u = subscribers.find((s) => s.user_id === e.target.value)
                        openGrantModal(u || null, null)
                      }}
                      className="w-full px-3 py-2 rounded-lg border text-xs outline-none bg-[var(--bg-tertiary)] border-[var(--border-subtle)] text-[var(--text-primary)] focus:border-[var(--accent-indigo)]"
                    >
                      <option value="">Select a subscriber...</option>
                      {subscribers.map((s) => (
                        <option key={s.user_id} value={s.user_id}>
                          {s.full_name} — {s.email}
                        </option>
                      ))}
                    </select>
                  )}
                </div>

                {/* Plan */}
                <div className="space-y-1">
                  <label className="text-xs font-semibold text-[var(--text-primary)]">Plan to Activate</label>
                  <select
                    value={grant.planSlug}
                    onChange={(e) =>
                      setGrant((g) => ({ ...g, planSlug: e.target.value, amount: String(planPrice(e.target.value)) }))
                    }
                    className="w-full px-3 py-2 rounded-lg border text-xs outline-none bg-[var(--bg-tertiary)] border-[var(--border-subtle)] text-[var(--text-primary)] focus:border-[var(--accent-indigo)]"
                  >
                    {plans.map((p) => (
                      <option key={p.slug} value={p.slug}>
                        {p.name} — ₹{p.price.toLocaleString('en-IN')} ({p.billing_interval})
                      </option>
                    ))}
                  </select>
                </div>

                {/* Start mode */}
                <div className="space-y-1">
                  <label className="text-xs font-semibold text-[var(--text-primary)]">Period Start</label>
                  <div className="grid grid-cols-2 gap-2">
                    {(
                      [
                        { id: 'today', label: 'Start today', hint: 'Fresh period from now' },
                        { id: 'extend', label: 'Stack on current', hint: 'Starts after existing expiry' },
                      ] as const
                    ).map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => setGrant((g) => ({ ...g, startMode: opt.id }))}
                        className={`p-2.5 rounded-lg border text-left transition-all ${
                          grant.startMode === opt.id
                            ? 'border-[var(--accent-indigo)] bg-[var(--accent-indigo)]/10'
                            : 'border-[var(--border-subtle)] bg-[var(--bg-tertiary)] hover:border-[var(--accent-indigo)]/50'
                        }`}
                      >
                        <span className="block text-[11px] font-bold text-[var(--text-primary)]">{opt.label}</span>
                        <span className="block text-[9px] text-[var(--text-muted)] mt-0.5">{opt.hint}</span>
                      </button>
                    ))}
                  </div>
                  <p className="text-[10px] text-emerald-300 font-mono pt-1">
                    New expiry: {fmtDate(grantPreviewEnd().toISOString())}
                  </p>
                </div>

                {/* Payment record (paid plans only) */}
                {Number(planPrice(grant.planSlug)) > 0 && (
                  <>
                    <div className="grid grid-cols-2 gap-3">
                      <div className="space-y-1">
                        <label className="text-xs font-semibold text-[var(--text-primary)]">Amount Received (₹)</label>
                        <input
                          type="number"
                          min={0}
                          value={grant.amount}
                          onChange={(e) => setGrant((g) => ({ ...g, amount: e.target.value }))}
                          className="w-full px-3 py-2 rounded-lg border text-xs outline-none bg-[var(--bg-tertiary)] border-[var(--border-subtle)] text-[var(--text-primary)] focus:border-[var(--accent-indigo)] font-mono"
                        />
                      </div>
                      <div className="space-y-1">
                        <label className="text-xs font-semibold text-[var(--text-primary)]">Payment Method</label>
                        <select
                          value={grant.method}
                          onChange={(e) => setGrant((g) => ({ ...g, method: e.target.value }))}
                          className="w-full px-3 py-2 rounded-lg border text-xs outline-none bg-[var(--bg-tertiary)] border-[var(--border-subtle)] text-[var(--text-primary)] focus:border-[var(--accent-indigo)]"
                        >
                          {PAYMENT_METHODS.map((m) => (
                            <option key={m} value={m}>
                              {m}
                            </option>
                          ))}
                        </select>
                      </div>
                    </div>

                    <div className="space-y-1">
                      <label className="text-xs font-semibold text-[var(--text-primary)]">
                        Transaction Reference <span className="text-[var(--text-muted)] font-normal">(optional)</span>
                      </label>
                      <input
                        type="text"
                        placeholder="UTR / cheque no. / notes"
                        value={grant.reference}
                        onChange={(e) => setGrant((g) => ({ ...g, reference: e.target.value }))}
                        className="w-full px-3 py-2 rounded-lg border text-xs outline-none bg-[var(--bg-tertiary)] border-[var(--border-subtle)] text-[var(--text-primary)] focus:border-[var(--accent-indigo)] font-mono"
                      />
                    </div>
                  </>
                )}

                <div className="space-y-1">
                  <label className="text-xs font-semibold text-[var(--text-primary)]">
                    Internal Note <span className="text-[var(--text-muted)] font-normal">(optional)</span>
                  </label>
                  <textarea
                    rows={2}
                    placeholder="e.g. Paid via GPay on 10 Dec, yearly plan"
                    value={grant.notes}
                    onChange={(e) => setGrant((g) => ({ ...g, notes: e.target.value }))}
                    className="w-full px-3 py-2 rounded-lg border text-xs outline-none bg-[var(--bg-tertiary)] border-[var(--border-subtle)] text-[var(--text-primary)] focus:border-[var(--accent-indigo)] resize-none"
                  />
                </div>

                <div className="flex items-center justify-end gap-2 pt-2">
                  <button
                    type="button"
                    onClick={() => setShowGrantModal(false)}
                    className="px-4 py-2 rounded-lg text-xs font-semibold bg-[var(--bg-tertiary)] border border-[var(--border-subtle)] text-[var(--text-secondary)] hover:text-white"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={granting || !grant.userId}
                    className="px-4 py-2 rounded-lg text-xs font-bold bg-[var(--accent-indigo)] text-white hover:brightness-110 flex items-center gap-1.5 disabled:opacity-60"
                  >
                    {granting ? <Loader2 size={13} className="animate-spin" /> : <BadgeCheck size={13} />}
                    <span>
                      {granting
                        ? 'Activating...'
                        : grant.paymentRowId
                        ? 'Confirm Payment & Activate'
                        : 'Activate Subscription'}
                    </span>
                  </button>
                </div>
              </form>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* Revoke Confirmation Modal */}
      <AnimatePresence>
        {revokeTarget && (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/75 backdrop-blur-sm">
            <motion.div
              initial={{ opacity: 0, scale: 0.95 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.95 }}
              className="w-full max-w-md rounded-2xl border p-6 bg-[var(--bg-secondary)] border-[var(--border-subtle)] shadow-2xl space-y-4"
            >
              <div className="flex items-center gap-2 text-rose-400">
                <Ban size={20} />
                <h3 className="text-base font-bold text-white">Revoke Subscription Access</h3>
              </div>
              <div className="text-xs text-[var(--text-secondary)] leading-relaxed space-y-2">
                <p>
                  Immediately end <strong>{revokeTarget.plan_name}</strong> (expires{' '}
                  {fmtDate(revokeTarget.current_period_end)})? The subscriber loses paid access right away. This is
                  normally used for chargebacks or abusive accounts.
                </p>
              </div>
              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setRevokeTarget(null)}
                  className="px-4 py-2 rounded-lg text-xs font-semibold bg-[var(--bg-tertiary)] border border-[var(--border-subtle)] text-[var(--text-secondary)] hover:text-white"
                >
                  Keep Access
                </button>
                <button
                  type="button"
                  onClick={handleRevoke}
                  disabled={revoking}
                  className="px-4 py-2 rounded-lg text-xs font-bold bg-rose-500 text-white hover:bg-rose-600 flex items-center gap-1.5"
                >
                  {revoking ? <Loader2 size={13} className="animate-spin" /> : null}
                  <span>{revoking ? 'Revoking...' : 'Revoke Now'}</span>
                </button>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* Decline Request Modal */}
      <AnimatePresence>
        {rejectTarget && (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/75 backdrop-blur-sm">
            <motion.div
              initial={{ opacity: 0, scale: 0.95 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.95 }}
              className="w-full max-w-md rounded-2xl border p-6 bg-[var(--bg-secondary)] border-[var(--border-subtle)] shadow-2xl space-y-4"
            >
              <div className="flex items-center gap-2 text-rose-400">
                <XCircle size={20} />
                <h3 className="text-base font-bold text-white">Decline Activation Request</h3>
              </div>
              <form onSubmit={handleRejectRequest} className="space-y-3">
                <div className="text-xs text-[var(--text-secondary)] leading-relaxed">
                  Decline <strong>{rejectTarget.profiles?.full_name || 'this subscriber'}</strong>'s request for{' '}
                  <strong>{rejectTarget.metadata?.plan_name}</strong> (₹
                  {Number(rejectTarget.amount).toLocaleString('en-IN')})? They will be notified.
                </div>
                <div className="space-y-1">
                  <label className="text-xs font-semibold text-[var(--text-primary)]">
                    Reason <span className="text-[var(--text-muted)] font-normal">(sent to the subscriber)</span>
                  </label>
                  <input
                    type="text"
                    placeholder="e.g. Payment not received on our UPI"
                    value={rejectReason}
                    onChange={(e) => setRejectReason(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg border text-xs outline-none bg-[var(--bg-tertiary)] border-[var(--border-subtle)] text-[var(--text-primary)] focus:border-[var(--accent-indigo)]"
                  />
                </div>
                <div className="flex items-center justify-end gap-2 pt-2">
                  <button
                    type="button"
                    onClick={() => {
                      setRejectTarget(null)
                      setRejectReason('')
                    }}
                    className="px-4 py-2 rounded-lg text-xs font-semibold bg-[var(--bg-tertiary)] border border-[var(--border-subtle)] text-[var(--text-secondary)] hover:text-white"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={rejecting}
                    className="px-4 py-2 rounded-lg text-xs font-bold bg-rose-500 text-white hover:bg-rose-600 flex items-center gap-1.5"
                  >
                    {rejecting ? <Loader2 size={13} className="animate-spin" /> : null}
                    <span>{rejecting ? 'Declining...' : 'Decline Request'}</span>
                  </button>
                </div>
              </form>
            </motion.div>
          </div>
        )}
      </AnimatePresence>
    </motion.div>
  )
}
