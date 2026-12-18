import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Link, Outlet, useLocation } from 'react-router-dom'
import {
  BarChart3,
  Bell,
  CandlestickChart,
  CreditCard,
  Eye,
  GraduationCap,
  Headphones,
  Home,
  LogOut,
  MoreHorizontal,
  PenLine,
  Plug,
  Shield,
  TicketPercent,
  TrendingUp,
  Users,
  X,
  type LucideIcon,
} from 'lucide-react'
import { toast } from 'sonner'
import Logo from './Logo'
import { useAuth } from '@/contexts/AuthContext'
import { aliceBlueService } from '@/services/aliceBlueService'
import { notificationService, type AppNotification } from '@/services/notificationService'

interface Item {
  to: string
  label: string
  icon: LucideIcon
}

const CLIENT: Item[] = [
  { to: '/app', label: 'Today', icon: CandlestickChart },
  { to: '/app/oi', label: 'OI data', icon: BarChart3 },
  { to: '/app/chart', label: 'Markets', icon: TrendingUp },
  { to: '/app/learning', label: 'Learning', icon: GraduationCap },
  { to: '/app/subscription', label: 'My plan', icon: CreditCard },
]

/** Pages that set their own width: charts and tables go edge to edge. */
const WIDE = ['/dashboard', '/create', '/chart', '/oi', '/app', '/app/chart', '/app/oi']

/** Closes a popover on outside press, Escape or page change. */
function usePopover() {
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLDivElement>(null)
  const { pathname, search } = useLocation()
  useEffect(() => setOpen(false), [pathname, search])
  useEffect(() => {
    if (!open) return
    const down = (e: PointerEvent) => {
      if (!ref.current?.contains(e.target as Node)) setOpen(false)
    }
    const key = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false)
    document.addEventListener('pointerdown', down)
    document.addEventListener('keydown', key)
    return () => {
      document.removeEventListener('pointerdown', down)
      document.removeEventListener('keydown', key)
    }
  }, [open])
  return { open, setOpen, ref }
}

const rowCls =
  'flex w-full min-h-[44px] items-center gap-3 rounded-[9px] px-3 text-left text-sm font-semibold text-[#C6C1DD] transition-colors hover:bg-[#241F3A] hover:text-white'

function MenuLink({ item, on }: { item: Item; on: boolean }) {
  return (
    <Link to={item.to} className={`${rowCls} ${on ? 'bg-[#241C4A] text-white' : ''}`}>
      <item.icon size={18} strokeWidth={1.8} /> {item.label}
    </Link>
  )
}

