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
  Download,
  FileText,
  Copy,
  Pencil,
  Phone,
} from 'lucide-react'
import {
  userService,
  formatISTDate,
  type PaginatedUserRow,
  type UserCounts,
} from '@/services/userService'
import { subscriptionService, errMsg } from '@/services/subscriptionService'
import { exportUsersToCSV, exportUsersToPDF } from '@/services/exportHelper'
import { toast } from 'sonner'
import { useAuth } from '@/contexts/AuthContext'

const PLAN_OPTIONS = [
  { slug: 'quarterly', label: 'Quarterly (₹1,499 / 3m)' },
  { slug: 'annual', label: 'Annual (₹4,999 / 12m)' },
]

const PAGE_SIZE = 25

function generateTempPassword(): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789!@#$'
  let out = ''
  for (let i = 0; i < 10; i++) {
    out += chars[Math.floor(Math.random() * chars.length)]
  }
  return out
}

export default function Users() {
  const { hasAdminAccess, isEditor, canViewSubscriptions } = useAuth()

  const [activeSubTab, setActiveSubTab] = useState<'directory' | 'pending' | 'plans'>('directory')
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
  const [exportingType, setExportingType] = useState<'csv' | 'pdf' | null>(null)

  // Track which row passwords are visible in the table
  const [visiblePasswords, setVisiblePasswords] = useState<Record<string, boolean>>({})

  // Add Member Modal State
  const [showAddModal, setShowAddModal] = useState(false)
  const [creatingUser, setCreatingUser] = useState(false)
  const [showNewPw, setShowNewPw] = useState(true)
  const [newUser, setNewUser] = useState({
    fullName: '',
    phone: '',
    email: '',
    password: '',
    role: 'user' as 'user' | 'editor' | 'admin',
    autoApprove: true,
    plan: 'quarterly',
  })

  // Edit Member Modal State
  const [editTarget, setEditTarget] = useState<PaginatedUserRow | null>(null)
  const [savingEdit, setSavingEdit] = useState(false)
  const [showEditPw, setShowEditPw] = useState(true)
  const [editForm, setEditForm] = useState({
    fullName: '',
    phone: '',
    role: 'user',
    status: 'active',
    newPassword: '',
    plan: 'keep',
  })

  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedSearch(searchInput)
      setPage(1)
    }, 300)
    return () => clearTimeout(timer)
  }, [searchInput])

  const loadData = useCallback(async () => {
    setLoading(true)
    if (canViewSubscriptions) {
      await subscriptionService.expireOverdueSubscriptions().catch(() => 0)
    }

    // Load KPI counts independently so counts NEVER stay 0 if anything else fails
    userService
      .getUserCounts()
      .then((c) => setCounts(c))
      .catch((e) => console.warn('Counts error:', e))

    try {
      const effectiveStatus = activeSubTab === 'pending' ? 'pending' : statusFilter
      const pageResult = await userService.getUsersPaginated({
        page,
        pageSize: PAGE_SIZE,
        search: debouncedSearch,
        role: roleFilter,
        status: effectiveStatus,
      })

      setUsers(pageResult.users)
      setTotalCount(pageResult.totalCount)
      setTotalPages(pageResult.totalPages)
    } catch (error) {
      toast.error('Failed to load users: ' + errMsg(error))
    } finally {
      setLoading(false)
    }
  }, [activeSubTab, page, debouncedSearch, roleFilter, statusFilter, canViewSubscriptions])

  useEffect(() => {
    void loadData()
  }, [loadData])

  const copyText = (value: string, label: string) => {
    if (!value) return
    void navigator.clipboard.writeText(value)
    toast.success(`${label} copied to clipboard`)
  }

  const togglePwVisibility = (id: string) => {
    setVisiblePasswords((prev) => ({ ...prev, [id]: !prev[id] }))
  }

  const handleExport = async (format: 'csv' | 'pdf') => {
    setExportingType(format)
    try {
      const allUsers = await userService.getAllUsersForExport()
      if (allUsers.length === 0) {
        toast.info('No user records available to export.')
        return
      }
      if (format === 'csv') {
        exportUsersToCSV(allUsers)
        toast.success(`Exported ${allUsers.length} users to CSV`)
      } else {
        exportUsersToPDF(allUsers)
        toast.success(`Exported ${allUsers.length} users to PDF`)
      }
    } catch (err) {
      toast.error(`Failed to export ${format.toUpperCase()}: ` + errMsg(err))
    } finally {
      setExportingType(null)
    }
  }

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
      if (user.status !== 'active') {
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
      const result = await userService.createMemberAccount({
        fullName: newUser.fullName,
        phone: newUser.phone,
        email: newUser.email,
        password: newUser.password,
        role: newUser.role,
        autoApprove: newUser.autoApprove,
        planSlug: canViewSubscriptions ? newUser.plan : 'none',
      })

      if (result.existed) {
        toast.success(
          result.passwordUpdated
            ? `Existing user ${newUser.fullName} updated, password reset, and plan activated!`
            : `Existing user ${newUser.fullName} activated and plan updated!`
        )
      } else {
        toast.success(
          `Member ${newUser.fullName} created${newUser.autoApprove ? ' with active access' : ''}!`
        )
      }

      setShowAddModal(false)
      setActiveSubTab('directory')
      setStatusFilter('all')
      setPage(1)
      setNewUser({
        fullName: '',
        phone: '',
        email: '',
        password: '',
        role: 'user',
        autoApprove: true,
        plan: 'quarterly',
      })
      await loadData()
    } catch (err) {
      toast.error('Failed to add member: ' + errMsg(err))
    } finally {
      setCreatingUser(false)
    }
  }

  const openEditModal = (user: PaginatedUserRow) => {
    setEditTarget(user)
    setEditForm({
      fullName: user.full_name,
      phone: user.phone || '',
      role: user.role === 'super_admin' ? 'super_admin' : user.role,
      status: user.status,
      newPassword: user.password_record || '',
      plan: 'keep',
    })
    setShowEditPw(true)
  }

  const handleSaveEdit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!editTarget) return
    if (!editForm.fullName.trim()) {
      toast.error('Full name is required.')
      return
    }
    if (editForm.newPassword && editForm.newPassword.trim().length > 0 && editForm.newPassword.trim().length < 6) {
      toast.error('Password must be at least 6 characters.')
      return
    }

    setSavingEdit(true)
    try {
      const pwChanged = editForm.newPassword.trim() !== (editTarget.password_record || '')
      await userService.updateMemberDetails({
        userId: editTarget.id,
        fullName: editForm.fullName,
        phone: editForm.phone,
        email: editTarget.email,
        role: editForm.role,
        status: editForm.status,
        newPassword: editForm.newPassword.trim() ? editForm.newPassword.trim() : undefined,
        planSlug: canViewSubscriptions ? editForm.plan : 'keep',
      })

      toast.success(
        pwChanged
          ? `Updated details & password record for ${editForm.fullName}`
          : `Updated details for ${editForm.fullName}`
      )
      setEditTarget(null)
      await loadData()
    } catch (err) {
      toast.error('Failed to update member: ' + errMsg(err))
    } finally {
      setSavingEdit(false)
    }
  }

  const subTabs: { id: 'directory' | 'pending' | 'plans'; label: string; badge?: number }[] = [
    { id: 'directory', label: 'All Members Directory' },
    { id: 'pending', label: 'Pending Approvals', badge: counts.pending },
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
      {/* Top Header & Export / Add Actions */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <h1 className="text-xl font-bold text-[var(--text-primary)] tracking-tight">
              User &amp; Subscriber Database
            </h1>
            {isEditor && !hasAdminAccess && (
              <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-blue-500/10 text-blue-400 border border-blue-500/30">
                EDITOR VIEW
              </span>
            )}
          </div>
          <p className="text-xs text-[var(--text-muted)] mt-1">
            View every member&apos;s Name, Mobile, Email, Password, Created Date &amp; Time, Plan, and Expiry Date.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => void handleExport('csv')}
            disabled={exportingType !== null}
            className="flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg text-xs font-semibold bg-emerald-500/10 border border-emerald-500/30 text-emerald-300 hover:bg-emerald-500/20 transition-colors disabled:opacity-50"
          >
            {exportingType === 'csv' ? (
              <Loader2 size={14} className="animate-spin" />
            ) : (
              <Download size={14} />
            )}
            <span>Export CSV</span>
          </button>

          <button
            type="button"
            onClick={() => void handleExport('pdf')}
            disabled={exportingType !== null}
            className="flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg text-xs font-semibold bg-amber-500/10 border border-amber-500/30 text-amber-300 hover:bg-amber-500/20 transition-colors disabled:opacity-50"
          >
            {exportingType === 'pdf' ? (
              <Loader2 size={14} className="animate-spin" />
            ) : (
              <FileText size={14} />
            )}
            <span>Export PDF</span>
          </button>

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
              {counts.pending === 1 ? 'account is' : 'accounts are'} waiting for administrator approval.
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
            Review Pending
          </button>
        </div>
      )}

      {/* KPI Metrics Bar */}
      <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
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
            setStatusFilter('all')
            setPage(1)
          }}
          className="text-left p-4 rounded-xl border bg-[var(--bg-secondary)] border-[var(--border-subtle)] hover:border-[var(--border-active)] transition-colors"
        >
          <span className="text-[10px] uppercase tracking-wider font-bold text-[var(--text-muted)] block">
            Active Paid Plans
          </span>
          <h4 className="text-2xl font-mono font-bold text-indigo-400 mt-1">{counts.paid}</h4>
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
            setStatusFilter('suspended')
            setPage(1)
          }}
          className="col-span-2 lg:col-span-1 text-left p-4 rounded-xl border bg-[var(--bg-secondary)] border-[var(--border-subtle)] hover:border-[var(--border-active)] transition-colors"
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
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-[var(--border-subtle)]">
          <div>
            <h3 className="text-sm font-semibold text-[var(--text-primary)]">
              {activeSubTab === 'pending'
                ? 'Accounts Awaiting Access Approval'
                : activeSubTab === 'plans'
                ? 'Subscription Plan Assignment'
                : 'Complete Member Records'}
            </h3>
            <p className="text-[11px] text-[var(--text-muted)] mt-0.5">
              {activeSubTab === 'pending'
                ? 'Approve or decline access requests below.'
                : 'All registered members with Name, Mobile, Email, Password, Created Date & Time (IST), Plan, and Expiry Date.'}
            </p>
          </div>
          <span className="text-[11px] text-[var(--text-muted)] font-mono shrink-0">
            {totalCount > 0 ? `Showing ${startIndex}–${endIndex} of ${totalCount} members` : '0 results'}
          </span>
        </div>

        {/* Filters */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div className="relative">
            <Search
              className="absolute left-3 top-1/2 -translate-y-1/2 text-[var(--text-muted)]"
              size={14}
            />
            <input
              type="text"
              placeholder="Search name, mobile, or email..."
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
              <option value="active">Active Only</option>
              <option value="pending">Pending Approval</option>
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
                <p className="text-sm font-semibold text-[var(--text-primary)]">No pending requests</p>
                <p className="text-xs text-[var(--text-muted)] mt-1">
                  All accounts have been reviewed. Switch to All Members Directory to see everyone.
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
                        {user.phone && (
                          <span className="text-[11px] font-mono text-[var(--text-secondary)]">
                            {user.phone}
                          </span>
                        )}
                      </div>
                      <div className="text-xs font-mono text-[var(--text-muted)] mt-1">
                        {user.email} &middot; Created {user.created_date} at {user.created_time}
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
                        {isBusy ? <Loader2 size={13} className="animate-spin" /> : <Check size={14} />}
                        Approve Access
                      </button>

                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => void handleToggleStatus({ ...user, status: 'active' })}
                        className="px-3 py-1.5 rounded-lg bg-rose-500/10 border border-rose-500/25 text-rose-400 hover:bg-rose-500/20 text-xs font-semibold transition-colors flex items-center gap-1 disabled:opacity-60"
                      >
                        <ShieldBan size={13} />
                        Reject
                      </button>
                    </div>
                  </div>
                )
              })
            )}
          </div>
        )}

        {/* Complete Full-Detail Directory Table */}
        {activeSubTab !== 'pending' && (
          <div className="overflow-x-auto rounded-lg border border-[var(--border-subtle)]">
            <table className="w-full text-left text-xs bg-[var(--bg-tertiary)] min-w-[1080px]">
              <thead>
                <tr className="border-b border-[var(--border-subtle)] bg-[var(--bg-secondary)] text-[10px] uppercase tracking-wider font-bold text-[var(--text-muted)]">
                  <th className="p-3">#</th>
                  <th className="p-3">Name &amp; Role</th>
                  <th className="p-3">Mobile</th>
                  <th className="p-3">Email</th>
                  {hasAdminAccess && <th className="p-3">Password</th>}
                  <th className="p-3">Created Date</th>
                  <th className="p-3">Created Time</th>
                  {canViewSubscriptions && <th className="p-3">Plan</th>}
                  {canViewSubscriptions && <th className="p-3">Expiry Date</th>}
                  <th className="p-3">Status</th>
                  <th className="p-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody>
                {loading ? (
                  <tr>
                    <td colSpan={11} className="p-10 text-center">
                      <Loader2 className="animate-spin text-[var(--accent-indigo)] mx-auto" />
                    </td>
                  </tr>
                ) : users.length > 0 ? (
                  users.map((user, idx) => {
                    const isBusy = busyUserId === user.id
                    const planRunning =
                      user.plan_status === 'active' ||
                      user.plan_status === 'trialing' ||
                      user.plan_status === 'cancelling'
                    const isSuper = user.role === 'super_admin'
                    const pwShown = Boolean(visiblePasswords[user.id])
                    const rowNum = (page - 1) * PAGE_SIZE + idx + 1

                    return (
                      <tr
                        key={user.id}
                        className="border-b border-[var(--border-subtle)] text-[var(--text-secondary)] hover:bg-[var(--bg-secondary)]/50 transition-colors"
                      >
                        <td className="p-3 font-mono text-[11px] text-[var(--text-muted)]">{rowNum}</td>

                        {/* Name & Role */}
                        <td className="p-3">
                          <div className="font-semibold text-[var(--text-primary)]">{user.full_name}</div>
                          <div className="mt-1">
                            {isSuper ? (
                              <span className="px-2 py-0.5 rounded text-[9px] font-bold bg-purple-500/15 text-purple-300 border border-purple-500/30">
                                SUPER ADMIN
                              </span>
                            ) : (
                              <select
                                value={user.role}
                                disabled={isBusy}
                                onChange={(e) => void handleChangeRole(user, e.target.value)}
                                className={`px-1.5 py-0.5 rounded text-[10px] font-bold border outline-none bg-[var(--bg-secondary)] ${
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
                          </div>
                        </td>

                        {/* Mobile */}
                        <td className="p-3 font-mono text-[11px]">
                          {user.phone ? (
                            <span className="text-[var(--text-primary)]">{user.phone}</span>
                          ) : (
                            <button
                              type="button"
                              onClick={() => openEditModal(user)}
                              className="text-[10px] text-[var(--text-muted)] hover:text-indigo-300 underline decoration-dotted"
                            >
                              + Add mobile
                            </button>
                          )}
                        </td>

                        {/* Email */}
                        <td className="p-3">
                          <div className="flex items-center gap-1.5">
                            <span className="font-mono text-[11px] text-[var(--text-primary)]">
                              {user.email}
                            </span>
                            <button
                              type="button"
                              onClick={() => copyText(user.email, 'Email')}
                              title="Copy email"
                              className="p-1 rounded text-[var(--text-muted)] hover:text-white hover:bg-[var(--bg-secondary)]"
                            >
                              <Copy size={11} />
                            </button>
                          </div>
                        </td>

                        {/* Password */}
                        {hasAdminAccess && (
                          <td className="p-3">
                            {user.password_record ? (
                              <div className="flex items-center gap-1.5">
                                <span className="font-mono text-[11px] text-amber-200 bg-[var(--bg-secondary)] px-2 py-0.5 rounded border border-[var(--border-subtle)]">
                                  {pwShown ? user.password_record : '••••••••'}
                                </span>
                                <button
                                  type="button"
                                  onClick={() => togglePwVisibility(user.id)}
                                  title={pwShown ? 'Hide password' : 'Show password'}
                                  className="p-1 rounded text-[var(--text-muted)] hover:text-white"
                                >
                                  {pwShown ? <EyeOff size={12} /> : <Eye size={12} />}
                                </button>
                                <button
                                  type="button"
                                  onClick={() => copyText(user.password_record, 'Password')}
                                  title="Copy password"
                                  className="p-1 rounded text-[var(--text-muted)] hover:text-white"
                                >
                                  <Copy size={11} />
                                </button>
                              </div>
                            ) : (
                              <button
                                type="button"
                                onClick={() => openEditModal(user)}
                                className="text-[10px] text-[var(--text-muted)] hover:text-indigo-300 underline decoration-dotted"
                              >
                                Set / record
                              </button>
                            )}
                          </td>
                        )}

                        {/* Created Date */}
                        <td className="p-3 font-mono text-[11px] text-[var(--text-primary)] whitespace-nowrap">
                          {user.created_date}
                        </td>

                        {/* Created Time */}
                        <td className="p-3 font-mono text-[11px] text-[var(--text-muted)] whitespace-nowrap">
                          {user.created_time}
                        </td>

                        {/* Plan */}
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
                                    ? 'No Plan — Assign...'
                                    : `${user.plan_name}`}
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

                        {/* Expiry Date */}
                        {canViewSubscriptions && (
                          <td className="p-3 whitespace-nowrap">
                            <div className="font-mono text-[11px] text-[var(--text-primary)] font-semibold">
                              {user.plan_expires ? formatISTDate(user.plan_expires) : '—'}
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
                                : user.plan_status === 'none'
                                ? 'No active plan'
                                : user.plan_status}
                            </div>
                          </td>
                        )}

                        {/* Access Status */}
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

                        {/* Actions */}
                        <td className="p-3 text-right whitespace-nowrap">
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => openEditModal(user)}
                              title="Edit details, mobile, password, or plan"
                              className="p-1.5 rounded-md bg-[var(--bg-secondary)] border border-[var(--border-subtle)] text-[var(--text-secondary)] hover:text-white hover:border-[var(--accent-indigo)] transition-colors"
                            >
                              <Pencil size={12} />
                            </button>

                            {isSuper ? (
                              <span className="text-[10px] text-[var(--text-muted)] px-1">Protected</span>
                            ) : user.status === 'pending' ? (
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => void handleApproveUser(user)}
                                className="text-[10px] font-bold px-2.5 py-1 rounded-md bg-emerald-600 text-white hover:bg-emerald-500 transition-colors disabled:opacity-50"
                              >
                                {isBusy ? 'Saving...' : 'Approve'}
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
                          </div>
                        </td>
                      </tr>
                    )
                  })
                ) : (
                  <tr>
                    <td colSpan={11} className="p-8 text-center text-[var(--text-muted)]">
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

      {/* Add Member Modal */}
      <AnimatePresence>
        {showAddModal && (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/75 backdrop-blur-sm">
            <motion.div
              initial={{ opacity: 0, scale: 0.96 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.96 }}
              className="w-full max-w-md rounded-2xl border p-6 bg-[var(--bg-secondary)] border-[var(--border-subtle)] shadow-2xl max-h-[90vh] overflow-y-auto"
            >
              <div className="flex items-center justify-between pb-3 border-b border-[var(--border-subtle)]">
                <div className="flex items-center gap-2">
                  <UserPlus size={18} className="text-[var(--accent-indigo)]" />
                  <h3 className="text-sm font-bold text-[var(--text-primary)]">
                    Add / Activate Platform Member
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
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div className="space-y-1">
                    <label className="text-xs font-semibold text-[var(--text-primary)]">Full Name *</label>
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
                    <label className="text-xs font-semibold text-[var(--text-primary)] flex items-center gap-1">
                      <Phone size={11} /> Mobile Number
                    </label>
                    <input
                      type="tel"
                      placeholder="+91 98765 43210"
                      value={newUser.phone}
                      onChange={(e) => setNewUser({ ...newUser, phone: e.target.value })}
                      className="w-full px-3 py-2 rounded-lg border text-xs outline-none bg-[var(--bg-tertiary)] border-[var(--border-subtle)] text-[var(--text-primary)] focus:border-[var(--accent-indigo)]"
                    />
                  </div>
                </div>

                <div className="space-y-1">
                  <label className="text-xs font-semibold text-[var(--text-primary)]">Email Address *</label>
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
                      Login Password *
                    </label>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => copyText(newUser.password, 'Password')}
                        className="text-[10px] font-semibold text-emerald-400 hover:underline flex items-center gap-1"
                      >
                        <Copy size={11} /> Copy
                      </button>
                      <button
                        type="button"
                        onClick={() => setNewUser({ ...newUser, password: generateTempPassword() })}
                        className="text-[10px] font-semibold text-[var(--accent-indigo)] hover:underline flex items-center gap-1"
                      >
                        <KeyRound size={11} /> Regenerate
                      </button>
                    </div>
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
                        Subscription Plan
                      </label>
                      <select
                        value={newUser.plan}
                        onChange={(e) => setNewUser({ ...newUser, plan: e.target.value })}
                        className="w-full px-3 py-2 rounded-lg border text-xs outline-none bg-[var(--bg-tertiary)] border-[var(--border-subtle)] text-[var(--text-primary)] focus:border-[var(--accent-indigo)]"
                      >
                        {PLAN_OPTIONS.map((p) => (
                          <option key={p.slug} value={p.slug}>
                            {p.label}
                          </option>
                        ))}
                        <option value="none">No plan yet</option>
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
                    Grant immediate login access (Active)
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
                    <span>{creatingUser ? 'Saving...' : 'Create & Activate'}</span>
                  </button>
                </div>
              </form>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* Edit Member Modal */}
      <AnimatePresence>
        {editTarget && (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/75 backdrop-blur-sm">
            <motion.div
              initial={{ opacity: 0, scale: 0.96 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.96 }}
              className="w-full max-w-md rounded-2xl border p-6 bg-[var(--bg-secondary)] border-[var(--border-subtle)] shadow-2xl max-h-[90vh] overflow-y-auto"
            >
              <div className="flex items-center justify-between pb-3 border-b border-[var(--border-subtle)]">
                <div className="flex items-center gap-2">
                  <Pencil size={16} className="text-[var(--accent-indigo)]" />
                  <h3 className="text-sm font-bold text-[var(--text-primary)]">
                    Edit Member Details
                  </h3>
                </div>
                <button
                  type="button"
                  onClick={() => setEditTarget(null)}
                  className="text-[var(--text-muted)] hover:text-white"
                >
                  <X size={16} />
                </button>
              </div>

              <form onSubmit={handleSaveEdit} className="space-y-3.5 pt-4">
                <div className="p-2.5 rounded-lg bg-[var(--bg-tertiary)] border border-[var(--border-subtle)] text-xs font-mono text-[var(--text-muted)]">
                  {editTarget.email} &middot; Joined {editTarget.created_date} ({editTarget.created_time})
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div className="space-y-1">
                    <label className="text-xs font-semibold text-[var(--text-primary)]">Full Name *</label>
                    <input
                      type="text"
                      required
                      value={editForm.fullName}
                      onChange={(e) => setEditForm({ ...editForm, fullName: e.target.value })}
                      className="w-full px-3 py-2 rounded-lg border text-xs outline-none bg-[var(--bg-tertiary)] border-[var(--border-subtle)] text-[var(--text-primary)] focus:border-[var(--accent-indigo)]"
                    />
                  </div>

                  <div className="space-y-1">
                    <label className="text-xs font-semibold text-[var(--text-primary)]">Mobile Number</label>
                    <input
                      type="tel"
                      placeholder="+91 98765 43210"
                      value={editForm.phone}
                      onChange={(e) => setEditForm({ ...editForm, phone: e.target.value })}
                      className="w-full px-3 py-2 rounded-lg border text-xs outline-none bg-[var(--bg-tertiary)] border-[var(--border-subtle)] text-[var(--text-primary)] focus:border-[var(--accent-indigo)]"
                    />
                  </div>
                </div>

                {hasAdminAccess && (
                  <div className="space-y-1">
                    <div className="flex items-center justify-between">
                      <label className="text-xs font-semibold text-[var(--text-primary)]">
                        Password Record / Reset
                      </label>
                      <button
                        type="button"
                        onClick={() => setEditForm({ ...editForm, newPassword: generateTempPassword() })}
                        className="text-[10px] font-semibold text-[var(--accent-indigo)] hover:underline flex items-center gap-1"
                      >
                        <KeyRound size={11} /> Generate New
                      </button>
                    </div>
                    <div className="relative">
                      <input
                        type={showEditPw ? 'text' : 'password'}
                        placeholder="Enter or record member password"
                        value={editForm.newPassword}
                        onChange={(e) => setEditForm({ ...editForm, newPassword: e.target.value })}
                        className="w-full pl-3 pr-9 py-2 rounded-lg border text-xs font-mono outline-none bg-[var(--bg-tertiary)] border-[var(--border-subtle)] text-[var(--text-primary)] focus:border-[var(--accent-indigo)]"
                      />
                      <button
                        type="button"
                        onClick={() => setShowEditPw(!showEditPw)}
                        className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[var(--text-muted)] hover:text-white"
                      >
                        {showEditPw ? <EyeOff size={14} /> : <Eye size={14} />}
                      </button>
                    </div>
                  </div>
                )}

                <div className="grid grid-cols-2 gap-3">
                  <div className="space-y-1">
                    <label className="text-xs font-semibold text-[var(--text-primary)]">Role</label>
                    <select
                      value={editForm.role}
                      disabled={editTarget.role === 'super_admin'}
                      onChange={(e) => setEditForm({ ...editForm, role: e.target.value })}
                      className="w-full px-3 py-2 rounded-lg border text-xs outline-none bg-[var(--bg-tertiary)] border-[var(--border-subtle)] text-[var(--text-primary)]"
                    >
                      {editTarget.role === 'super_admin' && (
                        <option value="super_admin">Super Admin</option>
                      )}
                      <option value="user">Subscriber</option>
                      <option value="editor">Chart Editor</option>
                      {hasAdminAccess && <option value="admin">Admin</option>}
                    </select>
                  </div>

                  <div className="space-y-1">
                    <label className="text-xs font-semibold text-[var(--text-primary)]">Access Status</label>
                    <select
                      value={editForm.status}
                      disabled={editTarget.role === 'super_admin'}
                      onChange={(e) => setEditForm({ ...editForm, status: e.target.value })}
                      className="w-full px-3 py-2 rounded-lg border text-xs outline-none bg-[var(--bg-tertiary)] border-[var(--border-subtle)] text-[var(--text-primary)]"
                    >
                      <option value="active">Active</option>
                      <option value="pending">Pending</option>
                      <option value="suspended">Suspended</option>
                    </select>
                  </div>
                </div>

                {canViewSubscriptions && (
                  <div className="space-y-1">
                    <label className="text-xs font-semibold text-[var(--text-primary)]">
                      Update / Renew Plan (Current: {editTarget.plan_name})
                    </label>
                    <select
                      value={editForm.plan}
                      onChange={(e) => setEditForm({ ...editForm, plan: e.target.value })}
                      className="w-full px-3 py-2 rounded-lg border text-xs outline-none bg-[var(--bg-tertiary)] border-[var(--border-subtle)] text-[var(--text-primary)]"
                    >
                      <option value="keep">Keep current plan unchanged</option>
                      {PLAN_OPTIONS.map((p) => (
                        <option key={p.slug} value={p.slug}>
                          Assign {p.label}
                        </option>
                      ))}
                    </select>
                  </div>
                )}

                <div className="flex items-center justify-end gap-2 pt-3">
                  <button
                    type="button"
                    onClick={() => setEditTarget(null)}
                    className="px-4 py-2 rounded-lg text-xs font-semibold bg-[var(--bg-tertiary)] border border-[var(--border-subtle)] text-[var(--text-secondary)] hover:text-white"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={savingEdit}
                    className="px-4 py-2 rounded-lg text-xs font-bold bg-[var(--accent-indigo)] text-white hover:brightness-110 flex items-center gap-1.5 disabled:opacity-60"
                  >
                    {savingEdit ? <Loader2 size={13} className="animate-spin" /> : null}
                    <span>{savingEdit ? 'Saving...' : 'Save Changes'}</span>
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
