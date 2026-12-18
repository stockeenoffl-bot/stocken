import { useState } from 'react'
import { useNavigate, Link } from 'react-router-dom'
import { supabase } from '@/lib/supabase'
import { isKnownSuperAdminEmail } from '@/contexts/AuthContext'
import { MANUAL_PAYMENT } from '@/services/subscriptionService'
import PasswordInput from '@/components/PasswordInput'
import AuthShell from '@/components/layout/AuthShell'
import { toast } from 'sonner'
import { Loader2, MessageCircle } from 'lucide-react'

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
    <AuthShell
      title="Sign in"
      about="Use the email and password of your Zonal Edge account."
      footer={
        <>
          <a href={MANUAL_PAYMENT.whatsappUrl} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-[44px] items-center gap-1.5 hover:text-white">
            <MessageCircle size={15} /> Get help on WhatsApp
          </a>
          <Link to="/terms" className="inline-flex min-h-[44px] items-center hover:text-white">
            Terms
          </Link>
          <Link to="/privacy" className="inline-flex min-h-[44px] items-center hover:text-white">
            Privacy
          </Link>
        </>
      }
    >
      {notice?.type === 'error' && (
        <p role="alert" className="ze-rise mb-4 rounded-[10px] bg-[#351726] px-3.5 py-3 text-sm text-[#FFC2CC]">
          {notice.message}
        </p>
      )}
      {notice?.type === 'not-accepted' && (
        <div role="alert" className="ze-rise mb-4 rounded-[10px] bg-[#33240F] px-3.5 py-3 text-sm">
          <p className="font-bold c-inv">This account is not open right now</p>
          <p className="mt-1 text-[#E9DCC6]">
            {notice.email} cannot sign in at the moment. Message us on WhatsApp and we will look into it, or use another email.
          </p>
          <div className="mt-3 flex flex-wrap gap-2">
            <a href={MANUAL_PAYMENT.whatsappUrl} target="_blank" rel="noopener noreferrer" className="ze-btn ze-ok">
              Message us
            </a>
            <button
              type="button"
              className="ze-btn ze-sec"
              onClick={() => {
                setEmail('')
                setPassword('')
                setNotice(null)
              }}
            >
              Use another email
            </button>
          </div>
        </div>
      )}

      <form onSubmit={handleLogin} className="space-y-4">
        <div>
          <label htmlFor="login-email" className="mb-1.5 block text-[13px] font-semibold text-[#C6C1DD]">
            Email address
          </label>
          <input id="login-email" type="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} className="ze-in" />
        </div>
        <div>
          <div className="flex items-center justify-between">
            <label htmlFor="login-password" className="mb-1.5 block text-[13px] font-semibold text-[#C6C1DD]">
              Password
            </label>
            <Link to="/forgot-password" className="-mt-2.5 inline-flex min-h-[44px] items-center text-[13px] font-semibold text-[#BBAAFF] hover:underline">
              Forgot password?
            </Link>
          </div>
          <PasswordInput id="login-password" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} />
        </div>
        <button type="submit" disabled={loading} className="ze-btn ze-pri !min-h-[48px] w-full">
          {loading && <Loader2 className="animate-spin" size={17} />}
          {loading ? 'Signing in' : 'Sign in'}
        </button>
      </form>
      <p className="mt-4 text-center text-sm text-[#A9A4C4]">
        New to Zonal Edge?{' '}
        <Link to="/register" className="inline-flex min-h-[44px] items-center font-bold text-[#BBAAFF] hover:underline">
          Create an account
        </Link>
      </p>
    </AuthShell>
  )
}
