import { useState } from 'react'
import { useNavigate, Link } from 'react-router-dom'
import { supabase } from '@/lib/supabase'
import { isKnownSuperAdminEmail } from '@/contexts/AuthContext'
import { MANUAL_PAYMENT } from '@/services/subscriptionService'
import { motion, AnimatePresence } from 'framer-motion'
import {
  Mail,
  Lock,
  User,
  Loader2,
  Eye,
  EyeOff,
  Clock,
  ShieldAlert,
  X,
  FileText,
  AlertTriangle,
  LineChart,
  PenSquare,
  MessageCircle,
  CheckCircle2,
} from 'lucide-react'

function getSiteOrigin(): string {
  const configured = (import.meta.env.VITE_SITE_URL as string | undefined)?.trim()
  return (configured || window.location.origin).replace(/\/+$/, '')
}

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

export default function Register() {
  const navigate = useNavigate()
  const [fullName, setFullName] = useState('')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [showPassword, setShowPassword] = useState(false)
  const [showConfirmPassword, setShowConfirmPassword] = useState(false)
  const [selectedRole, setSelectedRole] = useState<'user' | 'editor'>('user')

  const [agreedTerms, setAgreedTerms] = useState(false)
  const [showTermsModal, setShowTermsModal] = useState(false)

  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [successInfo, setSuccessInfo] = useState<{
    email: string
    needsEmailVerification: boolean
  } | null>(null)

  const strength = getPasswordStrength(password)

  const handleRegister = async (e: React.FormEvent) => {
    e.preventDefault()
    setError(null)

    const cleanName = fullName.trim()
    const cleanEmail = email.trim().toLowerCase()

    if (!cleanName) {
      setError('Please enter your full name.')
      return
    }

    if (!agreedTerms) {
      setError(
        'Please review and accept the Terms of Service, Privacy Policy, and Refund & Cancellation Policies to proceed.'
      )
      return
    }

    if (password !== confirmPassword) {
      setError('Passwords do not match. Please verify and retype.')
      return
    }

    if (password.length < 6) {
      setError('Password must be at least 6 characters long.')
      return
    }

    setLoading(true)

    try {
      const { data, error: signUpError } = await supabase.auth.signUp({
        email: cleanEmail,
        password,
        options: {
          emailRedirectTo: `${getSiteOrigin()}/login`,
          data: {
            full_name: cleanName,
            role: selectedRole,
          },
        },
      })

      if (signUpError) {
        if (/already registered/i.test(signUpError.message) || signUpError.status === 422) {
          setError('This email is already registered. Please sign in to your account.')
        } else {
          setError(signUpError.message)
        }
        return
      }

      // Supabase returns empty identities array when email already exists and confirmations are enabled
      if (data.user && Array.isArray(data.user.identities) && data.user.identities.length === 0) {
        setError('This email is already registered. Please sign in or reset your password.')
        return
      }

      if (data.user) {
        const superAdmin = isKnownSuperAdminEmail(cleanEmail)

        if (data.session) {
          // Ensure profile exists with pending status (or active for superadmin)
          try {
            await supabase.from('profiles').upsert(
              {
                id: data.user.id,
                email: cleanEmail,
                full_name: cleanName,
                display_name: cleanName,
                role: superAdmin ? 'super_admin' : selectedRole,
                status: superAdmin ? 'active' : 'pending',
              },
              { onConflict: 'id' }
            )
          } catch (profileErr) {
            console.warn('Profile sync note:', profileErr)
          }

          if (superAdmin) {
            navigate('/dashboard', { replace: true })
            return
          }

          // Sign out immediately so new accounts must wait for Admin approval before entering
          await supabase.auth.signOut()
          setSuccessInfo({ email: cleanEmail, needsEmailVerification: false })
        } else {
          setSuccessInfo({ email: cleanEmail, needsEmailVerification: true })
        }
      }
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Failed to register account'
      setError(msg)
    } finally {
      setLoading(false)
    }
  }

  // Account Created -> Pending Admin Approval Screen
  if (successInfo) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[var(--bg-primary)] p-4">
        <motion.div
          initial={{ opacity: 0, scale: 0.96 }}
          animate={{ opacity: 1, scale: 1 }}
          transition={{ duration: 0.2 }}
          className="w-full max-w-md p-7 sm:p-8 rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-secondary)] shadow-2xl text-center"
        >
          <div className="w-16 h-16 rounded-2xl bg-amber-500/15 border border-amber-500/30 text-amber-400 flex items-center justify-center mx-auto mb-4">
            <Clock size={30} />
          </div>

          <h2 className="text-xl font-bold text-[var(--text-primary)]">
            Account Created — Approval Required
          </h2>

          <p className="text-xs text-[var(--text-secondary)] mt-2.5 leading-relaxed">
            Your account for <strong className="text-white font-mono">{successInfo.email}</strong> has been created.
            An administrator needs to provide access before you can log in and view the platform.
          </p>

          <div className="mt-5 p-4 rounded-xl bg-[var(--bg-tertiary)] border border-[var(--border-subtle)] text-left space-y-2.5 text-xs">
            <div className="flex items-center gap-2.5 text-emerald-400">
              <CheckCircle2 size={15} className="shrink-0" />
              <span>1. Account registration submitted</span>
            </div>
            {successInfo.needsEmailVerification && (
              <div className="flex items-center gap-2.5 text-sky-400">
                <Mail size={15} className="shrink-0" />
                <span>2. Confirm the verification email sent to your inbox</span>
              </div>
            )}
            <div className="flex items-center gap-2.5 text-amber-400">
              <Clock size={15} className="shrink-0" />
              <span>
                {successInfo.needsEmailVerification ? '3.' : '2.'} Admin reviews &amp; grants portal access
              </span>
            </div>
            <div className="flex items-center gap-2.5 text-[var(--text-muted)]">
              <Lock size={15} className="shrink-0" />
              <span>
                {successInfo.needsEmailVerification ? '4.' : '3.'} Log in with your email &amp; password once approved
              </span>
            </div>
          </div>

          <div className="mt-6 space-y-2.5">
            <a
              href={MANUAL_PAYMENT.whatsappUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="w-full py-2.5 px-4 rounded-lg bg-emerald-500/15 border border-emerald-500/30 text-emerald-400 hover:bg-emerald-500/25 text-xs font-semibold transition-all flex items-center justify-center gap-2"
            >
              <MessageCircle size={15} />
              Message Admin on WhatsApp to Activate
            </a>

            <button
              type="button"
              onClick={() => navigate('/login')}
              className="w-full py-2.5 rounded-lg bg-[var(--accent-indigo)] text-white text-sm font-semibold hover:brightness-110 transition-all"
            >
              Go to Sign In
            </button>
          </div>
        </motion.div>
      </div>
    )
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
          <Link to="/" className="inline-flex items-center gap-2.5 mb-3 group">
            <img
              src="/images/ZonalEdge.jpeg"
              alt="Zonal Edge"
              className="w-9 h-9 rounded-lg object-cover ring-1 ring-white/10"
            />
            <span className="text-lg font-bold tracking-tight text-white group-hover:text-indigo-300 transition-colors">
              Zonal Edge
            </span>
          </Link>
          <h1 className="text-2xl font-bold text-[var(--text-primary)] tracking-tight">Create an Account</h1>
          <p className="text-xs text-[var(--text-muted)] mt-1.5">
            Register below — an admin will activate your portal access
          </p>
        </div>

        {error && (
          <div className="mb-4 p-3.5 rounded-xl bg-rose-500/10 border border-rose-500/25 text-rose-300 text-xs flex items-start gap-2.5">
            <AlertTriangle size={15} className="shrink-0 mt-0.5 text-rose-400" />
            <span className="leading-relaxed">{error}</span>
          </div>
        )}

        <form onSubmit={handleRegister} className="space-y-3.5">
          {/* Account Role Selection */}
          <div>
            <label className="block text-xs font-semibold text-[var(--text-secondary)] mb-1.5">
              Select Account Role
            </label>
            <div className="grid grid-cols-2 gap-2.5">
              <button
                type="button"
                onClick={() => setSelectedRole('user')}
                className={`p-3 rounded-xl border text-left transition-all ${
                  selectedRole === 'user'
                    ? 'bg-[var(--accent-indigo)]/15 border-[var(--accent-indigo)] text-white shadow-sm'
                    : 'bg-[var(--bg-tertiary)] border-[var(--border-subtle)] text-[var(--text-muted)] hover:text-white'
                }`}
              >
                <div className="flex items-center gap-1.5 font-bold text-xs text-white">
                  <LineChart size={14} className="text-emerald-400" />
                  <span>Subscriber</span>
                </div>
                <p className="text-[10px] text-[var(--text-muted)] mt-1 leading-tight">
                  View live charts, zones, OI data &amp; market analysis
                </p>
              </button>

              <button
                type="button"
                onClick={() => setSelectedRole('editor')}
                className={`p-3 rounded-xl border text-left transition-all ${
                  selectedRole === 'editor'
                    ? 'bg-blue-500/15 border-blue-500 text-white shadow-sm'
                    : 'bg-[var(--bg-tertiary)] border-[var(--border-subtle)] text-[var(--text-muted)] hover:text-white'
                }`}
              >
                <div className="flex items-center gap-1.5 font-bold text-xs text-white">
                  <PenSquare size={14} className="text-blue-400" />
                  <span>Chart Editor</span>
                </div>
                <p className="text-[10px] text-[var(--text-muted)] mt-1 leading-tight">
                  Edit &amp; publish charts/zones (requires admin approval)
                </p>
              </button>
            </div>
          </div>

          {/* Full Name */}
          <div>
            <label htmlFor="reg-name" className="block text-xs font-medium text-[var(--text-secondary)] mb-1">
              Full Name
            </label>
            <div className="relative">
              <User className="absolute left-3.5 top-1/2 -translate-y-1/2 text-[var(--text-muted)]" size={15} />
              <input
                id="reg-name"
                type="text"
                autoComplete="name"
                value={fullName}
                onChange={(e) => setFullName(e.target.value)}
                required
                className="w-full pl-10 pr-3.5 py-2.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-tertiary)] text-[var(--text-primary)] text-sm focus:outline-none focus:border-[var(--accent-indigo)] focus:ring-1 focus:ring-[var(--accent-indigo)]/40 transition-all"
                placeholder="Your full name"
              />
            </div>
          </div>

          {/* Email Address */}
          <div>
            <label htmlFor="reg-email" className="block text-xs font-medium text-[var(--text-secondary)] mb-1">
              Email Address
            </label>
            <div className="relative">
              <Mail className="absolute left-3.5 top-1/2 -translate-y-1/2 text-[var(--text-muted)]" size={15} />
              <input
                id="reg-email"
                type="email"
                autoComplete="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                required
                className="w-full pl-10 pr-3.5 py-2.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-tertiary)] text-[var(--text-primary)] text-sm focus:outline-none focus:border-[var(--accent-indigo)] focus:ring-1 focus:ring-[var(--accent-indigo)]/40 transition-all"
                placeholder="trader@example.com"
              />
            </div>
          </div>

          {/* Password */}
          <div>
            <label htmlFor="reg-password" className="block text-xs font-medium text-[var(--text-secondary)] mb-1">
              Password
            </label>
            <div className="relative">
              <Lock className="absolute left-3.5 top-1/2 -translate-y-1/2 text-[var(--text-muted)]" size={15} />
              <input
                id="reg-password"
                type={showPassword ? 'text' : 'password'}
                autoComplete="new-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                required
                minLength={6}
                className="w-full pl-10 pr-10 py-2.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-tertiary)] text-[var(--text-primary)] text-sm focus:outline-none focus:border-[var(--accent-indigo)] focus:ring-1 focus:ring-[var(--accent-indigo)]/40 transition-all"
                placeholder="Minimum 6 characters"
              />
              <button
                type="button"
                onClick={() => setShowPassword(!showPassword)}
                aria-label={showPassword ? 'Hide password' : 'Show password'}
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
                <span className="text-[10px] font-medium text-[var(--text-muted)]">{strength.label}</span>
              </div>
            )}
          </div>

          {/* Confirm Password */}
          <div>
            <label htmlFor="reg-confirm" className="block text-xs font-medium text-[var(--text-secondary)] mb-1">
              Confirm Password
            </label>
            <div className="relative">
              <Lock className="absolute left-3.5 top-1/2 -translate-y-1/2 text-[var(--text-muted)]" size={15} />
              <input
                id="reg-confirm"
                type={showConfirmPassword ? 'text' : 'password'}
                autoComplete="new-password"
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                required
                minLength={6}
                className="w-full pl-10 pr-10 py-2.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-tertiary)] text-[var(--text-primary)] text-sm focus:outline-none focus:border-[var(--accent-indigo)] focus:ring-1 focus:ring-[var(--accent-indigo)]/40 transition-all"
                placeholder="Re-enter your password"
              />
              <button
                type="button"
                onClick={() => setShowConfirmPassword(!showConfirmPassword)}
                aria-label={showConfirmPassword ? 'Hide confirm password' : 'Show confirm password'}
                className="absolute right-3 top-1/2 -translate-y-1/2 text-[var(--text-muted)] hover:text-white"
              >
                {showConfirmPassword ? <EyeOff size={16} /> : <Eye size={16} />}
              </button>
            </div>
          </div>

          {/* Admin Approval Notice */}
          <div className="p-2.5 rounded-lg bg-amber-500/5 border border-amber-500/20 flex items-center gap-2 text-[11px] text-amber-200/90">
            <Clock size={14} className="shrink-0 text-amber-400" />
            <span>New accounts require administrator approval before first login.</span>
          </div>

          {/* Mandatory Terms, Privacy & Policy Checkbox */}
          <div className="pt-1">
            <div className="flex items-start gap-2.5 p-3 rounded-lg bg-[var(--bg-tertiary)] border border-[var(--border-subtle)]">
              <input
                type="checkbox"
                id="termsCheck"
                checked={agreedTerms}
                onChange={(e) => setAgreedTerms(e.target.checked)}
                className="mt-0.5 h-4 w-4 rounded border-[var(--border-subtle)] text-[var(--accent-indigo)] focus:ring-[var(--accent-indigo)] cursor-pointer accent-indigo-600"
              />
              <label
                htmlFor="termsCheck"
                className="text-xs text-[var(--text-secondary)] leading-relaxed select-none cursor-pointer"
              >
                I have read and agree to the{' '}
                <Link to="/terms" target="_blank" rel="noopener noreferrer" className="text-[var(--accent-indigo)] font-medium hover:underline">
                  Terms of Service
                </Link>
                ,{' '}
                <Link to="/privacy" target="_blank" rel="noopener noreferrer" className="text-[var(--accent-indigo)] font-medium hover:underline">
                  Privacy Policy
                </Link>
                ,{' '}
                <Link to="/refund-policy" target="_blank" rel="noopener noreferrer" className="text-[var(--accent-indigo)] font-medium hover:underline">
                  Return &amp; Refund Policy
                </Link>
                , and{' '}
                <Link to="/cancellation-policy" target="_blank" rel="noopener noreferrer" className="text-[var(--accent-indigo)] font-medium hover:underline">
                  Cancellation Policy
                </Link>
                .
              </label>
            </div>

            <div className="flex justify-end mt-1.5">
              <button
                type="button"
                onClick={() => setShowTermsModal(true)}
                className="text-[11px] text-[var(--accent-indigo)] hover:underline flex items-center gap-1"
              >
                <FileText size={12} /> Read Key Disclosures &amp; Compliance Summary
              </button>
            </div>
          </div>

          <button
            type="submit"
            disabled={loading}
            className="w-full py-2.5 rounded-lg bg-[var(--accent-indigo)] text-white text-sm font-semibold hover:brightness-110 transition-all flex items-center justify-center gap-2 mt-4 disabled:opacity-60 shadow-lg shadow-indigo-500/15"
          >
            {loading ? <Loader2 className="animate-spin" size={16} /> : null}
            {loading
              ? 'Creating account...'
              : `Register as ${selectedRole === 'editor' ? 'Chart Editor' : 'Subscriber'}`}
          </button>
        </form>

        <p className="text-center text-xs text-[var(--text-muted)] mt-6">
          Already have an account?{' '}
          <Link to="/login" className="text-[var(--accent-indigo)] font-semibold hover:underline">
            Sign In
          </Link>
        </p>
      </motion.div>

      {/* Disclosures & Terms Summary Modal */}
      <AnimatePresence>
        {showTermsModal && (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/75 backdrop-blur-sm">
            <motion.div
              initial={{ opacity: 0, scale: 0.95 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.95 }}
              className="w-full max-w-lg rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-secondary)] shadow-2xl flex flex-col max-h-[85vh] overflow-hidden"
            >
              <div className="p-4 border-b border-[var(--border-subtle)] flex items-center justify-between bg-[var(--bg-tertiary)]">
                <div className="flex items-center gap-2">
                  <ShieldAlert className="text-amber-400" size={18} />
                  <h3 className="text-sm font-bold text-[var(--text-primary)]">
                    Legal &amp; Compliance Disclosures
                  </h3>
                </div>
                <button
                  type="button"
                  onClick={() => setShowTermsModal(false)}
                  className="p-1 rounded-md text-[var(--text-muted)] hover:text-white hover:bg-white/10"
                >
                  <X size={18} />
                </button>
              </div>

              <div className="p-6 overflow-y-auto space-y-4 text-xs leading-relaxed text-[var(--text-secondary)]">
                <div className="p-3 rounded-lg border border-indigo-500/30 bg-indigo-500/10 space-y-1">
                  <p className="font-bold text-white">This website is operated by Zonal Edge</p>
                  <p className="text-[11px] text-indigo-200">Trade Name: Zonal Edge</p>
                </div>

                <div className="space-y-1">
                  <p className="font-bold text-[var(--text-primary)]">1. Educational Nature of Services</p>
                  <p>
                    Zonal Edge is an educational market analysis portal providing market structure models, zones,
                    liquidation levels, and OI analytics for Indian equities and indices (Nifty, Sensex). It does NOT
                    provide SEBI-registered advisory services or guaranteed trading returns.
                  </p>
                </div>

                <div className="space-y-1">
                  <p className="font-bold text-[var(--text-primary)]">2. Refund Policy</p>
                  <p className="p-2.5 rounded bg-[var(--bg-tertiary)] border border-[var(--border-subtle)] italic">
                    “All purchases and subscription payments made on Zonal Edge are final and non-refundable. Once a
                    purchase is completed, no refunds will be issued. Users are advised to review the subscription plan
                    and service details carefully before making a payment.”
                  </p>
                </div>

                <div className="space-y-1">
                  <p className="font-bold text-[var(--text-primary)]">3. Cancellation Policy</p>
                  <p className="p-2.5 rounded bg-[var(--bg-tertiary)] border border-[var(--border-subtle)] italic">
                    “Subscriptions are available for three or twelve months and will automatically cancel at the end of
                    the selected subscription term. The free cancellation policy does not apply. No further action is
                    required to cancel your subscription.”
                  </p>
                </div>

                <div className="space-y-1">
                  <p className="font-bold text-[var(--text-primary)]">4. Market Risk Acknowledgment</p>
                  <p>
                    Trading futures, options, and cash equities in the Indian markets carries substantial capital risk.
                    You bear 100% individual responsibility for all trade executions.
                  </p>
                </div>
              </div>

              <div className="p-4 border-t border-[var(--border-subtle)] bg-[var(--bg-tertiary)] flex justify-end">
                <button
                  type="button"
                  onClick={() => {
                    setAgreedTerms(true)
                    setShowTermsModal(false)
                  }}
                  className="px-4 py-2 rounded-lg bg-[var(--accent-indigo)] text-white text-xs font-semibold hover:brightness-110"
                >
                  I Understand &amp; Accept
                </button>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>
    </div>
  )
}
