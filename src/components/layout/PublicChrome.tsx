import { Link } from 'react-router-dom'
import Logo from '@/components/layout/Logo'
import { MANUAL_PAYMENT } from '@/services/subscriptionService'

/** Header and footer shared by the landing, company and policy pages. */
export function PublicHeader() {
  return (
    <header className="relative z-10 mx-auto flex h-[76px] w-full max-w-[1200px] items-center gap-6 px-[18px] lg:px-7">
      <Logo />
      <nav aria-label="Main" className="mx-auto hidden gap-1 rounded-full border border-[#231F38] bg-[#100E1B]/80 p-1 lg:flex">
        {[
          ['/#levels', 'What you get'],
          ['/#oi', 'OI data'],
          ['/#pricing', 'Pricing'],
          ['/contact', 'Contact'],
        ].map(([to, name]) => (
          <a key={to} href={to} className="inline-flex min-h-[40px] items-center rounded-full px-4 text-sm font-semibold text-[#A9A4C4] transition-colors hover:bg-[#1D1836] hover:text-white">
            {name}
          </a>
        ))}
      </nav>
      <div className="ml-auto flex items-center gap-2 lg:ml-0">
        <Link to="/login" className="ze-btn ze-sec !px-3.5">
          Sign in
        </Link>
        <a href="/#pricing" className="ze-btn ze-pri !hidden sm:!inline-flex">
          Join now
        </a>
      </div>
    </header>
  )
}

const link = 'inline-flex min-h-[40px] items-center text-[#A9A4C4] transition-colors hover:text-white lg:min-h-[30px]'

export function PublicFooter() {
  return (
    <footer className="mt-20 border-t border-[#1D1930] pb-9 pt-11 text-sm lg:mt-28">
      <div className="mx-auto grid max-w-[1200px] gap-7 px-[18px] sm:grid-cols-2 lg:grid-cols-[1.6fr_1fr_1fr] lg:gap-10 lg:px-7">
        <div className="sm:col-span-2 lg:col-span-1">
          <Logo />
          <p className="mt-3.5 max-w-[52ch] text-[13px] leading-relaxed text-[#8F89AE]">
            For information and education only. Zonal Edge does not guarantee profits or specific trading outcomes. You are responsible for your own
            trading decisions and should understand market risks.
          </p>
        </div>
        <div className="flex flex-col items-start">
          <strong className="mb-1.5">Company</strong>
          <Link to="/about" className={link}>About us</Link>
          <Link to="/contact" className={link}>Contact</Link>
          <a href={MANUAL_PAYMENT.whatsappUrl} target="_blank" rel="noopener noreferrer" className={link}>Chat on WhatsApp</a>
          <a href={`mailto:${MANUAL_PAYMENT.contactEmail}`} className={link}>{MANUAL_PAYMENT.contactEmail}</a>
        </div>
        <div className="flex flex-col items-start">
          <strong className="mb-1.5">Policies</strong>
          <Link to="/terms" className={link}>Terms and conditions</Link>
          <Link to="/privacy" className={link}>Privacy policy</Link>
          <Link to="/refund-policy" className={link}>Refund policy</Link>
          <Link to="/cancellation-policy" className={link}>Cancellation policy</Link>
          <Link to="/sebi-disclaimer" className={link}>SEBI disclaimer</Link>
        </div>
      </div>
      <p className="mx-auto mt-8 max-w-[1200px] px-[18px] text-xs text-[#8F89AE] lg:px-7">© {new Date().getFullYear()} Zonal Edge, Puducherry, India</p>
    </footer>
  )
}
