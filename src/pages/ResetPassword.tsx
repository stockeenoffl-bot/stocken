import { useEffect, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { supabase } from '@/lib/supabase'
import { useAuth } from '@/contexts/AuthContext'
import PasswordInput from '@/components/PasswordInput'
import AuthShell from '@/components/layout/AuthShell'
import { Loader2 } from 'lucide-react'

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

  const title = verifying ? 'Checking your link' : completed ? 'Password changed' : hasValidSession ? 'Choose a new password' : 'This link no longer works'
  return (
    <AuthShell
      title={title}
      footer={
        <Link to="/login" className="inline-flex min-h-[44px] items-center hover:text-white">
          Back to sign in
        </Link>
      }
    >
      {verifying ? (
        <p className="flex items-center gap-2.5 text-sm text-[#A9A4C4]">
          <Loader2 className="animate-spin" size={18} /> This takes a moment
        </p>
      ) : completed ? (
        <>
          <p className="mb-4 text-sm text-[#C6C1DD]">You can now sign in with your new password.</p>
          <button type="button" onClick={() => navigate('/login', { replace: true })} className="ze-btn ze-pri !min-h-[48px] w-full">
            Sign in
          </button>
        </>
      ) : !hasValidSession ? (
        <>
          <p className="mb-4 text-sm text-[#C6C1DD]">{linkError || 'The reset link is invalid or has expired.'}</p>
          <Link to="/forgot-password" className="ze-btn ze-pri !min-h-[48px] w-full">
            Get a new link
          </Link>
        </>
      ) : (
        <form onSubmit={handleUpdatePassword} className="space-y-4">
          {formError && (
            <p role="alert" className="rounded-[10px] bg-[#351726] px-3.5 py-3 text-sm text-[#FFC2CC]">
              {formError}
            </p>
          )}
          <div>
            <label htmlFor="new-password" className="mb-1.5 block text-[13px] font-semibold text-[#C6C1DD]">
              New password
            </label>
            <PasswordInput id="new-password" autoComplete="new-password" required minLength={6} value={password} onChange={(e) => setPassword(e.target.value)} />
            {password.length > 0 && (
              <div className="mt-2 flex items-center gap-2.5">
                <div className="grid flex-1 grid-cols-4 gap-1">
                  {[1, 2, 3, 4].map((step) => (
                    <span key={step} className={`h-1 rounded-full transition-colors ${step <= strength.score ? strength.color : 'bg-[#2A2542]'}`} />
                  ))}
                </div>
                <span className="text-xs text-[#A9A4C4]">{strength.label}</span>
              </div>
            )}
          </div>
          <div>
            <label htmlFor="confirm-new-password" className="mb-1.5 block text-[13px] font-semibold text-[#C6C1DD]">
              Type it again
            </label>
            <PasswordInput
              id="confirm-new-password"
              autoComplete="new-password"
              required
              minLength={6}
              value={confirmPassword}
              onChange={(e) => setConfirmPassword(e.target.value)}
            />
          </div>
          <button type="submit" disabled={submitting} className="ze-btn ze-pri !min-h-[48px] w-full">
            {submitting && <Loader2 className="animate-spin" size={17} />}
            {submitting ? 'Saving' : 'Save new password'}
          </button>
        </form>
      )}
    </AuthShell>
  )
}