export default function DashboardLayout({ isClient = false }: { isClient?: boolean }) {
  const { pathname, search } = useLocation()
  const { profile, user, signOut, isSuperAdmin, isAdmin, hasAdminAccess, hasEditorAccess } = useAuth()

  const adminMain: Item[] = [
    { to: '/dashboard', label: 'Overview', icon: Home },
    { to: '/create', label: 'Mark levels', icon: PenLine },
    ...(hasAdminAccess ? [{ to: '/subscriptions?tab=payments', label: 'Payments', icon: CreditCard }] : []),
    { to: '/users', label: 'Members', icon: Users },
    ...(hasAdminAccess ? [] : [{ to: '/oi', label: 'OI data', icon: BarChart3 }]),
  ]
  const adminMore: Item[] = [
    ...(hasAdminAccess
      ? [
          { to: '/subscriptions?tab=coupons', label: 'Coupon codes', icon: TicketPercent },
          { to: '/subscriptions', label: 'Plans and validity', icon: CreditCard },
          { to: '/oi', label: 'OI data', icon: BarChart3 },
        ]
      : []),
    { to: '/chart', label: 'Markets', icon: TrendingUp },
    { to: '/learning', label: 'Learning', icon: GraduationCap },
    ...(hasAdminAccess
      ? [
          { to: '/notifications', label: 'Notifications', icon: Bell },
          { to: '/broker', label: 'Alice Blue feed', icon: Plug },
          { to: '/security', label: 'Security', icon: Shield },
        ]
      : []),
  ]
  const main = isClient ? CLIENT : adminMain
  const here = pathname + (pathname === '/subscriptions' ? search : '')
  const isOn = (to: string) => here === to
  const moreOn = !isClient && adminMore.some((i) => isOn(i.to))

  const more = usePopover()
  const sheet = usePopover()
  const account = usePopover()
  const bell = usePopover()

  const name = profile?.full_name || profile?.email?.split('@')[0] || user?.email?.split('@')[0] || 'Member'
  const role = isSuperAdmin ? 'Super admin' : isAdmin ? 'Admin' : hasEditorAccess ? 'Editor' : 'Member'

  // ----------------------------------------------------------- feed status
  const [feedOn, setFeedOn] = useState(false)
  useEffect(() => {
    if (!hasAdminAccess) return
    const check = () => setFeedOn(aliceBlueService.isConfigured() && aliceBlueService.isSessionActive())
    check()
    void aliceBlueService.refreshStatus()
    window.addEventListener('aliceblue-status-change', check)
    return () => window.removeEventListener('aliceblue-status-change', check)
  }, [hasAdminAccess])

  // ----------------------------------------------------------- notifications (staff only)
  const [notifications, setNotifications] = useState<AppNotification[]>([])
  const profileId = profile?.id
  useEffect(() => {
    if (!hasEditorAccess || !profileId) return
    notificationService.getMyNotifications().then(setNotifications).catch(() => undefined)
    const sub = notificationService.subscribeToNotifications((n) => {
      if (n.user_id === profileId || n.user_id === 'all') {
        setNotifications((prev) => [n, ...prev])
        toast.info(n.title)
      }
    })
    return () => {
      sub.unsubscribe()
    }
  }, [hasEditorAccess, profileId])
  const unread = notifications.filter((n) => !n.is_read).length

  const panel = (extra: string, children: ReactNode) => (
    <div className={`ze-pop ze-popin absolute z-50 p-2 ${extra}`}>{children}</div>
  )

  return (
    <div className="flex min-h-screen flex-col bg-[var(--bg-primary)]">
      <header className="ze-scanline sticky top-0 z-40 flex h-14 items-center gap-3 border-b border-[#1D1930] bg-[#08070F] px-3.5 lg:h-[60px] lg:gap-5 lg:px-5">
        <Logo to={isClient ? '/app' : '/dashboard'} wordClass={isClient ? '' : 'hidden min-[400px]:inline'} />
        {!isClient && <span className="ze-tag t-vio hidden lg:inline-flex">{role}</span>}

        <nav aria-label="Main" className="mx-auto hidden gap-1 lg:flex">
          {main.map((i) => (
            <Link
              key={i.to}
              to={i.to}
              aria-current={isOn(i.to) ? 'page' : undefined}
              className={`inline-flex min-h-[38px] items-center rounded-full px-3.5 text-sm font-semibold transition-colors ${
                isOn(i.to) ? 'bg-[#241C4A] text-white' : 'text-[#A9A4C4] hover:text-white'
              }`}
            >
              {i.label}
            </Link>
          ))}
          {!isClient && (
            <div ref={more.ref} className="relative">
              <button
                type="button"
                aria-expanded={more.open}
                onClick={() => more.setOpen(!more.open)}
                className={`inline-flex min-h-[38px] items-center rounded-full px-3.5 text-sm font-semibold transition-colors ${
                  moreOn || more.open ? 'bg-[#241C4A] text-white' : 'text-[#A9A4C4] hover:text-white'
                }`}
              >
                More
              </button>
              {more.open &&
                panel('left-1/2 top-11 w-60 -translate-x-1/2 origin-top', adminMore.map((i) => <MenuLink key={i.to} item={i} on={isOn(i.to)} />))}
            </div>
          )}
        </nav>

        <div className="ml-auto flex items-center gap-1 lg:ml-0">
          {hasAdminAccess && !isClient && (
            <Link
              to="/broker"
              title="Alice Blue price feed"
              className={`ze-tag mr-1 ${feedOn ? 't-bull' : 't-side'}`}
            >
              <span className={`ze-dot ${feedOn ? 'ze-pulse' : ''}`} />
              {feedOn ? 'Feed on' : 'Feed off'}
            </Link>
          )}
          {hasEditorAccess && (
            <Link to={isClient ? '/dashboard' : '/app'} className="ze-tb" aria-label={isClient ? 'Back to admin' : 'View as member'}>
              {isClient ? <Shield size={19} strokeWidth={1.8} /> : <Eye size={19} strokeWidth={1.8} />}
              <span className="hidden xl:inline">{isClient ? 'Back to admin' : 'View as member'}</span>
            </Link>
          )}
          {hasEditorAccess && (
            <div ref={bell.ref} className="relative">
              <button type="button" className="ze-tb relative" aria-label="Notifications" aria-expanded={bell.open} onClick={() => bell.setOpen(!bell.open)}>
                <Bell size={19} strokeWidth={1.8} />
                {unread > 0 && <span className="absolute right-1.5 top-1.5 h-2 w-2 rounded-full bg-[#FF6680]" />}
              </button>
              {bell.open &&
                panel(
                  'right-[-52px] top-12 w-[min(340px,calc(100vw-24px))]',
                  <>
                    <div className="flex items-center justify-between px-2 pb-1">
                      <strong className="text-sm">Notifications</strong>
                      {unread > 0 && (
                        <button
                          type="button"
                          className="ze-tb text-[#BBAAFF]"
                          onClick={async () => {
                            await notificationService.markAllAsRead()
                            setNotifications((prev) => prev.map((n) => ({ ...n, is_read: true })))
                          }}
                        >
                          Mark all read
                        </button>
                      )}
                    </div>
                    <div className="max-h-80 overflow-y-auto">
                      {notifications.map((n) => (
                        <div key={n.id} className={`border-t border-[#231F38] px-2 py-2.5 ${n.is_read ? 'opacity-65' : ''}`}>
                          <strong className="block text-[13px]">{n.title}</strong>
                          <p className="text-[13px] text-[#A9A4C4]">{n.message}</p>
                          <span className="text-xs text-[#8F89AE]">{new Date(n.created_at).toLocaleString('en-IN')}</span>
                        </div>
                      ))}
                      {!notifications.length && <p className="px-2 py-6 text-center text-sm text-[#8F89AE]">Nothing new.</p>}
                    </div>
                  </>
                )}
            </div>
          )}

          <div ref={account.ref} className="relative">
            <button
              type="button"
              aria-label="Your account"
              aria-expanded={account.open}
              onClick={() => account.setOpen(!account.open)}
              className="grid h-11 w-11 place-items-center lg:h-10 lg:w-10"
            >
              <span className="grid h-[34px] w-[34px] place-items-center overflow-hidden rounded-full bg-[#2C2550] text-[13px] font-bold text-white">
                {profile?.avatar_url ? <img src={profile.avatar_url} alt="" className="h-full w-full object-cover" /> : name[0]?.toUpperCase()}
              </span>
            </button>
            {account.open &&
              panel(
                'right-0 top-12 w-64',
                <>
                  <div className="border-b border-[#231F38] px-3 pb-2.5 pt-1">
                    <strong className="block truncate text-sm">{name}</strong>
                    <span className="block truncate text-[13px] text-[#A9A4C4]">{profile?.email || user?.email}</span>
                    <span className="text-xs text-[#8F89AE]">{role}</span>
                  </div>
                  <div className="pt-1">
                    {isClient && <MenuLink item={{ to: '/app/subscription', label: 'My plan', icon: CreditCard }} on={false} />}
                    <MenuLink item={{ to: '/contact', label: 'Support', icon: Headphones }} on={false} />
                    <button type="button" className={rowCls} onClick={() => void signOut()}>
                      <LogOut size={18} strokeWidth={1.8} /> Sign out
                    </button>
                  </div>
                </>
              )}
          </div>
        </div>
      </header>

      <main key={pathname} className="w-full flex-1 pb-24 lg:pb-8">
        {WIDE.includes(pathname) ? (
          <Outlet />
        ) : (
          <PageBody className="ze-page">
            <Outlet />
          </PageBody>
        )}
      </main>

      {/* ------------------------------------------------ phone and tablet tabs */}
      <div ref={sheet.ref}>
        {sheet.open && (
          <div className="ze-pop ze-popin fixed inset-x-2 bottom-[calc(72px+env(safe-area-inset-bottom))] z-50 max-h-[70vh] overflow-y-auto p-2 lg:hidden">
            <div className="flex items-center justify-between px-3">
              <strong>More</strong>
              <button type="button" className="ze-tb" aria-label="Close" onClick={() => sheet.setOpen(false)}>
                <X size={18} />
              </button>
            </div>
            <div className="grid grid-cols-2 gap-1">
              {adminMore.map((i) => (
                <MenuLink key={i.to} item={i} on={isOn(i.to)} />
              ))}
            </div>
          </div>
        )}
        <nav
          id="ze-tabs"
          aria-label="Main"
          className="fixed inset-x-0 bottom-0 z-40 flex border-t border-[#231F38] bg-[#0D0B17] px-1.5 pb-[calc(6px+env(safe-area-inset-bottom))] pt-1 lg:hidden"
        >
          {main.map((i) => (
            <Link
              key={i.to}
              to={i.to}
              aria-current={isOn(i.to) ? 'page' : undefined}
              className={`flex min-h-[50px] min-w-0 flex-1 flex-col items-center justify-center gap-[3px] whitespace-nowrap rounded-[10px] text-[11.5px] font-semibold ${
                isOn(i.to) ? 'bg-[#1D1836] text-white' : 'text-[#A9A4C4]'
              }`}
            >
              <i.icon size={20} strokeWidth={1.8} className={isOn(i.to) ? 'ze-tabicon' : ''} />
              {i.label}
            </Link>
          ))}
          {!isClient && (
            <button
              type="button"
              aria-expanded={sheet.open}
              onClick={() => sheet.setOpen(!sheet.open)}
              className={`flex min-h-[50px] flex-1 flex-col items-center justify-center gap-[3px] rounded-[10px] text-[11.5px] font-semibold ${
                moreOn || sheet.open ? 'bg-[#1D1836] text-white' : 'text-[#A9A4C4]'
              }`}
            >
              <MoreHorizontal size={20} strokeWidth={1.8} />
              More
            </button>
          )}
        </nav>
      </div>
    </div>
  )
}

/** Width and padding for ordinary pages. Chart pages go edge to edge instead. */
export function PageBody({ children, className = '' }: { children: ReactNode; className?: string }) {
  return <div className={`mx-auto w-full max-w-[1240px] px-3.5 pt-4 lg:px-5 lg:pt-6 ${className}`}>{children}</div>
}
