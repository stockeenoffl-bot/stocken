import { useEffect, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { supabase } from '@/lib/supabase'
import { useAuth } from '@/contexts/AuthContext'
import { motion } from 'framer-motion'
import {
  Lock,
  Eye,
  EyeOff,
  Loader2,
  CheckCircle2,
  AlertTriangle,
  KeyRound,
  ArrowLeft,
} from 'lucide-react'

function getPasswordStrength(pw: string): { score: number; label: string; color: string } {
  if (!pw) return { score: 0, label: '', color: '' }
  let score = 0
  if (pw.length >= 6) score += 1
  if (pw.length >= 8) score += 1
  if (/[A-Z]/.test(pw) && /[a-z]/.test(pw)) score += 1
  if (/\d/.test(pw) || /[^A-Za-z0-9]/.test(pw)) score += 1
  if (score <= 1) return { score: 1, label: 'Weak', color: 'bg-rose-500' }
  if (score === 2) return { score: 2, label: 'Fair', color: 'bg-amber-500' }
  if (score === 3) return { score: 3, label: 'Good', color: 'bg-sky-500' }
  return { score: 4, label: 'Strong', color: 'bg-emerald-500' }
}

export default function ResetPassword() {
  const navigate = useNavigate()
  const { clearRecovery } = useAuth()

  const [verifying, setVerifying] = useState(true)
  const [hasValidSession, setHasValidSession] = useState(false)
  const [linkError, setLinkError] = useState<string | null>(null)

  const [password, setPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [showPassword, setShowPassword] = useState(false)
  const [showConfirm, setShowConfirm] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const [formError, setFormError] = useState<string | null>(null)
  const [completed, setCompleted] = useState(false)

  const strength = getPasswordStrength(password)

  useEffect(() => {
    let active = true

    const verifyRecovery = async () => {
      try {
        const url = new URL(window.location.href)
        const errorDesc =
          url.searchParams.get('error_description') ||
          new URLSearchParams(url.hash.replace(/^#/, '')).get('error_description')

        if (errorDesc) {
          if (active) {
            setLinkError(errorDesc.replace(/\+/g, ' '))
            setVerifying(false)
          }
          return
        }

        // Handle PKCE flow (?code=...)
        const code = url.searchParams.get('code')
        if (code) {
          const { error: exchangeError } = await supabase.auth.exchangeCodeForSession(code)
          if (exchangeError) {
            if (active) {
              setLinkError('This password reset link has expired or was already used.')
              setVerifying(false)
            }
            return
          }
          // Clean up code from URL bar
          window.history.replaceState({}, document.title, '/reset-password')
        }

        // Check active recovery session (covers both PKCE and implicit #access_token hash)
        const { data } = await supabase.auth.getSession()
        if (data.session) {
          if (active) {
            setHasValidSession(true)
            setVerifying(false)
          }
          return
        }

        // Give Supabase client a brief moment to parse implicit hash tokens if present
        if (url.hash.includes('access_token') || url.hash.includes('type=recovery')) {
          await new Promise((r) => setTimeout(r, 700))
          const { data: retryData } = await supabase.auth.getSession()
          if (active) {
            if (retryData.session) {
              setHasValidSession(true)
            } else {
              setLinkError('This password reset link has expired or is invalid. Please request a new one.')
            }
            setVerifying(false)
          }
          return
        }

        if (active) {
          setLinkError('No active password reset session found. Please request a fresh reset link.')
          setVerifying(false)
        }
      } catch {
        if (active) {
          setLinkError('Could not verify your reset link. Please request a new password reset email.')
          setVerifying(false)
        }
      }
    }

    // Also listen for PASSWORD_RECOVERY arriving asynchronously
    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((event, session) => {
      if (!active) return
      if ((event === 'PASSWORD_RECOVERY' || event === 'SIGNED_IN') && session) {
        setHasValidSession(true)
        setLinkError(null)
        setVerifying(false)
      }
    })

    void verifyRecovery()

    return () => {
      active = false
      subscription.unsubscribe()
    }
  }, [])

  const handleUpdatePassword = async (e: React.FormEvent) => {
    e.preventDefault()
    setFormError(null)

    if (password.length < 6) {
      setFormError('New password must be at least 6 characters long.')
      return
    }
    if (password !== confirmPassword) {
      setFormError('Passwords do not match. Please retype and try again.')
      return
    }

    setSubmitting(true)
    try {
      const { error } = await supabase.auth.updateUser({ password })
      if (error) {
        setFormError(error.message)
        return
      }

      clearRecovery()
      await supabase.auth.signOut()
      setCompleted(true)
    } catch (err: unknown) {
      setFormError(err instanceof Error ? err.message : 'Failed to update password')
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <div className="min-h-screen flex items-center justify-center bg-[var(--bg-primary)] p-4">
      <motion.div
        initial={{ opacity: 0, y: 16 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.25 }}
        className="w-full max-w-md p-7 sm:p-8 rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-secondary)] shadow-2xl"
      >
        {verifying ? (
          <div className="py-10 text-center space-y-3">
            <Loader2 className="animate-spin text-[var(--accent-indigo)] mx-auto" size={28} />
            <p className="text-sm font-medium text-[var(--text-primary)]">Verifying reset link...</p>
            <p className="text-xs text-[var(--text-muted)]">Please wait a moment while we validate your session.</p>
          </div>
        ) : completed ? (
          <div className="text-center py-2">
            <div className="w-14 h-14 rounded-2xl bg-emerald-500/15 border border-emerald-500/30 text-emerald-400 flex items-center justify-center mx-auto mb-4">
              <CheckCircle2 size={28} />
            </div>
            <h2 className="text-xl font-bold text-[var(--text-primary)] mb-2">Password Updated</h2>
            <p className="text-xs text-[var(--text-secondary)] mb-6 leading-relaxed">
              Your password has been changed successfully. You can now sign in to your Zonal Edge account using your new password.
            </p>
            <button
              type="button"
              onClick={() => navigate('/login', { replace: true })}
              className="w-full py-2.5 rounded-lg bg-[var(--accent-indigo)] text-white text-sm font-semibold hover:brightness-110 transition-all"
            >
              Sign In with New Password
            </button>
          </div>
        ) : !hasValidSession ? (
          <div className="text-center py-2">
            <div className="w-14 h-14 rounded-2xl bg-rose-500/15 border border-rose-500/30 text-rose-400 flex items-center justify-center mx-auto mb-4">
              <AlertTriangle size={28} />
            </div>
            <h2 className="text-xl font-bold text-[var(--text-primary)] mb-2">Reset Link Expired</h2>
            <p className="text-xs text-[var(--text-secondary)] mb-6 leading-relaxed">
              {linkError || 'This password reset link is invalid or has expired. Please request a new one.'}
            </p>
            <div className="space-y-2.5">
              <Link
                to="/forgot-password"
                className="inline-block w-full py-2.5 rounded-lg bg-[var(--accent-indigo)] text-white text-sm font-semibold hover:brightness-110 transition-all text-center"
              >
                Request New Reset Link
              </Link>
              <Link
                to="/login"
                className="inline-flex items-center justify-center gap-1.5 w-full py-2.5 rounded-lg bg-[var(--bg-tertiary)] border border-[var(--border-subtle)] text-[var(--text-secondary)] hover:text-white text-xs font-medium transition-colors"
              >
                <ArrowLeft size={14} /> Back to Sign In
              </Link>
            </div>
          </div>
        ) : (
          <>
            <div className="text-center mb-6">
              <div className="w-12 h-12 rounded-2xl bg-[var(--accent-indigo)]/15 border border-[var(--accent-indigo)]/30 text-[var(--accent-indigo)] flex items-center justify-center mx-auto mb-3">
                <KeyRound size={22} />
              </div>
              <h1 className="text-2xl font-bold text-[var(--text-primary)] tracking-tight">
                Set New Password
              </h1>
              <p className="text-xs text-[var(--text-muted)] mt-1.5">
                Choose a strong password for your Zonal Edge account.
              </p>
            </div>

            {formError && (
              <div className="mb-4 p-3.5 rounded-xl bg-rose-500/10 border border-rose-500/25 text-rose-300 text-xs flex items-start gap-2.5">
                <AlertTriangle size={15} className="shrink-0 mt-0.5 text-rose-400" />
                <span className="leading-relaxed">{formError}</span>
              </div>
            )}

            <form onSubmit={handleUpdatePassword} className="space-y-4">
              <div>
                <label
                  htmlFor="new-password"
                  className="block text-xs font-medium text-[var(--text-secondary)] mb-1.5"
                >
                  New Password
                </label>
                <div className="relative">
                  <Lock
                    className="absolute left-3.5 top-1/2 -translate-y-1/2 text-[var(--text-muted)]"
                    size={15}
                  />
                  <input
                    id="new-password"
                    type={showPassword ? 'text' : 'password'}
                    autoComplete="new-password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    required
                    minLength={6}
                    className="w-full pl-10 pr-10 py-2.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-tertiary)] text-[var(--text-primary)] text-sm focus:outline-none focus:border-[var(--accent-indigo)] focus:ring-1 focus:ring-[var(--accent-indigo)]/40 transition-all"
                    placeholder="Enter new password"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword(!showPassword)}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-[var(--text-muted)] hover:text-white"
                  >
                    {showPassword ? <EyeOff size={16} /> : <Eye size={16} />}
                  </button>
                </div>

                {password.length > 0 && (
                  <div className="mt-1.5 flex items-center gap-2">
                    <div className="flex-1 grid grid-cols-4 gap-1">
                      {[1, 2, 3, 4].map((step) => (
                        <div
                          key={step}
                          className={`h-1 rounded-full transition-colors ${
                            step <= strength.score ? strength.color : 'bg-[var(--bg-elevated)]'
                          }`}
                        />
                      ))}
                    </div>
                    <span className="text-[10px] font-medium text-[var(--text-muted)]">
                      {strength.label}
                    </span>
                  </div>
                )}
              </div>

              <div>
                <label
                  htmlFor="confirm-new-password"
                  className="block text-xs font-medium text-[var(--text-secondary)] mb-1.5"
                >
                  Confirm New Password
                </label>
                <div className="relative">
                  <Lock
                    className="absolute left-3.5 top-1/2 -translate-y-1/2 text-[var(--text-muted)]"
                    size={15}
                  />
                  <input
                    id="confirm-new-password"
                    type={showConfirm ? 'text' : 'password'}
                    autoComplete="new-password"
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                    required
                    minLength={6}
                    className="w-full pl-10 pr-10 py-2.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-tertiary)] text-[var(--text-primary)] text-sm focus:outline-none focus:border-[var(--accent-indigo)] focus:ring-1 focus:ring-[var(--accent-indigo)]/40 transition-all"
                    placeholder="Confirm new password"
                  />
                  <button
                    type="button"
                    onClick={() => setShowConfirm(!showConfirm)}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-[var(--text-muted)] hover:text-white"
                  >
                    {showConfirm ? <EyeOff size={16} /> : <Eye size={16} />}
                  </button>
                </div>
              </div>

              <button
                type="submit"
                disabled={submitting}
                className="w-full py-2.5 rounded-lg bg-[var(--accent-indigo)] text-white text-sm font-semibold hover:brightness-110 transition-all flex items-center justify-center gap-2 mt-4 disabled:opacity-60 shadow-lg shadow-indigo-500/15"
              >
                {submitting ? <Loader2 className="animate-spin" size={16} /> : null}
                {submitting ? 'Updating Password...' : 'Update Password'}
              </button>
            </form>
          </>
        )}
      </motion.div>
    </div>
  )
}
