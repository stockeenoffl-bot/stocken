import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { supabase } from '@/lib/supabase'
import { MANUAL_PAYMENT } from '@/services/subscriptionService'
import AuthShell from '@/components/layout/AuthShell'
import { Loader2, MailCheck, MessageCircle } from 'lucide-react'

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
      let { error: resetError } = await supabase.auth.resetPasswordForEmail(cleanEmail, {
        redirectTo: getResetRedirectUrl(),
      })

      // If Supabase rejects redirectTo because Redirect URLs allowlist wasn't configured yet, retry cleanly
      if (resetError && /redirect/i.test(resetError.message)) {
        const fallbackRes = await supabase.auth.resetPasswordForEmail(cleanEmail)
        resetError = fallbackRes.error
      }

      if (resetError) {
        if (/rate limit|60 seconds/i.test(resetError.message)) {
          setError(
            'Password reset email limit reached. Please wait a couple of minutes or contact the administrator on WhatsApp to reset your password immediately.'
          )
        } else if (/database|unexpected/i.test(resetError.message)) {
          setError(
            'Could not send recovery email right now. Please contact the administrator on WhatsApp to reset your password immediately.'
          )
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
    <AuthShell
      title={submitted ? 'Check your email' : 'Reset your password'}
      about={submitted ? undefined : 'Enter your account email. We send you a link to choose a new password.'}
      footer={
        <>
          <Link to="/login" className="inline-flex min-h-[44px] items-center hover:text-white">
            Back to sign in
          </Link>
          <a href={MANUAL_PAYMENT.whatsappUrl} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-[44px] items-center gap-1.5 hover:text-white">
            <MessageCircle size={15} /> Get help on WhatsApp
          </a>
        </>
      }
    >
      {submitted && (
        <p className="mb-4 flex items-start gap-3 text-sm leading-relaxed text-[#C6C1DD]">
          <MailCheck size={24} className="flex-none c-bull" />
          <span>
            If <strong className="text-white">{email.trim().toLowerCase()}</strong> has an account, a reset link is on its way. Check the spam folder too.
          </span>
        </p>
      )}
      {error && (
        <p role="alert" className="ze-rise mb-4 rounded-[10px] bg-[#351726] px-3.5 py-3 text-sm text-[#FFC2CC]">
          {error}
        </p>
      )}
      {submitted ? (
        <button type="button" disabled={loading || cooldown > 0} onClick={() => void sendResetLink(email)} className="ze-btn ze-sec w-full">
          {cooldown > 0 ? `Send again in ${cooldown} seconds` : 'Send the link again'}
        </button>
      ) : (
        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <label htmlFor="forgot-email" className="mb-1.5 block text-[13px] font-semibold text-[#C6C1DD]">
              Email address
            </label>
            <input id="forgot-email" type="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} className="ze-in" />
          </div>
          <button type="submit" disabled={loading} className="ze-btn ze-pri !min-h-[48px] w-full">
            {loading && <Loader2 className="animate-spin" size={17} />}
            {loading ? 'Sending' : 'Send reset link'}
          </button>
        </form>
      )}
    </AuthShell>
  )
}
