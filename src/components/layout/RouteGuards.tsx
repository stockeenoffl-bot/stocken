import { useCallback, useEffect, useState } from 'react'
import { Navigate, Outlet, useLocation } from 'react-router-dom'
import { useAuth } from '@/contexts/AuthContext'
import { MANUAL_PAYMENT, subscriptionService } from '@/services/subscriptionService'
import { PLAN_CHANGED_EVENT } from '@/services/couponService'
import AuthShell from '@/components/layout/AuthShell'
import PaymentPanel from '@/components/billing/PaymentPanel'
import { Loader2, LogOut, MessageCircle, RefreshCw } from 'lucide-react'
import { toast } from 'sonner'

function FullScreenLoader() {
  return (
    <div className="grid min-h-[100dvh] place-items-center" role="status" aria-label="Loading">
      <Loader2 className="animate-spin text-[#A996FF]" size={28} />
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
        toast.success('Your account is open. Welcome!')
      } else if (updated?.status === 'pending') {
        toast.info('Not open yet. We open it once the payment is confirmed.')
      } else {
        toast.error('This account is closed for now.')
      }
    } finally {
      setChecking(false)
    }
  }

  const email = profile?.email || user?.email
  return (
    <AuthShell
      title={isPending ? 'Activate your plan' : 'Your account is closed for now'}
      about={
        isPending
          ? 'Pay by UPI and send us the details, or use a coupon code. Your account opens once we confirm the payment.'
          : 'If you think this is a mistake, message us on WhatsApp.'
      }
      footer={
        <>
          <a href={MANUAL_PAYMENT.whatsappUrl} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-[44px] items-center gap-1.5 hover:text-white">
            <MessageCircle size={15} /> WhatsApp
          </a>
          <button type="button" onClick={() => void signOut()} className="inline-flex min-h-[44px] items-center gap-1.5 hover:text-white">
            <LogOut size={15} /> Sign out
          </button>
          <span className="w-full text-center text-xs text-[#8F89AE]">Signed in as {email}</span>
        </>
      }
    >
      {isPending && (
        <>
          <PaymentPanel onActivated={() => void refreshProfile()} />
          <button type="button" onClick={handleCheckStatus} disabled={checking} className="ze-btn ze-sec mt-4 w-full">
            <RefreshCw size={15} className={checking ? 'animate-spin' : ''} />
            {checking ? 'Checking' : 'Check if my account is open'}
          </button>
        </>
      )}
    </AuthShell>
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
