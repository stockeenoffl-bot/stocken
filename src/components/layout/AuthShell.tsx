import type { ReactNode } from 'react'
import Coil from '@/components/layout/Coil'
import Logo from '@/components/layout/Logo'

/** Frame for every signed-out form: logo, title, one card. */
export default function AuthShell({ title, about, children, footer }: { title: string; about?: ReactNode; children: ReactNode; footer?: ReactNode }) {
  return (
    <div className="lp-hero flex min-h-[100dvh] flex-col items-center justify-center px-4 py-8">
      <div className="lp-glow" aria-hidden="true" />
      <Coil />
      <div className="relative z-[1] w-full max-w-[440px]">
        <div className="ze-rise mb-5 flex justify-center">
          <Logo />
        </div>
        <main className="lp-glass ze-rise p-5 sm:p-7" style={{ animationDelay: '80ms' }}>
          <h1 className="text-2xl font-extrabold tracking-[-0.02em]">{title}</h1>
          {about && <div className="mt-1.5 text-sm text-[#A9A4C4]">{about}</div>}
          <div className="mt-5">{children}</div>
        </main>
        {footer && <div className="relative mt-3 flex flex-wrap items-center justify-center gap-x-5 text-sm text-[#A9A4C4]">{footer}</div>}
      </div>
    </div>
  )
}
