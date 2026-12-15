import { useState, useEffect, useCallback } from 'react'
import { motion, AnimatePresence } from 'framer-motion'
import {
  Search,
  UserPlus,
  X,
  Loader2,
  CheckCircle2,
  Clock,
  ShieldBan,
  RefreshCw,
  ChevronLeft,
  ChevronRight,
  KeyRound,
  Eye,
  EyeOff,
  Check,
} from 'lucide-react'
import {
  userService,
  type PaginatedUserRow,
  type UserCounts,
} from '@/services/userService'
import { subscriptionService, errMsg } from '@/services/subscriptionService'
import { toast } from 'sonner'
import { useAuth } from '@/contexts/AuthContext'

const PLAN_OPTIONS = [
  { slug: 'quarterly', label: 'Quarterly (₹1,499 / 3m)' },
  { slug: 'annual', label: 'Annual (₹4,999 / 12m)' },
]

const PAGE_SIZE = 25

const fmtDay = (iso?: string | null) =>
  iso
    ? new Date(iso).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' })
    : '—'

function generateTempPassword(): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789!@#$'
  let out = ''
  for (let i = 0; i < 12; i++) {
    out += chars[Math.floor(Math.random() * chars.length)]
  }
  return out
}

export default function Users() {
  const { hasAdminAccess, isEditor, canViewSubscriptions } = useAuth()

  const [activeSubTab, setActiveSubTab] = useState<'pending' | 'directory' | 'plans'>('directory')
  const [searchInput, setSearchInput] = useState('')
  const [debouncedSearch, setDebouncedSearch] = useState('')
  const [roleFilter, setRoleFilter] = useState('all')
  const [statusFilter, setStatusFilter] = useState('all')
  const [page, setPage] = useState(1)

  const [users, setUsers] = useState<PaginatedUserRow[]>([])
  const [totalCount, setTotalCount] = useState(0)
  const [totalPages, setTotalPages] = useState(1)
  const [counts, setCounts] = useState<UserCounts>({
    total: 0,
    pending: 0,
    active: 0,
    suspended: 0,
    paid: 0,
  })
  const [loading, setLoading] = useState(true)
  const [busyUserId, setBusyUserId] = useState<string | null>(null)

  // Add Member Modal State
  const [showAddModal, setShowAddModal] = useState(false)
  const [creatingUser, setCreatingUser] = useState(false)
  const [showNewPw, setShowNewPw] = useState(false)
  const [newUser, setNewUser] = useState({
    fullName: '',
    email: '',
    password: '',
    role: 'user' as 'user' | 'editor' | 'admin',
    autoApprove: true,
    plan: 'none',
  })

  // Debounce search input to prevent query spam
  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedSearch(searchInput)
      setPage(1)
    }, 300)
    return () => clearTimeout(timer)
  }, [searchInput])

  const loadData = useCallback(async () => {
    try {
      setLoading(true)
      // Run overdue subscription expiry sweep best-effort for billing admins
      if (canViewSubscriptions) {
        await subscriptionService.expireOverdueSubscriptions()
      }

      const effectiveStatus = activeSubTab === 'pending' ? 'pending' : statusFilter

      const [pageResult, countsResult] = await Promise.all([
        userService.getUsersPaginated({
          page,
          pageSize: PAGE_SIZE,
          search: debouncedSearch,
          role: roleFilter,
          status: effectiveStatus,
        }),
        userService.getUserCounts(),
      ])

      setUsers(pageResult.users)
      setTotalCount(pageResult.totalCount)
      setTotalPages(pageResult.totalPages)
      setCounts(countsResult)
    } catch (error) {
      toast.error('Failed to load users: ' + errMsg(error))
    } finally {
      setLoading(false)
    }
  }, [activeSubTab, page, debouncedSearch, roleFilter, statusFilter, canViewSubscriptions])

  useEffect(() => {
    void loadData()
  }, [loadData])

  // Auto-open Pending tab on first load if there are pending users waiting
  const [initializedTab, setInitializedTab] = useState(false)
  useEffect(() => {
    if (!initializedTab && !loading) {
      setInitializedTab(true)
      if (counts.pending > 0) {
        setActiveSubTab('pending')
      }
    }
  }, [initializedTab, loading, counts.pending])

  const handleApproveUser = async (user: PaginatedUserRow) => {
    setBusyUserId(user.id)
    try {
      await userService.approveUser(user.id)
      toast.success(`Access granted to ${user.full_name}. They can now log in.`)
      await loadData()
    } catch (error) {
      toast.error('Failed to approve user: ' + errMsg(error))
    } finally {
      setBusyUserId(null)
    }
  }

  const handleToggleStatus = async (user: PaginatedUserRow) => {
    const nextStatus = user.status === 'active' ? 'suspended' : 'active'
    setBusyUserId(user.id)
    try {
      if (nextStatus === 'active' && user.status === 'pending') {
        await userService.approveUser(user.id)
        toast.success(`Access approved for ${user.full_name}`)
      } else {
        await userService.updateUserStatus(user.id, nextStatus)
        toast.success(
          nextStatus === 'active'
            ? `${user.full_name}'s account has been reactivated`
            : `${user.full_name}'s account has been suspended`
        )
      }
      await loadData()
    } catch (error) {
      toast.error('Failed to update status: ' + errMsg(error))
    } finally {
      setBusyUserId(null)
    }
  }

  const handleChangeRole = async (user: PaginatedUserRow, newRole: string) => {
    if (!hasAdminAccess && (newRole === 'admin' || newRole === 'super_admin')) {
      toast.error('Only Administrators can assign Admin roles.')
      return
    }
    setBusyUserId(user.id)
    try {
      await userService.updateUserRole(user.id, newRole)
      toast.success(`Role updated to ${newRole} for ${user.full_name}`)
      setUsers((prev) => prev.map((u) => (u.id === user.id ? { ...u, role: newRole } : u)))
    } catch (error) {
      toast.error('Failed to update role: ' + errMsg(error))
    } finally {
      setBusyUserId(null)
    }
  }

  const handleChangePlan = async (user: PaginatedUserRow, newPlanSlug: string) => {
    if (!canViewSubscriptions) {
      toast.error('Only Administrators can assign subscription plans.')
      return
    }
    if (newPlanSlug === 'none') return

    setBusyUserId(user.id)
    try {
      // If user is still pending, approve their access as well when assigning a paid plan
      if (user.status === 'pending') {
        await userService.approveUser(user.id)
      }
      await userService.updateUserPlan(user.id, newPlanSlug)
      const planLabel = PLAN_OPTIONS.find((p) => p.slug === newPlanSlug)?.label || newPlanSlug
      toast.success(`Assigned ${planLabel} to ${user.full_name}`)
      await loadData()
    } catch (error) {
      toast.error('Failed to assign plan: ' + errMsg(error))
    } finally {
      setBusyUserId(null)
    }
  }

  const handleCreateUser = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!newUser.fullName.trim() || !newUser.email.trim() || newUser.password.length < 6) {
      toast.error('Please enter full name, email, and a password (min 6 characters).')
      return
    }

    setCreatingUser(true)
    try {
      await userService.createMemberAccount({
        fullName: newUser.fullName,
        email: newUser.email,
        password: newUser.password,
        role: newUser.role,
        autoApprove: newUser.autoApprove,
        planSlug: canViewSubscriptions ? newUser.plan : 'none',
      })
      toast.success(
        `Account created for ${newUser.fullName}${newUser.autoApprove ? ' with active access' : ' (pending approval)'}.`
      )
      setShowAddModal(false)
      setNewUser({
        fullName: '',
        email: '',
        password: '',
        role: 'user',
        autoApprove: true,
        plan: 'none',
      })
      await loadData()
    } catch (err) {
      toast.error('Failed to create member: ' + errMsg(err))
    } finally {
      setCreatingUser(false)
    }
  }

  const subTabs: { id: 'pending' | 'directory' | 'plans'; label: string; badge?: number }[] = [
    { id: 'pending', label: 'Pending Approvals', badge: counts.pending },
    { id: 'directory', label: 'User Directory' },
    ...(canViewSubscriptions ? [{ id: 'plans' as const, label: 'Plan Assignment' }] : []),
  ]

  const startIndex = totalCount === 0 ? 0 : (page - 1) * PAGE_SIZE + 1
  const endIndex = Math.min(totalCount, page * PAGE_SIZE)

  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      transition={{ duration: 0.2 }}
      className="space-y-5"
    >
      {/* Top Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <h1 className="text-xl font-bold text-[var(--text-primary)] tracking-tight">
              User &amp; Access Management
            </h1>
            {isEditor && !hasAdminAccess && (
              <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-blue-500/10 text-blue-400 border border-blue-500/30">
                EDITOR VIEW
              </span>
            )}
          </div>
          <p className="text-xs text-[var(--text-muted)] mt-1">
            Approve new member registrations, control portal access, and manage roles &amp; plans.
          </p>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => void loadData()}
            disabled={loading}
            className="flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg text-xs font-semibold bg-[var(--bg-secondary)] border border-[var(--border-subtle)] text-[var(--text-secondary)] hover:text-white hover:border-[var(--border-active)] transition-colors"
          >
            <RefreshCw size={14} className={loading ? 'animate-spin' : ''} />
            <span>Refresh</span>
          </button>

          <button
            type="button"
            onClick={() => {
              setNewUser((prev) => ({
                ...prev,
                password: prev.password || generateTempPassword(),
              }))
              setShowAddModal(true)
            }}
            className="flex items-center justify-center gap-2 px-4 py-2 rounded-lg text-xs font-bold bg-[var(--accent-indigo)] text-white hover:brightness-110 transition-all shadow-md"
          >
            <UserPlus size={15} />
            <span>Add Member</span>
          </button>
        </div>
      </div>

      {/* Pending Approval Alert Banner */}
      {counts.pending > 0 && activeSubTab !== 'pending' && (
        <div className="p-3.5 rounded-xl bg-amber-500/10 border border-amber-500/30 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 text-xs text-amber-200">
            <Clock size={16} className="text-amber-400 shrink-0" />
            <span>
              <strong className="text-amber-300 font-bold">{counts.pending}</strong>{' '}
              {counts.pending === 1 ? 'account is' : 'accounts are'} waiting for administrator approval to log in.
            </span>
          </div>
          <button
            type="button"
            onClick={() => {
              setActiveSubTab('pending')
              setPage(1)
            }}
            className="px-3 py-1.5 rounded-lg bg-amber-500 text-slate-950 text-xs font-bold hover:bg-amber-400 transition-colors shrink-0"
          >
            Review Pending Requests
          </button>
        </div>
      )}

      {/* KPI Metrics Bar */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <button
          type="button"
          onClick={() => {
            setActiveSubTab('directory')
            setStatusFilter('all')
            setPage(1)
          }}
          className="text-left p-4 rounded-xl border bg-[var(--bg-secondary)] border-[var(--border-subtle)] hover:border-[var(--border-active)] transition-colors"
        >
          <span className="text-[10px] uppercase tracking-wider font-bold text-[var(--text-muted)] block">
            Total Users
          </span>
          <h4 className="text-2xl font-mono font-bold text-[var(--text-primary)] mt-1">
            {counts.total}
          </h4>
        </button>

        <button
          type="button"
          onClick={() => {
            setActiveSubTab('pending')
            setPage(1)
          }}
          className={`text-left p-4 rounded-xl border transition-colors ${
            counts.pending > 0
              ? 'bg-amber-500/5 border-amber-500/30 hover:border-amber-400/60'
              : 'bg-[var(--bg-secondary)] border-[var(--border-subtle)] hover:border-[var(--border-active)]'
          }`}
        >
          <span className="text-[10px] uppercase tracking-wider font-bold text-amber-400 block">
            Pending Approval
          </span>
          <h4 className="text-2xl font-mono font-bold text-amber-400 mt-1">{counts.pending}</h4>
        </button>

        <button
          type="button"
          onClick={() => {
            setActiveSubTab('directory')
            setStatusFilter('active')
            setPage(1)
          }}
          className="text-left p-4 rounded-xl border bg-[var(--bg-secondary)] border-[var(--border-subtle)] hover:border-[var(--border-active)] transition-colors"
        >
          <span className="text-[10px] uppercase tracking-wider font-bold text-[var(--text-muted)] block">
            Active Accounts
          </span>
          <h4 className="text-2xl font-mono font-bold text-emerald-400 mt-1">{counts.active}</h4>
        </button>

        <button
          type="button"
          onClick={() => {
            setActiveSubTab('directory')
            setStatusFilter('suspended')
            setPage(1)
          }}
          className="text-left p-4 rounded-xl border bg-[var(--bg-secondary)] border-[var(--border-subtle)] hover:border-[var(--border-active)] transition-colors"
        >
          <span className="text-[10px] uppercase tracking-wider font-bold text-[var(--text-muted)] block">
            Suspended
          </span>
          <h4 className="text-2xl font-mono font-bold text-rose-400 mt-1">{counts.suspended}</h4>
        </button>
      </div>

      {/* Sub-tabs */}
      <div className="flex flex-wrap items-center gap-1.5 p-1 rounded-xl bg-[var(--bg-tertiary)] border border-[var(--border-subtle)] w-fit">
        {subTabs.map((sub) => {
          const isSubActive = activeSubTab === sub.id
          return (
            <button
              key={sub.id}
              type="button"
              onClick={() => {
                setActiveSubTab(sub.id)
                setPage(1)
              }}
              className="px-4 py-1.5 rounded-lg text-xs font-semibold transition-all flex items-center gap-2"
              style={{
                backgroundColor: isSubActive ? 'var(--accent-indigo)' : 'transparent',
                color: isSubActive ? '#fff' : 'var(--text-secondary)',
              }}
            >
              <span>{sub.label}</span>
              {typeof sub.badge === 'number' && sub.badge > 0 && (
                <span
                  className={`px-1.5 py-0.2 rounded-full text-[10px] font-bold font-mono ${
                    isSubActive
                      ? 'bg-white/20 text-white'
                      : 'bg-amber-500/20 text-amber-300 border border-amber-500/30'
                  }`}
                >
                  {sub.badge}
                </span>
              )}
            </button>
          )
        })}
      </div>

      {/* Main Panel */}
      <div className="rounded-xl border p-4 sm:p-6 bg-[var(--bg-secondary)] border-[var(--border-subtle)] space-y-4">
        {/* Search & Filters Bar */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-[var(--border-subtle)]">
          <div>
            <h3 className="text-sm font-semibold text-[var(--text-primary)]">
              {activeSubTab === 'pending'
                ? 'Accounts Awaiting Access Approval'
                : activeSubTab === 'plans'
                ? 'Subscription Plan Assignment'
                : 'User Directory'}
            </h3>
            <p className="text-[11px] text-[var(--text-muted)] mt-0.5">
              {activeSubTab === 'pending'
                ? 'Newly registered accounts cannot log in until you grant them access below.'
                : activeSubTab === 'plans'
                ? 'Manually assign Quarterly (3 months) or Annual (12 months) access after receiving payment.'
                : 'Search, filter, approve access, or adjust roles across all registered accounts.'}
            </p>
          </div>
          <span className="text-[11px] text-[var(--text-muted)] font-mono shrink-0">
            {totalCount > 0 ? `Showing ${startIndex}–${endIndex} of ${totalCount}` : '0 results'}
          </span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div className="relative">
            <Search
              className="absolute left-3 top-1/2 -translate-y-1/2 text-[var(--text-muted)]"
              size={14}
            />
            <input
              type="text"
              placeholder="Search name or email..."
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
              className="w-full pl-9 pr-4 py-2 rounded-lg border text-xs outline-none bg-[var(--bg-tertiary)] border-[var(--border-subtle)] text-[var(--text-primary)] focus:border-[var(--accent-indigo)]"
            />
          </div>

          <select
            value={roleFilter}
            onChange={(e) => {
              setRoleFilter(e.target.value)
              setPage(1)
            }}
            className="w-full px-3 py-2 rounded-lg border text-xs outline-none bg-[var(--bg-tertiary)] border-[var(--border-subtle)] text-[var(--text-primary)] focus:border-[var(--accent-indigo)]"
          >
            <option value="all">All Roles</option>
            <option value="admin">Admin / Super Admin</option>
            <option value="editor">Chart Editor</option>
            <option value="user">Subscriber</option>
          </select>

          {activeSubTab !== 'pending' ? (
            <select
              value={statusFilter}
              onChange={(e) => {
                setStatusFilter(e.target.value)
                setPage(1)
              }}
              className="w-full px-3 py-2 rounded-lg border text-xs outline-none bg-[var(--bg-tertiary)] border-[var(--border-subtle)] text-[var(--text-primary)] focus:border-[var(--accent-indigo)]"
            >
              <option value="all">All Statuses</option>
              <option value="pending">Pending Approval</option>
              <option value="active">Active Only</option>
              <option value="suspended">Suspended Only</option>
            </select>
          ) : (
            <div className="px-3 py-2 rounded-lg border text-xs bg-amber-500/5 border-amber-500/20 text-amber-300 flex items-center gap-2">
              <Clock size={13} />
              <span>Filter locked to Pending Approval</span>
            </div>
          )}
        </div>

        {/* Pending Queue View */}
        {activeSubTab === 'pending' && (
          <div className="space-y-2.5">
            {loading ? (
              <div className="py-12 text-center">
                <Loader2 className="animate-spin text-[var(--accent-indigo)] mx-auto" />
              </div>
            ) : users.length === 0 ? (
              <div className="py-12 text-center rounded-xl border border-dashed border-[var(--border-subtle)] bg-[var(--bg-tertiary)]/40">
                <CheckCircle2 size={28} className="text-emerald-400 mx-auto mb-2 opacity-80" />
                <p className="text-sm font-semibold text-[var(--text-primary)]">All caught up</p>
                <p className="text-xs text-[var(--text-muted)] mt-1">
                  There are no pending accounts waiting for approval right now.
                </p>
              </div>
            ) : (
              users.map((user) => {
                const isBusy = busyUserId === user.id
                return (
                  <div
                    key={user.id}
                    className="p-4 rounded-xl bg-[var(--bg-tertiary)] border border-amber-500/20 flex flex-col md:flex-row md:items-center justify-between gap-4"
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="text-sm font-bold text-[var(--text-primary)]">
                          {user.full_name}
                        </span>
                        <span className="px-2 py-0.5 rounded text-[10px] font-bold uppercase bg-amber-500/15 text-amber-300 border border-amber-500/30">
                          Pending
                        </span>
                        <span className="px-2 py-0.5 rounded text-[10px] font-semibold uppercase bg-[var(--bg-secondary)] text-[var(--text-secondary)] border border-[var(--border-subtle)]">
                          {user.role === 'editor' ? 'Chart Editor' : 'Subscriber'}
                        </span>
                      </div>
                      <div className="text-xs font-mono text-[var(--text-muted)] mt-1">
                        {user.email} &middot; Registered {fmtDay(user.created_at)}
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      {canViewSubscriptions && (
                        <select
                          defaultValue="none"
                          disabled={isBusy}
                          onChange={(e) => {
                            if (e.target.value !== 'none') {
                              void handleChangePlan(user, e.target.value)
                            }
                          }}
                          className="px-2.5 py-1.5 rounded-lg text-xs font-semibold bg-[var(--bg-secondary)] border border-[var(--border-subtle)] text-[var(--text-primary)] outline-none"
                        >
                          <option value="none">Approve + Assign Plan...</option>
                          {PLAN_OPTIONS.map((p) => (
                            <option key={p.slug} value={p.slug}>
                              {p.label}
                            </option>
                          ))}
                        </select>
                      )}

                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => void handleApproveUser(user)}
                        className="px-3.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold transition-colors flex items-center gap-1.5 disabled:opacity-60"
                      >
                        {isBusy ? (
                          <Loader2 size={13} className="animate-spin" />
                        ) : (
                          <Check size={14} />
                        )}
                        Approve Access
                      </button>

                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => void handleToggleStatus({ ...user, status: 'active' })}
                        className="px-3 py-1.5 rounded-lg bg-rose-500/10 border border-rose-500/25 text-rose-400 hover:bg-rose-500/20 text-xs font-semibold transition-colors flex items-center gap-1 disabled:opacity-60"
                      >
                        <ShieldBan size={13} />
                        Decline
                      </button>
                    </div>
                  </div>
                )
              })
            )}
          </div>
        )}

        {/* Directory & Plan Table View */}
        {activeSubTab !== 'pending' && (
          <div className="overflow-x-auto rounded-lg border border-[var(--border-subtle)]">
            <table className="w-full text-left text-xs bg-[var(--bg-tertiary)] min-w-[680px]">
              <thead>
                <tr className="border-b border-[var(--border-subtle)] bg-[var(--bg-secondary)] text-[var(--text-muted)]">
                  <th className="p-3">User</th>
                  <th className="p-3">Role</th>
                  {canViewSubscriptions && <th className="p-3">Plan</th>}
                  {canViewSubscriptions && <th className="p-3">Expires</th>}
                  <th className="p-3">Access Status</th>
                  <th className="p-3">Joined</th>
                  <th className="p-3 text-right">Action</th>
                </tr>
              </thead>
              <tbody>
                {loading ? (
                  <tr>
                    <td colSpan={canViewSubscriptions ? 7 : 5} className="p-10 text-center">
                      <Loader2 className="animate-spin text-[var(--accent-indigo)] mx-auto" />
                    </td>
                  </tr>
                ) : users.length > 0 ? (
                  users.map((user) => {
                    const isBusy = busyUserId === user.id
                    const planRunning =
                      user.plan_status === 'active' ||
                      user.plan_status === 'trialing' ||
                      user.plan_status === 'cancelling'
                    const isSuper = user.role === 'super_admin'

                    return (
                      <tr
                        key={user.id}
                        className="border-b border-[var(--border-subtle)] text-[var(--text-secondary)] hover:bg-[var(--bg-secondary)]/50 transition-colors"
                      >
                        <td className="p-3">
                          <div className="font-semibold text-[var(--text-primary)]">{user.full_name}</div>
                          <div className="font-mono text-[10px] text-[var(--text-muted)]">{user.email}</div>
                        </td>

                        <td className="p-3">
                          {isSuper ? (
                            <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-purple-500/15 text-purple-300 border border-purple-500/30">
                              SUPER ADMIN
                            </span>
                          ) : (
                            <select
                              value={user.role}
                              disabled={isBusy}
                              onChange={(e) => void handleChangeRole(user, e.target.value)}
                              className={`px-2 py-1 rounded text-[10px] font-bold border outline-none bg-[var(--bg-secondary)] ${
                                user.role === 'admin'
                                  ? 'text-indigo-400 border-indigo-500/30'
                                  : user.role === 'editor' || user.role === 'analyst'
                                  ? 'text-blue-400 border-blue-500/30'
                                  : 'text-slate-300 border-slate-500/30'
                              }`}
                            >
                              <option value="user">Subscriber</option>
                              <option value="editor">Editor</option>
                              {hasAdminAccess && <option value="admin">Admin</option>}
                            </select>
                          )}
                        </td>

                        {canViewSubscriptions && (
                          <td className="p-3">
                            <select
                              value={user.plan_slug}
                              disabled={isBusy}
                              onChange={(e) => void handleChangePlan(user, e.target.value)}
                              className="px-2 py-1 rounded text-[10px] font-bold bg-[var(--bg-secondary)] border border-[var(--border-subtle)] text-[var(--text-primary)]"
                            >
                              {!PLAN_OPTIONS.some((p) => p.slug === user.plan_slug) && (
                                <option value={user.plan_slug}>
                                  {user.plan_slug === 'none'
                                    ? 'No plan — assign...'
                                    : `${user.plan_name} (legacy)`}
                                </option>
                              )}
                              {PLAN_OPTIONS.map((p) => (
                                <option key={p.slug} value={p.slug}>
                                  {p.label}
                                </option>
                              ))}
                            </select>
                          </td>
                        )}

                        {canViewSubscriptions && (
                          <td className="p-3">
                            <div className="font-mono text-[11px] text-[var(--text-primary)]">
                              {fmtDay(user.plan_expires)}
                            </div>
                            <div
                              className={`text-[9px] font-bold uppercase mt-0.5 ${
                                !planRunning
                                  ? 'text-slate-500'
                                  : user.plan_days <= 7
                                  ? 'text-amber-400'
                                  : 'text-emerald-400'
                              }`}
                            >
                              {planRunning
                                ? `${user.plan_days}d left · ${user.plan_status}`
                                : user.plan_status}
                            </div>
                          </td>
                        )}

                        <td className="p-3">
                          <span
                            className={`px-2 py-0.5 rounded text-[10px] font-bold uppercase ${
                              user.status === 'active'
                                ? 'bg-emerald-500/15 text-emerald-400 border border-emerald-500/25'
                                : user.status === 'pending'
                                ? 'bg-amber-500/15 text-amber-300 border border-amber-500/30'
                                : 'bg-rose-500/15 text-rose-400 border border-rose-500/25'
                            }`}
                          >
                            {user.status}
                          </span>
                        </td>

                        <td className="p-3 font-mono text-[11px]">{fmtDay(user.created_at)}</td>

                        <td className="p-3 text-right">
                          {isSuper ? (
                            <span className="text-[10px] text-[var(--text-muted)]">Protected</span>
                          ) : user.status === 'pending' ? (
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => void handleApproveUser(user)}
                              className="text-[10px] font-bold px-2.5 py-1 rounded-md bg-emerald-600 text-white hover:bg-emerald-500 transition-colors disabled:opacity-50"
                            >
                              {isBusy ? 'Saving...' : 'Approve Access'}
                            </button>
                          ) : (
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => void handleToggleStatus(user)}
                              className={`text-[10px] font-bold px-2.5 py-1 rounded-md border transition-colors disabled:opacity-50 ${
                                user.status === 'active'
                                  ? 'bg-[var(--bg-secondary)] border-[var(--border-subtle)] text-[var(--text-secondary)] hover:text-rose-400 hover:border-rose-500/40'
                                  : 'bg-emerald-500/10 border-emerald-500/30 text-emerald-400 hover:bg-emerald-500/20'
                              }`}
                            >
                              {isBusy ? 'Saving...' : user.status === 'active' ? 'Suspend' : 'Reactivate'}
                            </button>
                          )}
                        </td>
                      </tr>
                    )
                  })
                ) : (
                  <tr>
                    <td
                      colSpan={canViewSubscriptions ? 7 : 5}
                      className="p-8 text-center text-[var(--text-muted)]"
                    >
                      No users found matching your filters.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        )}

        {/* Pagination Controls */}
        {totalPages > 1 && (
          <div className="flex items-center justify-between pt-2">
            <span className="text-xs text-[var(--text-muted)]">
              Page <strong className="text-[var(--text-primary)]">{page}</strong> of{' '}
              <strong className="text-[var(--text-primary)]">{totalPages}</strong>
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={page <= 1 || loading}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
                className="px-3 py-1.5 rounded-lg text-xs font-semibold bg-[var(--bg-tertiary)] border border-[var(--border-subtle)] text-[var(--text-secondary)] hover:text-white disabled:opacity-40 flex items-center gap-1"
              >
                <ChevronLeft size={14} /> Previous
              </button>
              <button
                type="button"
                disabled={page >= totalPages || loading}
                onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                className="px-3 py-1.5 rounded-lg text-xs font-semibold bg-[var(--bg-tertiary)] border border-[var(--border-subtle)] text-[var(--text-secondary)] hover:text-white disabled:opacity-40 flex items-center gap-1"
              >
                Next <ChevronRight size={14} />
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Add Member Modal (creates real Supabase Auth user + profile) */}
      <AnimatePresence>
        {showAddModal && (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/75 backdrop-blur-sm">
            <motion.div
              initial={{ opacity: 0, scale: 0.96 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.96 }}
              className="w-full max-w-md rounded-2xl border p-6 bg-[var(--bg-secondary)] border-[var(--border-subtle)] shadow-2xl"
            >
              <div className="flex items-center justify-between pb-3 border-b border-[var(--border-subtle)]">
                <div className="flex items-center gap-2">
                  <UserPlus size={18} className="text-[var(--accent-indigo)]" />
                  <h3 className="text-sm font-bold text-[var(--text-primary)]">
                    Add New Platform Member
                  </h3>
                </div>
                <button
                  type="button"
                  onClick={() => setShowAddModal(false)}
                  className="text-[var(--text-muted)] hover:text-white"
                >
                  <X size={16} />
                </button>
              </div>

              <form onSubmit={handleCreateUser} className="space-y-3.5 pt-4">
                <div className="space-y-1">
                  <label className="text-xs font-semibold text-[var(--text-primary)]">Full Name</label>
                  <input
                    type="text"
                    required
                    placeholder="e.g. Ramesh Kumar"
                    value={newUser.fullName}
                    onChange={(e) => setNewUser({ ...newUser, fullName: e.target.value })}
                    className="w-full px-3 py-2 rounded-lg border text-xs outline-none bg-[var(--bg-tertiary)] border-[var(--border-subtle)] text-[var(--text-primary)] focus:border-[var(--accent-indigo)]"
                  />
                </div>

                <div className="space-y-1">
                  <label className="text-xs font-semibold text-[var(--text-primary)]">Email Address</label>
                  <input
                    type="email"
                    required
                    placeholder="trader@example.com"
                    value={newUser.email}
                    onChange={(e) => setNewUser({ ...newUser, email: e.target.value })}
                    className="w-full px-3 py-2 rounded-lg border text-xs outline-none bg-[var(--bg-tertiary)] border-[var(--border-subtle)] text-[var(--text-primary)] focus:border-[var(--accent-indigo)]"
                  />
                </div>

                <div className="space-y-1">
                  <div className="flex items-center justify-between">
                    <label className="text-xs font-semibold text-[var(--text-primary)]">
                      Temporary Password
                    </label>
                    <button
                      type="button"
                      onClick={() => setNewUser({ ...newUser, password: generateTempPassword() })}
                      className="text-[10px] font-semibold text-[var(--accent-indigo)] hover:underline flex items-center gap-1"
                    >
                      <KeyRound size={11} /> Generate Strong
                    </button>
                  </div>
                  <div className="relative">
                    <input
                      type={showNewPw ? 'text' : 'password'}
                      required
                      minLength={6}
                      placeholder="Minimum 6 characters"
                      value={newUser.password}
                      onChange={(e) => setNewUser({ ...newUser, password: e.target.value })}
                      className="w-full pl-3 pr-9 py-2 rounded-lg border text-xs font-mono outline-none bg-[var(--bg-tertiary)] border-[var(--border-subtle)] text-[var(--text-primary)] focus:border-[var(--accent-indigo)]"
                    />
                    <button
                      type="button"
                      onClick={() => setShowNewPw(!showNewPw)}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[var(--text-muted)] hover:text-white"
                    >
                      {showNewPw ? <EyeOff size={14} /> : <Eye size={14} />}
                    </button>
                  </div>
                </div>

                <div className={`grid ${canViewSubscriptions ? 'grid-cols-2' : 'grid-cols-1'} gap-3`}>
                  <div className="space-y-1">
                    <label className="text-xs font-semibold text-[var(--text-primary)]">Access Role</label>
                    <select
                      value={newUser.role}
                      onChange={(e) =>
                        setNewUser({
                          ...newUser,
                          role: e.target.value as 'user' | 'editor' | 'admin',
                        })
                      }
                      className="w-full px-3 py-2 rounded-lg border text-xs outline-none bg-[var(--bg-tertiary)] border-[var(--border-subtle)] text-[var(--text-primary)] focus:border-[var(--accent-indigo)]"
                    >
                      <option value="user">Subscriber</option>
                      <option value="editor">Chart Editor</option>
                      {hasAdminAccess && <option value="admin">Administrator</option>}
                    </select>
                  </div>

                  {canViewSubscriptions && (
                    <div className="space-y-1">
                      <label className="text-xs font-semibold text-[var(--text-primary)]">
                        Initial Plan (Optional)
                      </label>
                      <select
                        value={newUser.plan}
                        onChange={(e) => setNewUser({ ...newUser, plan: e.target.value })}
                        className="w-full px-3 py-2 rounded-lg border text-xs outline-none bg-[var(--bg-tertiary)] border-[var(--border-subtle)] text-[var(--text-primary)] focus:border-[var(--accent-indigo)]"
                      >
                        <option value="none">No plan yet</option>
                        {PLAN_OPTIONS.map((p) => (
                          <option key={p.slug} value={p.slug}>
                            {p.label}
                          </option>
                        ))}
                      </select>
                    </div>
                  )}
                </div>

                <label className="flex items-center gap-2.5 p-2.5 rounded-lg bg-[var(--bg-tertiary)] border border-[var(--border-subtle)] cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={newUser.autoApprove}
                    onChange={(e) => setNewUser({ ...newUser, autoApprove: e.target.checked })}
                    className="h-4 w-4 accent-indigo-600"
                  />
                  <span className="text-xs text-[var(--text-secondary)]">
                    Grant immediate login access (skip pending approval)
                  </span>
                </label>

                <div className="flex items-center justify-end gap-2 pt-3">
                  <button
                    type="button"
                    onClick={() => setShowAddModal(false)}
                    className="px-4 py-2 rounded-lg text-xs font-semibold bg-[var(--bg-tertiary)] border border-[var(--border-subtle)] text-[var(--text-secondary)] hover:text-white"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={creatingUser}
                    className="px-4 py-2 rounded-lg text-xs font-bold bg-[var(--accent-indigo)] text-white hover:brightness-110 flex items-center gap-1.5 disabled:opacity-60"
                  >
                    {creatingUser ? <Loader2 size={13} className="animate-spin" /> : null}
                    <span>{creatingUser ? 'Creating...' : 'Create Account'}</span>
                  </button>
                </div>
              </form>
            </motion.div>
          </div>
        )}
      </AnimatePresence>
    </motion.div>
  )
}
