import { Link } from 'react-router-dom'
import { motion } from 'framer-motion'
import { ShieldCheck, MessageCircle, ArrowLeft } from 'lucide-react'
import { MANUAL_PAYMENT } from '@/services/subscriptionService'

/**
 * Public self-registration is disabled — accounts are created directly by the Administrator
 * from the Admin User Management portal.
 */
export default function Register() {
  return (
    <div className="min-h-screen flex items-center justify-center bg-[var(--bg-primary)] p-4 py-10">
      <motion.div
        initial={{ opacity: 0, y: 14 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.25 }}
        className="w-full max-w-md p-7 sm:p-8 rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-secondary)] shadow-2xl text-center"
      >
        <Link to="/" className="inline-flex items-center gap-2.5 mb-5 group">
          <img
            src="/images/ZonalEdge.jpeg"
            alt="Zonal Edge"
            className="w-9 h-9 rounded-lg object-cover ring-1 ring-white/10"
          />
          <span className="text-lg font-bold tracking-tight text-white group-hover:text-indigo-300 transition-colors">
            Zonal Edge
          </span>
        </Link>

        <div className="w-14 h-14 rounded-2xl bg-indigo-500/15 border border-indigo-500/30 text-indigo-400 flex items-center justify-center mx-auto mb-4">
          <ShieldCheck size={28} />
        </div>

        <h1 className="text-xl font-bold text-[var(--text-primary)]">
          Admin-Managed Membership
        </h1>

        <p className="text-xs text-[var(--text-secondary)] mt-2.5 leading-relaxed">
          Member accounts and subscriptions on Zonal Edge are provisioned directly by our administrator.
          Reach out on WhatsApp to activate your plan and receive your login credentials.
        </p>

        <div className="mt-6 space-y-2.5">
          <a
            href={MANUAL_PAYMENT.whatsappUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="w-full py-2.5 px-4 rounded-lg bg-emerald-500/15 border border-emerald-500/30 text-emerald-400 hover:bg-emerald-500/25 text-xs font-semibold transition-all flex items-center justify-center gap-2"
          >
            <MessageCircle size={15} />
            Contact Admin on WhatsApp for Access
          </a>

          <Link
            to="/login"
            className="w-full py-2.5 px-4 rounded-lg bg-[var(--accent-indigo)] text-white text-sm font-semibold hover:brightness-110 transition-all flex items-center justify-center gap-2"
          >
            Already Have Credentials? Sign In
          </Link>

          <Link
            to="/"
            className="inline-flex items-center justify-center gap-1.5 text-xs text-[var(--text-muted)] hover:text-white pt-2 transition-colors"
          >
            <ArrowLeft size={13} /> Back to Home
          </Link>
        </div>
      </motion.div>
    </div>
  )
}
