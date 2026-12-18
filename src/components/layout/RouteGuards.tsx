import { useCallback, useEffect, useState } from 'react'
import { Navigate, Outlet, useLocation } from 'react-router-dom'
import { useAuth } from '@/contexts/AuthContext'
import { MANUAL_PAYMENT, subscriptionService } from '@/services/subscriptionService'
import { PLAN_CHANGED_EVENT } from '@/services/couponService'
import PaymentPanel from '@/components/billing/PaymentPanel'
import { CreditCard, Loader2, LogOut, MessageCircle, RefreshCw, ShieldAlert } from 'lucide-react'
import { toast } from 'sonner'

function FullScreenLoader() {
  return (
    <div className="min-h-screen flex flex-col items-center justify-center bg-[var(--bg-primary)] text-[var(--text-primary)] gap-3">
      <Loader2 className="animate-spin text-[var(--accent-indigo)]" size={26} />
      <span className="text-xs text-[var(--text-muted)] tracking-wide">Verifying session...</span>
    </div>
  )
}

function AccountStatusGate() {
  const { profile, user, isPending, signOut, refreshProfile } = useAuth()
  const [checking, setChecking] = useState(false)

  // Open the portal by itself once the payment is approved
  useEffect(() => {
    if (!isPending) return
    const t = setInterval(() => void refreshProfile(), 20000)
    return () => clearInterval(t)
  }, [isPending, refreshProfile])

  const handleCheckStatus = async () => {
    setChecking(true)
    try {
      const updated = await refreshProfile()
      if (updated?.status === 'active') {
        toast.success('Your account has been approved! Loading dashboard...')
      } else if (updated?.status === 'pending') {
        toast.info('Your account is still awaiting admin approval.')
      } else {
        toast.error('Your account access is currently restricted.')
      }
    } finally {
      setChecking(false)
    }
  }

  return (
    <div className="min-h-screen flex items-center justify-center bg-[var(--bg-primary)] p-4">
      <div className="w-full max-w-md rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-secondary)] p-7 shadow-2xl text-center">
        <div
          className={`w-14 h-14 rounded-2xl mx-auto mb-4 flex items-center justify-center border ${
            isPending
              ? 'bg-indigo-500/10 border-indigo-500/25 text-indigo-300'
              : 'bg-rose-500/10 border-rose-500/25 text-rose-400'
          }`}
        >
          {isPending ? <CreditCard size={28} /> : <ShieldAlert size={28} />}
        </div>

        <h1 className="text-xl font-bold text-[var(--text-primary)]">
          {isPending ? 'Activate your plan' : 'Account Access Restricted'}
        </h1>

        <p className="text-xs text-[var(--text-secondary)] mt-2.5 leading-relaxed">
          {isPending ? (
            <>
              Signed in as <span className="font-mono text-[var(--text-primary)]">{profile?.email || user?.email}</span>.
              Pay by UPI and send us the details, or use a coupon code. Your account opens once we confirm the payment.
            </>
          ) : (
            <>
              Access for <span className="font-mono text-[var(--text-primary)]">{profile?.email || user?.email}</span> is currently{' '}
              <span className="font-semibold text-rose-400 uppercase">{profile?.status || 'restricted'}</span>. Please reach out to our team if you believe this is an error.
            </>
          )}
        </p>

        {isPending && (
          <div className="mt-6">
            <PaymentPanel onActivated={() => void refreshProfile()} />
          </div>
        )}

        <div className="mt-6 space-y-2.5">
          {isPending && (
            <button
              type="button"
              onClick={handleCheckStatus}
              disabled={checking}
              className="w-full py-2.5 px-4 rounded-lg bg-[var(--bg-tertiary)] border border-[var(--border-subtle)] text-[var(--text-primary)] text-xs font-semibold hover:brightness-110 transition-all flex items-center justify-center gap-2 disabled:opacity-60"
            >
              <RefreshCw size={14} className={checking ? 'animate-spin' : ''} />
              {checking ? 'Checking Approval Status...' : 'Check Approval Status'}
            </button>
          )}

          <a
            href={MANUAL_PAYMENT.whatsappUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="w-full py-2.5 px-4 rounded-lg bg-emerald-500/10 border border-emerald-500/25 text-emerald-400 hover:bg-emerald-500/20 text-xs font-semibold transition-all flex items-center justify-center gap-2"
          >
            <MessageCircle size={14} />
            Contact Support on WhatsApp
          </a>

          <button
            type="button"
            onClick={() => void signOut()}
            className="w-full py-2.5 px-4 rounded-lg bg-[var(--bg-tertiary)] border border-[var(--border-subtle)] text-[var(--text-secondary)] hover:text-white text-xs font-medium transition-colors flex items-center justify-center gap-2"
          >
            <LogOut size={14} />
            Sign Out
          </button>
        </div>
      </div>
    </div>
  )
}

export function AdminRoute() {
  const { session, loading, isRecovery, isApproved, hasEditorAccess } = useAuth()
  const location = useLocation()

  if (loading) return <FullScreenLoader />
  if (isRecovery) return <Navigate to="/reset-password" replace />
  if (!session) return <Navigate to="/login" state={{ from: location }} replace />
  if (!isApproved) return <AccountStatusGate />
  if (!hasEditorAccess) return <Navigate to="/app" replace />

  return <Outlet />
}

export function AdminOnlyRoute() {
  const { session, loading, isRecovery, isApproved, canViewSubscriptions } = useAuth()
  const location = useLocation()

  if (loading) return <FullScreenLoader />
  if (isRecovery) return <Navigate to="/reset-password" replace />
  if (!session) return <Navigate to="/login" state={{ from: location }} replace />
  if (!isApproved) return <AccountStatusGate />
  if (!canViewSubscriptions) return <Navigate to="/dashboard" replace />

  return <Outlet />
}

/**
 * True when the member had a plan and it has ended. The database enforces the same
 * rule (has_active_access); this only decides which page to show.
 */
function usePlanLapsed(enabled: boolean, pathname: string) {
  const [lapsed, setLapsed] = useState<boolean | null>(null)

  const check = useCallback(async () => {
    const sub = await subscriptionService.getMySubscription()
    setLapsed(sub?.effective_status === 'expired' || sub?.effective_status === 'cancelled')
  }, [])

  useEffect(() => {
    if (!enabled) return
    void check()
    const t = setInterval(() => void check(), 60000)
    const onChange = () => void check()
    window.addEventListener(PLAN_CHANGED_EVENT, onChange)
    return () => {
      clearInterval(t)
      window.removeEventListener(PLAN_CHANGED_EVENT, onChange)
    }
  }, [enabled, check, pathname])

  return enabled ? lapsed : false
}

export function ClientRoute() {
  const { session, loading, isRecovery, isApproved, hasEditorAccess } = useAuth()
  const location = useLocation()
  const lapsed = usePlanLapsed(Boolean(session && isApproved && !hasEditorAccess), location.pathname)

  if (loading) return <FullScreenLoader />
  if (isRecovery) return <Navigate to="/reset-password" replace />
  if (!session) return <Navigate to="/login" state={{ from: location }} replace />
  if (!isApproved) return <AccountStatusGate />
  if (lapsed === null) return <FullScreenLoader />
  if (lapsed && location.pathname !== '/app/subscription') return <Navigate to="/app/subscription" replace />

  return <Outlet />
}

export function PublicRoute() {
  const { session, initialLoading, loading, isRecovery, isApproved, isPending, hasEditorAccess } = useAuth()

  // Only show full-screen loader on first app boot — NEVER unmount <Login /> during active form submission!
  if (initialLoading) return <FullScreenLoader />
  if (isRecovery) return <Navigate to="/reset-password" replace />

  if (!loading && session && isApproved) {
    return <Navigate to={hasEditorAccess ? '/dashboard' : '/app'} replace />
  }
  // New members go to the payment step, which ClientRoute shows until they are approved
  if (!loading && session && isPending) return <Navigate to="/app" replace />

  return <Outlet />
}
