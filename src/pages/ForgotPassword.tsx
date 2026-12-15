import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { supabase } from '@/lib/supabase'
import { motion } from 'framer-motion'
import { Mail, ArrowLeft, Loader2, CheckCircle2, AlertTriangle, RefreshCw } from 'lucide-react'

function getResetRedirectUrl(): string {
  const configured = (import.meta.env.VITE_SITE_URL as string | undefined)?.trim()
  const origin = (configured || window.location.origin).replace(/\/+$/, '')
  return `${origin}/reset-password`
}

export default function ForgotPassword() {
  const [email, setEmail] = useState('')
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [submitted, setSubmitted] = useState(false)
  const [cooldown, setCooldown] = useState(0)

  useEffect(() => {
    if (cooldown <= 0) return
    const t = setInterval(() => {
      setCooldown((prev) => (prev <= 1 ? 0 : prev - 1))
    }, 1000)
    return () => clearInterval(t)
  }, [cooldown])

  const sendResetLink = async (targetEmail: string) => {
    setLoading(true)
    setError(null)

    try {
      const cleanEmail = targetEmail.trim().toLowerCase()
      const { error: resetError } = await supabase.auth.resetPasswordForEmail(cleanEmail, {
        redirectTo: getResetRedirectUrl(),
      })

      if (resetError) {
        if (/rate limit/i.test(resetError.message)) {
          setError('Too many reset emails requested. Please wait a couple of minutes before trying again.')
        } else {
          setError(resetError.message)
        }
        return
      }

      setSubmitted(true)
      setCooldown(60)
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to send reset link')
    } finally {
      setLoading(false)
    }
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    await sendResetLink(email)
  }

  return (
    <div className="min-h-screen flex items-center justify-center bg-[var(--bg-primary)] p-4">
      <motion.div
        initial={{ opacity: 0, y: 16 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.25 }}
        className="w-full max-w-md p-7 sm:p-8 rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-secondary)] shadow-2xl"
      >
        <Link
          to="/login"
          className="inline-flex items-center gap-1.5 text-xs text-[var(--text-muted)] hover:text-white mb-6 transition-colors"
        >
          <ArrowLeft size={14} /> Back to Sign In
        </Link>

        {submitted ? (
          <div className="text-center py-2">
            <div className="w-14 h-14 rounded-2xl bg-emerald-500/15 border border-emerald-500/30 text-emerald-400 flex items-center justify-center mx-auto mb-4">
              <CheckCircle2 size={28} />
            </div>
            <h2 className="text-xl font-bold text-[var(--text-primary)] mb-2">Check Your Email</h2>
            <p className="text-xs text-[var(--text-secondary)] mb-5 leading-relaxed">
              If an account exists for <strong className="text-white font-mono">{email.trim().toLowerCase()}</strong>,
              we&apos;ve sent a secure password reset link. Click the link in your email to set a new password.
            </p>

            {error && (
              <div className="mb-4 p-3 rounded-lg bg-rose-500/10 border border-rose-500/25 text-rose-300 text-xs text-left flex items-start gap-2">
                <AlertTriangle size={15} className="shrink-0 mt-0.5 text-rose-400" />
                <span>{error}</span>
              </div>
            )}

            <div className="space-y-2.5">
              <button
                type="button"
                disabled={loading || cooldown > 0}
                onClick={() => void sendResetLink(email)}
                className="w-full py-2.5 rounded-lg bg-[var(--bg-tertiary)] border border-[var(--border-subtle)] text-[var(--text-primary)] text-xs font-semibold hover:border-[var(--accent-indigo)] transition-all flex items-center justify-center gap-2 disabled:opacity-50"
              >
                <RefreshCw size={13} className={loading ? 'animate-spin' : ''} />
                {cooldown > 0 ? `Resend available in ${cooldown}s` : 'Resend Reset Link'}
              </button>

              <Link
                to="/login"
                className="inline-block w-full py-2.5 rounded-lg bg-[var(--accent-indigo)] text-white text-sm font-semibold hover:brightness-110 transition-all text-center"
              >
                Return to Sign In
              </Link>
            </div>
          </div>
        ) : (
          <>
            <div className="text-center mb-6">
              <Link to="/" className="inline-flex items-center gap-2.5 mb-3">
                <img
                  src="/images/ZonalEdge.jpeg"
                  alt="Zonal Edge"
                  className="w-8 h-8 rounded-lg object-cover ring-1 ring-white/10"
                />
                <span className="text-base font-bold text-white">Zonal Edge</span>
              </Link>
              <h1 className="text-2xl font-bold text-[var(--text-primary)] tracking-tight">Reset Password</h1>
              <p className="text-xs text-[var(--text-muted)] mt-1.5">
                Enter your registered email address and we&apos;ll send you a secure link to create a new password.
              </p>
            </div>

            {error && (
              <div className="mb-4 p-3.5 rounded-xl bg-rose-500/10 border border-rose-500/25 text-rose-300 text-xs flex items-start gap-2.5">
                <AlertTriangle size={15} className="shrink-0 mt-0.5 text-rose-400" />
                <span className="leading-relaxed">{error}</span>
              </div>
            )}

            <form onSubmit={handleSubmit} className="space-y-4">
              <div>
                <label
                  htmlFor="forgot-email"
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
                    id="forgot-email"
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

              <button
                type="submit"
                disabled={loading}
                className="w-full py-2.5 rounded-lg bg-[var(--accent-indigo)] text-white text-sm font-semibold hover:brightness-110 transition-all flex items-center justify-center gap-2 mt-4 disabled:opacity-60 shadow-lg shadow-indigo-500/15"
              >
                {loading ? <Loader2 className="animate-spin" size={16} /> : null}
                {loading ? 'Sending link...' : 'Send Password Reset Link'}
              </button>
            </form>
          </>
        )}
      </motion.div>
    </div>
  )
}
