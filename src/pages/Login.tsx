import { useState } from 'react'
import { useNavigate, Link } from 'react-router-dom'
import { supabase } from '@/lib/supabase'
import { isKnownSuperAdminEmail } from '@/contexts/AuthContext'
import { MANUAL_PAYMENT } from '@/services/subscriptionService'
import { motion } from 'framer-motion'
import { toast } from 'sonner'
import {
  Mail,
  Lock,
  Loader2,
  Eye,
  EyeOff,
  AlertTriangle,
  MessageCircle,
  ShieldAlert,
} from 'lucide-react'

type LoginNotice =
  | { type: 'error'; message: string }
  | { type: 'not-accepted'; email: string; status: string }
  | null

function formatAuthError(message: string): string {
  if (/invalid login credentials/i.test(message)) {
    return 'Wrong email or password. Please try again, or create an account if you are new.'
  }
  if (/email not confirmed/i.test(message)) {
    return 'Please open the confirmation link we sent to your email, then sign in.'
  }
  if (/too many requests/i.test(message)) {
    return 'Too many login attempts. Please wait a minute and try again.'
  }
  return message
}

export default function Login() {
  const navigate = useNavigate()
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [showPassword, setShowPassword] = useState(false)
  const [loading, setLoading] = useState(false)
  const [notice, setNotice] = useState<LoginNotice>(null)

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault()
    setLoading(true)
    setNotice(null)

    const cleanEmail = email.trim().toLowerCase()

    try {
      const { data, error: signInError } = await supabase.auth.signInWithPassword({
        email: cleanEmail,
        password,
      })

      if (signInError) {
        const msg = formatAuthError(signInError.message)
        setNotice({ type: 'error', message: msg })
        toast.error(msg)
        return
      }

      if (!data.user) {
        setNotice({ type: 'error', message: 'Unable to sign in right now. Please try again.' })
        return
      }

      // Super Admin email always goes straight into the Master Console
      if (isKnownSuperAdminEmail(data.user.email)) {
        navigate('/dashboard', { replace: true })
        return
      }

      // Fetch profile to verify admin approval status and role
      const { data: profile } = await supabase
        .from('profiles')
        .select('role, status')
        .eq('id', data.user.id)
        .maybeSingle()

      const status = profile?.status || 'pending'
      const role = profile?.role || 'user'

      if (role === 'super_admin') {
        navigate('/dashboard', { replace: true })
        return
      }

      // New members finish paying (or wait for approval) at /app
      if (status === 'pending') {
        navigate('/app', { replace: true })
        return
      }

      // Block suspended / banned / inactive accounts
      if (status !== 'active') {
        await supabase.auth.signOut()
        setNotice({
          type: 'not-accepted',
          email: data.user.email || cleanEmail,
          status,
        })
        toast.error('Access not granted for this account. Please contact Admin or use another email.')
        return
      }

      if (['admin', 'editor', 'analyst'].includes(role)) {
        navigate('/dashboard', { replace: true })
      } else {
        navigate('/app', { replace: true })
      }
    } catch (err: unknown) {
      const msg = formatAuthError(err instanceof Error ? err.message : 'Failed to sign in')
      setNotice({ type: 'error', message: msg })
      toast.error(msg)
    } finally {
      setLoading(false)
    }
  }

  return (
    <div className="min-h-screen flex items-center justify-center bg-[var(--bg-primary)] p-4 py-10">
      <motion.div
        initial={{ opacity: 0, y: 16 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.25 }}
        className="w-full max-w-md p-6 sm:p-8 rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-secondary)] shadow-2xl"
      >
        <div className="text-center mb-6">
          <Link to="/" className="inline-flex items-center gap-2.5 mb-4 group">
            <img
              src="/images/ZonalEdge.jpeg"
              alt="Zonal Edge"
              className="w-9 h-9 rounded-lg object-cover ring-1 ring-white/10"
            />
            <span className="text-lg font-bold tracking-tight text-white group-hover:text-indigo-300 transition-colors">
              Zonal Edge
            </span>
          </Link>
          <h1 className="text-2xl font-bold text-[var(--text-primary)] tracking-tight">Member Sign In</h1>
          <p className="text-xs text-[var(--text-muted)] mt-1.5">
            Sign in with your email and password
          </p>
        </div>

        {notice?.type === 'error' && (
          <div className="mb-5 p-4 rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-200 text-xs space-y-2.5">
            <div className="flex items-start gap-2.5">
              <AlertTriangle size={16} className="shrink-0 mt-0.5 text-rose-400" />
              <div className="space-y-1">
                <p className="font-bold text-rose-300">Could not sign in</p>
                <p className="leading-relaxed text-[var(--text-secondary)]">{notice.message}</p>
              </div>
            </div>
            <a
              href={MANUAL_PAYMENT.whatsappUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-emerald-400 hover:text-emerald-300 hover:underline pl-6"
            >
              <MessageCircle size={13} />
              Get help on WhatsApp
            </a>
          </div>
        )}

        {notice?.type === 'not-accepted' && (
          <div className="mb-5 p-4 rounded-xl bg-amber-500/10 border border-amber-500/35 text-amber-100 text-xs space-y-3">
            <div className="flex items-start gap-2.5">
              <ShieldAlert size={18} className="shrink-0 mt-0.5 text-amber-400" />
              <div className="space-y-1">
                <p className="font-bold text-amber-300">Account Not Accepted</p>
                <p className="text-[var(--text-secondary)] leading-relaxed">
                  Access has not been granted for <span className="font-mono text-white">{notice.email}</span>.
                  Please contact the administrator to activate your account, or sign in using an approved email address.
                </p>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2 pl-6">
              <a
                href={MANUAL_PAYMENT.whatsappUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-500/15 border border-emerald-500/30 text-[11px] font-semibold text-emerald-400 hover:bg-emerald-500/25 transition-colors"
              >
                <MessageCircle size={13} />
                Contact Admin on WhatsApp
              </a>
              <button
                type="button"
                onClick={() => {
                  setEmail('')
                  setPassword('')
                  setNotice(null)
                }}
                className="px-3 py-1.5 rounded-lg bg-[var(--bg-tertiary)] border border-[var(--border-subtle)] text-[11px] font-semibold text-[var(--text-secondary)] hover:text-white transition-colors"
              >
                Use Another Email
              </button>
            </div>
          </div>
        )}

        <form onSubmit={handleLogin} className="space-y-4">
          <div>
            <label
              htmlFor="login-email"
              className="block text-xs font-medium text-[var(--text-secondary)] mb-1.5"
            >
              Email Address
            </label>
            <div className="relative">
              <Mail
                className="absolute left-3.5 top-1/2 -translate-y-1/2 text-[var(--text-muted)]"
                size={15}
              />
              <input
                id="login-email"
                type="email"
                autoComplete="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                required
                className="w-full pl-10 pr-3.5 py-2.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-tertiary)] text-[var(--text-primary)] text-sm focus:outline-none focus:border-[var(--accent-indigo)] focus:ring-1 focus:ring-[var(--accent-indigo)]/40 transition-all"
                placeholder="you@example.com"
              />
            </div>
          </div>

          <div>
            <div className="flex items-center justify-between mb-1.5">
              <label
                htmlFor="login-password"
                className="block text-xs font-medium text-[var(--text-secondary)]"
              >
                Password
              </label>
              <Link
                to="/forgot-password"
                className="text-xs font-medium text-[var(--accent-indigo)] hover:text-indigo-300 hover:underline transition-colors"
              >
                Forgot password?
              </Link>
            </div>
            <div className="relative">
              <Lock
                className="absolute left-3.5 top-1/2 -translate-y-1/2 text-[var(--text-muted)]"
                size={15}
              />
              <input
                id="login-password"
                type={showPassword ? 'text' : 'password'}
                autoComplete="current-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                required
                className="w-full pl-10 pr-10 py-2.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-tertiary)] text-[var(--text-primary)] text-sm focus:outline-none focus:border-[var(--accent-indigo)] focus:ring-1 focus:ring-[var(--accent-indigo)]/40 transition-all"
                placeholder="••••••••"
              />
              <button
                type="button"
                onClick={() => setShowPassword(!showPassword)}
                aria-label={showPassword ? 'Hide password' : 'Show password'}
                className="absolute right-3 top-1/2 -translate-y-1/2 text-[var(--text-muted)] hover:text-white transition-colors"
              >
                {showPassword ? <EyeOff size={16} /> : <Eye size={16} />}
              </button>
            </div>
          </div>

          <button
            type="submit"
            disabled={loading}
            className="w-full py-2.5 rounded-lg bg-[var(--accent-indigo)] text-white text-sm font-semibold hover:brightness-110 transition-all flex items-center justify-center gap-2 mt-5 disabled:opacity-60 shadow-lg shadow-indigo-500/15"
          >
            {loading ? <Loader2 className="animate-spin" size={16} /> : null}
            {loading ? 'Signing in...' : 'Sign In'}
          </button>
        </form>

        <div className="mt-6 p-3.5 rounded-xl bg-[var(--bg-tertiary)] border border-[var(--border-subtle)] text-center space-y-1.5">
          <p className="text-[11px] text-[var(--text-secondary)]">
            New to Zonal Edge?{' '}
            <Link to="/register" className="font-semibold text-indigo-300 underline">
              Create an account
            </Link>
          </p>
          <a
            href={MANUAL_PAYMENT.whatsappUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-400 hover:text-emerald-300 hover:underline"
          >
            <MessageCircle size={13} />
            Get help on WhatsApp
          </a>
        </div>

        <div className="mt-6 pt-4 border-t border-[var(--border-subtle)] flex items-center justify-center gap-4 text-[11px] text-[var(--text-muted)]">
          <Link to="/terms" className="hover:text-white transition-colors">
            Terms of Service
          </Link>
          <span>&middot;</span>
          <Link to="/privacy" className="hover:text-white transition-colors">
            Privacy Policy
          </Link>
        </div>
      </motion.div>
    </div>
  )
}
