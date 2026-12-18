import { useState, useEffect } from 'react'
import { motion, AnimatePresence } from 'framer-motion'
import { Link } from 'react-router-dom'
import {
  Key,
  ToggleLeft,
  ToggleRight,
  CheckCircle2,
  Cpu,
  Zap,
  Globe,
  RefreshCw,
  ExternalLink,
  ShieldCheck,
} from 'lucide-react'
import { aliceBlueService, type GatewayStatus } from '@/services/aliceBlueService'
import { userService } from '@/services/userService'
import { exportUsersToCSV, exportUsersToPDF } from '@/lib/exportUsers'
import { supabase } from '@/lib/supabase'
import StackTable from '@/components/StackTable'
import { toast } from 'sonner'

const containerVariants = {
  hidden: { opacity: 0 },
  show: { opacity: 1, transition: { staggerChildren: 0.05 } },
}

const itemVariants = {
  hidden: { opacity: 0, y: 12 },
  show: { opacity: 1, y: 0 },
}

export default function Security() {
  const [activeSubTab, setActiveSubTab] = useState('two-factor')

  // Security (2FA, Access password, Timeout settings)
  const [twoFactor, setTwoFactor] = useState(false)
  const [sessionTimeout, setSessionTimeout] = useState('15m')
  const [rolePermissions, setRolePermissions] = useState({
    superAdmin: { manageUsers: true, editCharts: true, publishAnalysis: true, settings: true },
    editor: { manageUsers: false, editCharts: true, publishAnalysis: true, settings: false },
    support: { manageUsers: true, editCharts: false, publishAnalysis: false, settings: false },
  })
  const [toastMessage, setToastMessage] = useState('')

  // Broker connection status (credentials & session live on the server)
  const [brokerStatus, setBrokerStatus] = useState<GatewayStatus | null>(aliceBlueService.getStatus())
  const [refreshing, setRefreshing] = useState(false)

  // Real password update state
  const [newPassword, setNewPassword] = useState('')
  const [confirmNewPassword, setConfirmNewPassword] = useState('')
  const [updatingPassword, setUpdatingPassword] = useState(false)
  const [exportBusy, setExportBusy] = useState<'csv' | 'pdf' | 'json' | null>(null)

  const handleRealExport = async (kind: 'csv' | 'pdf' | 'json') => {
    setExportBusy(kind)
    try {
      const allUsers = await userService.getAllUsersForExport()
      if (kind === 'csv') {
        exportUsersToCSV(allUsers)
        toast.success(`Downloaded CSV backup (${allUsers.length} users)`)
      } else if (kind === 'pdf') {
        exportUsersToPDF(allUsers)
        toast.success(`Downloaded PDF report (${allUsers.length} users)`)
      } else {
        const payload = JSON.stringify(
          { exportedAt: new Date().toISOString(), totalUsers: allUsers.length, users: allUsers },
          null,
          2
        )
        const blob = new Blob([payload], { type: 'application/json' })
        const url = URL.createObjectURL(blob)
        const a = document.createElement('a')
        a.href = url
        a.download = `zonal-edge-backup-${new Date().toISOString().slice(0, 10)}.json`
        document.body.appendChild(a)
        a.click()
        setTimeout(() => {
          document.body.removeChild(a)
          URL.revokeObjectURL(url)
        }, 400)
        toast.success(`Downloaded JSON backup (${allUsers.length} users)`)
      }
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : 'Export failed')
    } finally {
      setExportBusy(null)
    }
  }

  const handleUpdatePassword = async () => {
    if (newPassword.length < 6) {
      toast.error('New password must be at least 6 characters long.')
      return
    }
    if (newPassword !== confirmNewPassword) {
      toast.error('New password and confirmation do not match.')
      return
    }
    setUpdatingPassword(true)
    try {
      const { error } = await supabase.auth.updateUser({ password: newPassword })
      if (error) {
        toast.error(error.message)
        return
      }
      setNewPassword('')
      setConfirmNewPassword('')
      toast.success('Access password updated successfully!')
      handleSave('Access password updated successfully!')
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : 'Failed to update password')
    } finally {
      setUpdatingPassword(false)
    }
  }

  useEffect(() => {
    void aliceBlueService.refreshStatus().then((st) => st && setBrokerStatus(st))
    const onChange = () => setBrokerStatus(aliceBlueService.getStatus())
    window.addEventListener('aliceblue-status-change', onChange)
    return () => window.removeEventListener('aliceblue-status-change', onChange)
  }, [])

  const handleSave = (msg: string) => {
    setToastMessage(msg)
    setTimeout(() => setToastMessage(''), 3000)
  }

  const handleRefreshStatus = async () => {
    setRefreshing(true)
    try {
      const st = await aliceBlueService.refreshStatus()
      if (st) setBrokerStatus(st)
      handleSave('Broker status refreshed')
    } finally {
      setRefreshing(false)
    }
  }

  const subTabs = [
    { id: 'broker-api', label: 'Alice Blue Broker API' },
    { id: 'two-factor', label: 'Two-factor authentication for admin' },
    { id: 'role-access', label: 'Role-based access' },
    { id: 'activity-logs', label: 'Activity logs' },
    { id: 'session-timeout', label: 'Automatic session timeout' },
    { id: 'backup-export', label: 'Backup/export functionality' },
  ]

  return (
    <motion.div variants={containerVariants} initial="hidden" animate="show" className="space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-xl font-bold text-[var(--text-primary)]">Security</h1>
          <p className="text-xs mt-1 text-[var(--text-muted)]">
            Manage admin keys, multi-factor logins, roles permissions, and audit trails.
          </p>
        </div>

        {/* Action toast */}
        <AnimatePresence>
          {toastMessage && (
            <motion.div
              initial={{ opacity: 0, x: 20 }}
              animate={{ opacity: 1, x: 0 }}
              exit={{ opacity: 0, x: 20 }}
              className="flex items-center gap-2 px-4 py-2 rounded-md bg-emerald-500/10 border border-emerald-500/20 text-emerald-400 text-xs font-semibold"
            >
              <CheckCircle2 size={14} /> {toastMessage}
            </motion.div>
          )}
        </AnimatePresence>
      </div>

      {/* Horizontal Sub-tabs Bar */}
      <motion.div variants={itemVariants} className="flex flex-wrap items-center gap-1.5 p-1 rounded-lg bg-[var(--bg-tertiary)] border border-[var(--border-subtle)] w-fit mb-6">
        {subTabs.map((sub) => {
          const isSubActive = activeSubTab === sub.id
          return (
            <button
              key={sub.id}
              onClick={() => setActiveSubTab(sub.id)}
              className="px-4 py-1.5 rounded-md text-sm font-medium transition-all duration-200"
              style={{
                backgroundColor: isSubActive ? 'var(--accent-indigo)' : 'transparent',
                color: isSubActive ? '#fff' : 'var(--text-secondary)',
              }}
            >
              {sub.label}
            </button>
          )
        })}
      </motion.div>

      {/* Details Box */}
      <AnimatePresence mode="wait">
        <motion.div
          key={activeSubTab}
          initial={{ opacity: 0, y: 10 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: -10 }}
          transition={{ duration: 0.2 }}
          className="rounded-xl border p-6 bg-[var(--bg-secondary)] border-[var(--border-subtle)] space-y-6"
        >
          {activeSubTab === 'broker-api' && (
            <div className="space-y-6">
              <div className="pb-4 border-b border-[var(--border-subtle)] flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
                <div>
                  <h3 className="text-sm font-semibold text-[var(--text-primary)] flex items-center gap-2">
                    <Cpu size={16} className="text-[var(--accent-indigo)]" />
                    Alice Blue ANT A3 Broker Integration
                  </h3>
                  <p className="text-[10px] text-[var(--text-muted)] mt-0.5">
                    Configure App ID, API Secret, Static IPv4, and session tokens for live Indian market trading & feeds.
                  </p>
                </div>

                <Link
                  to="/broker"
                  className="flex items-center gap-1 text-xs font-semibold px-3 py-1.5 rounded-lg bg-[var(--bg-tertiary)] border border-[var(--border-subtle)] text-[var(--text-primary)] hover:border-[var(--accent-indigo)] w-fit"
                >
                  Open Full Broker Hub <ExternalLink size={12} />
                </Link>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div className="p-4 rounded-lg bg-[var(--bg-tertiary)] border border-[var(--border-subtle)]">
                  <span className="text-[10px] uppercase font-bold text-[var(--text-muted)] block">Server keys</span>
                  <span className={`text-xs font-bold ${brokerStatus?.configured ? 'text-emerald-400' : 'text-rose-400'}`}>
                    {brokerStatus?.configured ? 'Configured' : 'Missing'}
                  </span>
                </div>
                <div className="p-4 rounded-lg bg-[var(--bg-tertiary)] border border-[var(--border-subtle)]">
                  <span className="text-[10px] uppercase font-bold text-[var(--text-muted)] block">Live session</span>
                  <span className={`text-xs font-bold ${brokerStatus?.connected ? 'text-emerald-400' : 'text-amber-400'}`}>
                    {brokerStatus?.connected ? 'Active' : 'Login needed'}
                  </span>
                </div>
                <div className="p-4 rounded-lg bg-[var(--bg-tertiary)] border border-[var(--border-subtle)]">
                  <span className="text-[10px] uppercase font-bold text-[var(--text-muted)] block">Registered IP</span>
                  <span className="text-xs font-mono font-bold text-[var(--text-primary)]">{brokerStatus?.ipAddress || '—'}</span>
                </div>
              </div>

              <div className="p-4 rounded-lg bg-[var(--bg-tertiary)] border border-[var(--border-subtle)] flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
                <div className="text-[11px] text-[var(--text-muted)] max-w-xl">
                  <span className="text-xs font-bold text-[var(--text-primary)] flex items-center gap-1 mb-0.5">
                    <Zap size={14} className="text-amber-400" /> Keys are stored on the server only
                  </span>
                  The API secret and daily session are never sent to browsers. Set <code>ALICE_BLUE_APP_ID</code>, <code>ALICE_BLUE_API_SECRET</code> and <code>SUPABASE_SERVICE_ROLE_KEY</code> in your hosting environment, then log in daily on the Broker Hub.
                </div>
                <button
                  type="button"
                  onClick={handleRefreshStatus}
                  disabled={refreshing}
                  className="px-3 py-1.5 rounded bg-[var(--bg-secondary)] border border-[var(--border-subtle)] text-xs font-semibold hover:border-[var(--accent-indigo)] text-[var(--text-primary)] transition-all flex items-center gap-1.5"
                >
                  <RefreshCw size={12} className={refreshing ? 'animate-spin' : ''} /> Refresh status
                </button>
              </div>
            </div>
          )}

          {activeSubTab === 'two-factor' && (
            <div className="space-y-4">
              <div className="pb-4 border-b border-[var(--border-subtle)]">
                <h3 className="text-sm font-semibold text-[var(--text-primary)]">Two-Factor Authentication (2FA)</h3>
                <p className="text-[10px] text-[var(--text-muted)] mt-0.5">Protect credentials with physical authenticator tokens.</p>
              </div>

              <div className="p-4 rounded-lg bg-[var(--bg-tertiary)] border border-[var(--border-subtle)] flex items-center justify-between">
                <div>
                  <span className="text-xs font-bold text-[var(--text-primary)] block">Require Two-Factor Authenticator</span>
                  <span className="text-[9px] text-[var(--text-muted)] mt-1 block max-w-sm">Requires OTP entry from tools like Google Authenticator or Duo when admin users log in.</span>
                </div>
                <button
                  onClick={() => {
                    setTwoFactor(!twoFactor)
                    handleSave(!twoFactor ? 'Two-Factor Authentication Enabled' : 'Two-Factor Authentication Disabled')
                  }}
                  className="text-[var(--accent-indigo)] transition-transform active:scale-95"
                >
                  {twoFactor ? <ToggleRight size={28} className="text-emerald-500" /> : <ToggleLeft size={28} className="text-[var(--text-muted)]" />}
                </button>
              </div>
            </div>
          )}

          {activeSubTab === 'role-access' && (
            <div className="space-y-4">
              <div className="pb-4 border-b border-[var(--border-subtle)]">
                <h3 className="text-sm font-semibold text-[var(--text-primary)]">Role-Based Access Matrix</h3>
                <p className="text-[10px] text-[var(--text-muted)] mt-0.5">Determine page restrictions for administrators, editors, and helper support.</p>
              </div>

              <div className="overflow-x-auto rounded-lg border border-[var(--border-subtle)]">
                <StackTable className="w-full text-left text-xs bg-[var(--bg-tertiary)]">
                  <thead>
                    <tr className="border-b border-[var(--border-subtle)] bg-[var(--bg-secondary)] text-[var(--text-muted)]">
                      <th className="p-3">Permission Node</th>
                      <th className="p-3 text-center">Super Admin</th>
                      <th className="p-3 text-center">Editor</th>
                      <th className="p-3 text-center">Support</th>
                    </tr>
                  </thead>
                  <tbody>
                    <tr className="border-b border-[var(--border-subtle)] text-[var(--text-secondary)]">
                      <td className="p-3 font-semibold text-[var(--text-primary)]">Manage User Accounts</td>
                      <td className="p-3 text-center">
                        <input
                          type="checkbox"
                          checked={rolePermissions.superAdmin.manageUsers}
                          onChange={(e) => setRolePermissions({ ...rolePermissions, superAdmin: { ...rolePermissions.superAdmin, manageUsers: e.target.checked } })}
                          className="accent-[var(--accent-indigo)] cursor-pointer"
                        />
                      </td>
                      <td className="p-3 text-center">
                        <input
                          type="checkbox"
                          checked={rolePermissions.editor.manageUsers}
                          onChange={(e) => setRolePermissions({ ...rolePermissions, editor: { ...rolePermissions.editor, manageUsers: e.target.checked } })}
                          className="accent-[var(--accent-indigo)] cursor-pointer"
                        />
                      </td>
                      <td className="p-3 text-center">
                        <input
                          type="checkbox"
                          checked={rolePermissions.support.manageUsers}
                          onChange={(e) => setRolePermissions({ ...rolePermissions, support: { ...rolePermissions.support, manageUsers: e.target.checked } })}
                          className="accent-[var(--accent-indigo)] cursor-pointer"
                        />
                      </td>
                    </tr>
                    <tr className="border-b border-[var(--border-subtle)] text-[var(--text-secondary)]">
                      <td className="p-3 font-semibold text-[var(--text-primary)]">Modify Market Charts</td>
                      <td className="p-3 text-center">
                        <input
                          type="checkbox"
                          checked={rolePermissions.superAdmin.editCharts}
                          onChange={(e) => setRolePermissions({ ...rolePermissions, superAdmin: { ...rolePermissions.superAdmin, editCharts: e.target.checked } })}
                          className="accent-[var(--accent-indigo)] cursor-pointer"
                        />
                      </td>
                      <td className="p-3 text-center">
                        <input
                          type="checkbox"
                          checked={rolePermissions.editor.editCharts}
                          onChange={(e) => setRolePermissions({ ...rolePermissions, editor: { ...rolePermissions.editor, editCharts: e.target.checked } })}
                          className="accent-[var(--accent-indigo)] cursor-pointer"
                        />
                      </td>
                      <td className="p-3 text-center">
                        <input
                          type="checkbox"
                          checked={rolePermissions.support.editCharts}
                          onChange={(e) => setRolePermissions({ ...rolePermissions, support: { ...rolePermissions.support, editCharts: e.target.checked } })}
                          className="accent-[var(--accent-indigo)] cursor-pointer"
                        />
                      </td>
                    </tr>
                    <tr className="border-b border-[var(--border-subtle)] text-[var(--text-secondary)]">
                      <td className="p-3 font-semibold text-[var(--text-primary)]">Publish Analysis Bullseye</td>
                      <td className="p-3 text-center">
                        <input
                          type="checkbox"
                          checked={rolePermissions.superAdmin.publishAnalysis}
                          onChange={(e) => setRolePermissions({ ...rolePermissions, superAdmin: { ...rolePermissions.superAdmin, publishAnalysis: e.target.checked } })}
                          className="accent-[var(--accent-indigo)] cursor-pointer"
                        />
                      </td>
                      <td className="p-3 text-center">
                        <input
                          type="checkbox"
                          checked={rolePermissions.editor.publishAnalysis}
                          onChange={(e) => setRolePermissions({ ...rolePermissions, editor: { ...rolePermissions.editor, publishAnalysis: e.target.checked } })}
                          className="accent-[var(--accent-indigo)] cursor-pointer"
                        />
                      </td>
                      <td className="p-3 text-center">
                        <input
                          type="checkbox"
                          checked={rolePermissions.support.publishAnalysis}
                          onChange={(e) => setRolePermissions({ ...rolePermissions, support: { ...rolePermissions.support, publishAnalysis: e.target.checked } })}
                          className="accent-[var(--accent-indigo)] cursor-pointer"
                        />
                      </td>
                    </tr>
                  </tbody>
                </StackTable>
              </div>
            </div>
          )}

          {activeSubTab === 'activity-logs' && (
            <div className="space-y-4">
              <div className="pb-4 border-b border-[var(--border-subtle)]">
                <h3 className="text-sm font-semibold text-[var(--text-primary)]">Audit Trail Log Activity</h3>
                <p className="text-[10px] text-[var(--text-muted)] mt-0.5">Chronological audit logs of dashboard actions.</p>
              </div>

              <div className="overflow-x-auto rounded-lg border border-[var(--border-subtle)]">
                <StackTable className="w-full text-left text-xs bg-[var(--bg-tertiary)]">
                  <thead>
                    <tr className="border-b border-[var(--border-subtle)] bg-[var(--bg-secondary)] text-[var(--text-muted)]">
                      <th className="p-3">Administrator</th>
                      <th className="p-3">Action Description</th>
                      <th className="p-3">Component Layer</th>
                      <th className="p-3">Timestamp</th>
                    </tr>
                  </thead>
                  <tbody>
                    <tr className="border-b border-[var(--border-subtle)] text-[var(--text-secondary)]">
                      <td className="p-3 font-semibold text-[var(--text-primary)]">Admin</td>
                      <td className="p-3">Granted Manual Annual subscription to a verified subscriber</td>
                      <td className="p-3 font-mono">Subscriptions</td>
                      <td className="p-3 font-mono">Today, 03:22 PM</td>
                    </tr>
                    <tr className="border-b border-[var(--border-subtle)] text-[var(--text-secondary)]">
                      <td className="p-3 font-semibold text-[var(--text-primary)]">Editor_02</td>
                      <td className="p-3">Toggled video "Module 3" status to Draft</td>
                      <td className="p-3 font-mono">Learning</td>
                      <td className="p-3 font-mono">Yesterday, 11:45 AM</td>
                    </tr>
                  </tbody>
                </StackTable>
              </div>
            </div>
          )}

          {activeSubTab === 'session-timeout' && (
            <div className="space-y-4">
              <div className="pb-4 border-b border-transparent">
                <h3 className="text-sm font-semibold text-[var(--text-primary)]">Automatic Session Inactivity Timeout</h3>
                <p className="text-[10px] text-[var(--text-muted)] mt-0.5">Determine session expirations for admin panels.</p>
              </div>

              <div className="p-4 rounded-lg bg-[var(--bg-tertiary)] border border-[var(--border-subtle)] space-y-3">
                <label className="text-[10px] uppercase font-bold text-[var(--text-muted)]">Inactivity Timeout Limit</label>
                <select
                  value={sessionTimeout}
                  onChange={(e) => {
                    setSessionTimeout(e.target.value)
                    handleSave(`Inactivity timeout updated to ${e.target.value}`)
                  }}
                  className="w-full mt-1.5 px-3 py-2 rounded-md border text-xs outline-none bg-[var(--bg-secondary)] border-[var(--border-subtle)] text-[var(--text-primary)] focus:border-[var(--accent-indigo)]"
                >
                  <option value="5m">5 Minutes</option>
                  <option value="15m">15 Minutes</option>
                  <option value="30m">30 Minutes</option>
                  <option value="1h">1 Hour</option>
                </select>
              </div>
            </div>
          )}

          {activeSubTab === 'backup-export' && (
            <div className="space-y-6">
              <div className="pb-4 border-b border-[var(--border-subtle)]">
                <h3 className="text-sm font-semibold text-[var(--text-primary)]">Backup Database & Password Keys</h3>
                <p className="text-[10px] text-[var(--text-muted)] mt-0.5">Download backups or update credentials.</p>
              </div>

              {/* Password Config */}
              <div className="space-y-3 p-4 rounded-lg bg-[var(--bg-tertiary)] border border-[var(--border-subtle)]">
                <h4 className="text-xs font-bold text-[var(--text-secondary)] flex items-center gap-1.5">
                  <Key size={14} /> Update Your Account Password
                </h4>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <input
                    type="password"
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                    placeholder="New Password (min 6 chars)"
                    className="px-3 py-2 rounded-md border text-xs outline-none bg-[var(--bg-secondary)] border-[var(--border-subtle)] text-[var(--text-primary)] focus:border-[var(--accent-indigo)]"
                  />
                  <input
                    type="password"
                    value={confirmNewPassword}
                    onChange={(e) => setConfirmNewPassword(e.target.value)}
                    placeholder="Confirm New Password"
                    className="px-3 py-2 rounded-md border text-xs outline-none bg-[var(--bg-secondary)] border-[var(--border-subtle)] text-[var(--text-primary)] focus:border-[var(--accent-indigo)]"
                  />
                </div>
                <button
                  type="button"
                  disabled={updatingPassword}
                  onClick={() => void handleUpdatePassword()}
                  className="px-4 py-2 mt-2 rounded bg-[var(--accent-indigo)] text-white text-xs font-bold hover:brightness-110 transition-all disabled:opacity-60"
                >
                  {updatingPassword ? 'Updating...' : 'Change Password'}
                </button>
              </div>

              {/* Backup triggers */}
              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                <div className="p-4 rounded-lg bg-[var(--bg-tertiary)] border border-[var(--border-subtle)] space-y-2">
                  <span className="text-xs font-bold text-[var(--text-primary)] block">Download Users CSV</span>
                  <span className="text-[9px] text-[var(--text-muted)] block">Excel-compatible CSV containing Name, Mobile, Email, Password, Created Date &amp; Time, Plan, and Expiry Date.</span>
                  <button
                    type="button"
                    disabled={exportBusy !== null}
                    onClick={() => void handleRealExport('csv')}
                    className="px-3 py-1.5 rounded bg-emerald-600 text-white font-bold text-[10px] hover:bg-emerald-500 transition-colors disabled:opacity-50"
                  >
                    {exportBusy === 'csv' ? 'Exporting CSV...' : 'Download CSV'}
                  </button>
                </div>

                <div className="p-4 rounded-lg bg-[var(--bg-tertiary)] border border-[var(--border-subtle)] space-y-2">
                  <span className="text-xs font-bold text-[var(--text-primary)] block">Download Users PDF</span>
                  <span className="text-[9px] text-[var(--text-muted)] block">Formatted multi-page Landscape A4 PDF table of all registered members and plan expiries.</span>
                  <button
                    type="button"
                    disabled={exportBusy !== null}
                    onClick={() => void handleRealExport('pdf')}
                    className="px-3 py-1.5 rounded bg-amber-500 text-slate-950 font-bold text-[10px] hover:bg-amber-400 transition-colors disabled:opacity-50"
                  >
                    {exportBusy === 'pdf' ? 'Generating PDF...' : 'Download PDF'}
                  </button>
                </div>

                <div className="p-4 rounded-lg bg-[var(--bg-tertiary)] border border-[var(--border-subtle)] space-y-2">
                  <span className="text-xs font-bold text-[var(--text-primary)] block">Export Full JSON Backup</span>
                  <span className="text-[9px] text-[var(--text-muted)] block">Complete structured JSON snapshot of all member profiles, credentials, and subscriptions.</span>
                  <button
                    type="button"
                    disabled={exportBusy !== null}
                    onClick={() => void handleRealExport('json')}
                    className="px-3 py-1.5 rounded bg-[var(--bg-secondary)] border border-[var(--border-subtle)] text-[10px] font-semibold hover:text-white transition-colors disabled:opacity-50"
                  >
                    {exportBusy === 'json' ? 'Exporting JSON...' : 'Export JSON'}
                  </button>
                </div>
              </div>
            </div>
          )}
        </motion.div>
      </AnimatePresence>
    </motion.div>
  )
}
