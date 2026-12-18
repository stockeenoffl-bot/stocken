import { useState } from 'react'
import { Navigate, Outlet, useLocation } from 'react-router-dom'
import { useAuth } from '@/contexts/AuthContext'
import { MANUAL_PAYMENT } from '@/services/subscriptionService'
import { Clock, Loader2, LogOut, MessageCircle, RefreshCw, ShieldAlert } from 'lucide-react'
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
              ? 'bg-amber-500/10 border-amber-500/25 text-amber-400'
              : 'bg-rose-500/10 border-rose-500/25 text-rose-400'
          }`}
        >
          {isPending ? <Clock size={28} /> : <ShieldAlert size={28} />}
        </div>

        <h1 className="text-xl font-bold text-[var(--text-primary)]">
          {isPending ? 'Pending Admin Approval' : 'Account Access Restricted'}
        </h1>

        <p className="text-xs text-[var(--text-secondary)] mt-2.5 leading-relaxed">
          {isPending ? (
            <>
              Your account (<span className="font-mono text-[var(--text-primary)]">{profile?.email || user?.email}</span>) has been created, but an administrator must grant access before you can enter the Zonal Edge portal.
            </>
          ) : (
            <>
              Access for <span className="font-mono text-[var(--text-primary)]">{profile?.email || user?.email}</span> is currently{' '}
              <span className="font-semibold text-rose-400 uppercase">{profile?.status || 'restricted'}</span>. Please reach out to our team if you believe this is an error.
            </>
          )}
        </p>

        <div className="mt-6 space-y-2.5">
          {isPending && (
            <button
              type="button"
              onClick={handleCheckStatus}
              disabled={checking}
              className="w-full py-2.5 px-4 rounded-lg bg-[var(--accent-indigo)] text-white text-xs font-semibold hover:brightness-110 transition-all flex items-center justify-center gap-2 disabled:opacity-60"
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

export function ClientRoute() {
  const { session, loading, isRecovery, isApproved } = useAuth()
  const location = useLocation()

  if (loading) return <FullScreenLoader />
  if (isRecovery) return <Navigate to="/reset-password" replace />
  if (!session) return <Navigate to="/login" state={{ from: location }} replace />
  if (!isApproved) return <AccountStatusGate />

  return <Outlet />
}

export function PublicRoute() {
  const { session, initialLoading, loading, isRecovery, isApproved, hasEditorAccess } = useAuth()

  // Only show full-screen loader on first app boot — NEVER unmount <Login /> during active form submission!
  if (initialLoading) return <FullScreenLoader />
  if (isRecovery) return <Navigate to="/reset-password" replace />

  if (!loading && session && isApproved) {
    return <Navigate to={hasEditorAccess ? '/dashboard' : '/app'} replace />
  }

  return <Outlet />
}
