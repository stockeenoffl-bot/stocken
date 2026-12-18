import { Fragment, useCallback, useEffect, useState } from 'react'
import { ChevronDown, ChevronRight, Copy, Link2, Loader2, Pencil, Plus, Shuffle, Trash2 } from 'lucide-react'
import StackTable from '@/components/StackTable'
import { toast } from 'sonner'
import { errMsg } from '@/services/subscriptionService'
import {
  ACCESS_PERIODS,
  couponService,
  normaliseCode,
  periodLabel,
  randomCode,
  type AccessPeriod,
  type Coupon,
  type CouponInput,
  type CouponKind,
} from '@/services/couponService'

const inputCls =
  'w-full px-3 py-2 rounded-lg border text-xs outline-none bg-[var(--bg-tertiary)] border-[var(--border-subtle)] text-[var(--text-primary)] focus:border-[var(--accent-indigo)]'
const labelCls = 'block text-xs font-semibold text-[var(--text-primary)] mb-1'
const iconBtn =
  'p-1.5 rounded text-[var(--text-secondary)] hover:text-white hover:bg-[var(--bg-secondary)] disabled:opacity-40'

const emptyForm = {
  code: '',
  quantity: '1',
  kind: 'free' as CouponKind,
  value: '',
  period: '1w' as AccessPeriod | '',
  plan: '' as '' | 'quarterly' | 'annual',
  expires: '',
  maxUses: '',
  perUser: '1',
  note: '',
}

const fmtDate = (iso: string) =>
  new Date(iso).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'Asia/Kolkata' })

/** Date input value (YYYY-MM-DD) as seen in India. */
const toDateInput = (iso: string) => new Date(iso).toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' })

const benefit = (c: Coupon) =>
  c.kind === 'free' ? 'Free access' : c.kind === 'percent' ? `${Number(c.value)}% off` : `₹${Number(c.value).toLocaleString('en-IN')} off`

function couponStatus(c: Coupon): { label: string; cls: string } {
  if (!c.active) return { label: 'Off', cls: 'bg-slate-500/10 text-slate-400' }
  if (c.expires_at && new Date(c.expires_at) <= new Date()) return { label: 'Expired', cls: 'bg-rose-500/10 text-rose-400' }
  if (c.max_uses && c.used >= c.max_uses) return { label: 'Fully used', cls: 'bg-amber-500/10 text-amber-400' }
  return { label: 'Active', cls: 'bg-emerald-500/10 text-emerald-400' }
}

async function copy(text: string, message: string) {
  try {
    await navigator.clipboard.writeText(text)
    toast.success(message)
  } catch {
    toast.error('Could not copy.')
  }
}

const shareLink = (code: string) => `${window.location.origin}/register?code=${code}`

export default function CouponManager() {
  const [coupons, setCoupons] = useState<Coupon[]>([])
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState('')
  const [form, setForm] = useState(emptyForm)
  const [editing, setEditing] = useState<Coupon | null>(null)
  const [showForm, setShowForm] = useState(false)
  const [saving, setSaving] = useState(false)
  const [busyId, setBusyId] = useState<string | null>(null)
  const [openId, setOpenId] = useState<string | null>(null)
  const [search, setSearch] = useState('')
  const [created, setCreated] = useState<string[]>([])

  const load = useCallback(async () => {
    try {
      setCoupons(await couponService.list())
      setLoadError('')
    } catch (err) {
      setLoadError(errMsg(err))
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  const set = (changes: Partial<typeof emptyForm>) => setForm((f) => ({ ...f, ...changes }))

  const openCreate = () => {
    setEditing(null)
    setForm({ ...emptyForm, code: randomCode() })
    setShowForm(true)
  }

  const openEdit = (c: Coupon) => {
    setEditing(c)
    setForm({
      code: c.code,
      quantity: '1',
      kind: c.kind,
      value: c.kind === 'free' ? '' : String(Number(c.value)),
      period: c.access_period || '',
      plan: c.plan_slug || '',
      expires: c.expires_at ? toDateInput(c.expires_at) : '',
      maxUses: c.max_uses ? String(c.max_uses) : '',
      perUser: String(c.per_user_limit),
      note: c.note || '',
    })
    setShowForm(true)
  }

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault()
    const quantity = editing ? 1 : Math.floor(Number(form.quantity))
    const base = normaliseCode(form.code)
    const maxLength = quantity > 1 ? 20 : 30
    if (!/^[A-Z0-9-]+$/.test(base) || base.length < 4 || base.length > maxLength) {
      toast.error(`The code needs 4 to ${maxLength} letters, numbers or dashes.`)
      return
    }

    const input: CouponInput = {
      kind: form.kind,
      value: form.kind === 'free' ? 0 : Number(form.value),
      access_period: form.period || null,
      plan_slug: form.kind === 'free' ? null : form.plan || null,
      max_uses: form.maxUses ? Number(form.maxUses) : null,
      per_user_limit: Number(form.perUser),
      // Valid until the end of that day in India
      expires_at: form.expires ? new Date(`${form.expires}T23:59:59+05:30`).toISOString() : null,
      note: form.note.trim() || null,
    }

    setSaving(true)
    try {
      if (editing) {
        await couponService.update(editing.id, input)
        toast.success(`${editing.code} updated.`)
      } else {
        const codes = new Set<string>()
        if (quantity === 1) codes.add(base)
        else while (codes.size < quantity) codes.add(`${base}-${randomCode(6)}`)
        await couponService.create([...codes], input)
        setCreated([...codes])
        toast.success(quantity === 1 ? `${base} created.` : `${quantity} codes created.`)
      }
      setShowForm(false)
      await load()
    } catch (err) {
      toast.error(errMsg(err))
    } finally {
      setSaving(false)
    }
  }

  const run = async (c: Coupon, action: () => Promise<void>, message: string) => {
    setBusyId(c.id)
    try {
      await action()
      toast.success(message)
      await load()
    } catch (err) {
      toast.error(errMsg(err))
    } finally {
      setBusyId(null)
    }
  }

  const handleDelete = (c: Coupon) => {
    if (!window.confirm(`Delete the code ${c.code}? This cannot be undone.`)) return
    void run(c, () => couponService.remove(c.id), `${c.code} deleted.`)
  }

  const term = normaliseCode(search)
  const visible = term
    ? coupons.filter((c) => c.code.includes(term) || normaliseCode(c.note || '').includes(term))
    : coupons

  return (
    <div className="space-y-4">
      <div className="flex flex-col sm:flex-row justify-between sm:items-center gap-3 pb-4 border-b border-[var(--border-subtle)]">
        <div>
          <h3 className="text-sm font-semibold text-[var(--text-primary)]">Coupon Codes</h3>
          <p className="text-xs text-[var(--text-muted)] mt-0.5">
            Free codes open the account at once. Discount codes lower the price, and you approve the payment as usual.
          </p>
        </div>
        <button
          type="button"
          onClick={openCreate}
          className="px-4 py-2 rounded-lg text-xs font-bold bg-[var(--accent-indigo)] text-white hover:brightness-110 flex items-center gap-1.5 shrink-0 self-start"
        >
          <Plus size={14} /> New code
        </button>
      </div>

      {showForm && (
        <form
          onSubmit={handleSave}
          className="p-4 rounded-xl border border-[var(--accent-indigo)]/40 bg-[var(--bg-primary)] space-y-4"
        >
          <h4 className="text-sm font-bold text-[var(--text-primary)]">{editing ? `Edit ${editing.code}` : 'New code'}</h4>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
            <div>
              <label htmlFor="cp-kind" className={labelCls}>What does it give?</label>
              <select
                id="cp-kind"
                value={form.kind}
                onChange={(e) => {
                  const kind = e.target.value as CouponKind
                  set({ kind, value: '', period: kind === 'free' ? form.period || '1w' : '' })
                }}
                className={inputCls}
              >
                <option value="free">Free access (no payment)</option>
                <option value="percent">Discount in %</option>
                <option value="fixed">Discount in ₹</option>
              </select>
            </div>

            {form.kind !== 'free' && (
              <div>
                <label htmlFor="cp-value" className={labelCls}>
                  {form.kind === 'percent' ? 'Percent off (1–99)' : 'Rupees off'}
                </label>
                <input
                  id="cp-value"
                  type="number"
                  required
                  min={1}
                  max={form.kind === 'percent' ? 99 : undefined}
                  value={form.value}
                  onChange={(e) => set({ value: e.target.value })}
                  className={inputCls}
                />
              </div>
            )}

            <div>
              <label htmlFor="cp-period" className={labelCls}>Subscription period</label>
              <select
                id="cp-period"
                value={form.period}
                onChange={(e) => set({ period: e.target.value as AccessPeriod | '' })}
                className={inputCls}
              >
                {form.kind !== 'free' && <option value="">Same as the plan they buy</option>}
                {ACCESS_PERIODS.map((p) => (
                  <option key={p.key} value={p.key}>{p.label}</option>
                ))}
              </select>
            </div>

            {form.kind !== 'free' && (
              <div>
                <label htmlFor="cp-plan" className={labelCls}>Works with</label>
                <select
                  id="cp-plan"
                  value={form.plan}
                  onChange={(e) => set({ plan: e.target.value as typeof form.plan })}
                  className={inputCls}
                >
                  <option value="">Any plan</option>
                  <option value="quarterly">Quarterly only</option>
                  <option value="annual">Annual only</option>
                </select>
              </div>
            )}

            {!editing && (
              <>
                <div>
                  <label htmlFor="cp-quantity" className={labelCls}>How many codes?</label>
                  <input
                    id="cp-quantity"
                    type="number"
                    required
                    min={1}
                    max={100}
                    value={form.quantity}
                    onChange={(e) => {
                      const many = Number(e.target.value) > 1
                      // Separate codes are normally handed out one per person
                      set({ quantity: e.target.value, maxUses: many && !form.maxUses ? '1' : form.maxUses })
                    }}
                    className={inputCls}
                  />
                </div>
                <div>
                  <label htmlFor="cp-code" className={labelCls}>
                    {Number(form.quantity) > 1 ? 'Codes start with' : 'Code'}
                  </label>
                  <div className="flex gap-1.5">
                    <input
                      id="cp-code"
                      required
                      maxLength={30}
                      value={form.code}
                      onChange={(e) => set({ code: e.target.value.toUpperCase() })}
                      className={`${inputCls} font-mono`}
                    />
                    <button
                      type="button"
                      onClick={() => set({ code: randomCode() })}
                      aria-label="Make a random code"
                      title="Make a random code"
                      className="px-2.5 rounded-lg border bg-[var(--bg-tertiary)] border-[var(--border-subtle)] text-[var(--text-secondary)] hover:text-white"
                    >
                      <Shuffle size={13} />
                    </button>
                  </div>
                </div>
              </>
            )}

            <div>
              <label htmlFor="cp-max" className={labelCls}>
                {Number(form.quantity) > 1 ? 'Total uses of each code' : 'Total uses'}
              </label>
              <input
                id="cp-max"
                type="number"
                min={1}
                placeholder="Unlimited"
                value={form.maxUses}
                onChange={(e) => set({ maxUses: e.target.value })}
                className={inputCls}
              />
            </div>
            <div>
              <label htmlFor="cp-peruser" className={labelCls}>Uses per person</label>
              <input
                id="cp-peruser"
                type="number"
                required
                min={1}
                value={form.perUser}
                onChange={(e) => set({ perUser: e.target.value })}
                className={inputCls}
              />
            </div>
            <div>
              <label htmlFor="cp-expires" className={labelCls}>Last day to use it</label>
              <input
                id="cp-expires"
                type="date"
                min={editing ? undefined : toDateInput(new Date().toISOString())}
                value={form.expires}
                onChange={(e) => set({ expires: e.target.value })}
                className={inputCls}
              />
            </div>
            <div>
              <label htmlFor="cp-note" className={labelCls}>Note for you (optional)</label>
              <input
                id="cp-note"
                maxLength={200}
                placeholder="e.g. YouTube giveaway"
                value={form.note}
                onChange={(e) => set({ note: e.target.value })}
                className={inputCls}
              />
            </div>
          </div>

          {form.kind === 'free' && !form.maxUses && (
            <p className="text-xs text-amber-300">
              Without a total limit, anyone who finds this code can join free, even with several email addresses. Set
              Total uses to stay in control.
            </p>
          )}
          {editing && (
            <p className="text-xs text-[var(--text-muted)]">Changes affect new uses only. People who already used the code keep what they got.</p>
          )}

          <div className="flex gap-2">
            <button
              type="submit"
              disabled={saving}
              className="px-4 py-2 rounded-lg text-xs font-bold bg-[var(--accent-indigo)] text-white hover:brightness-110 flex items-center gap-1.5 disabled:opacity-60"
            >
              {saving && <Loader2 size={13} className="animate-spin" />}
              {editing ? 'Save changes' : Number(form.quantity) > 1 ? `Create ${form.quantity} codes` : 'Create code'}
            </button>
            <button
              type="button"
              onClick={() => setShowForm(false)}
              className="px-4 py-2 rounded-lg text-xs font-semibold bg-[var(--bg-tertiary)] border border-[var(--border-subtle)] text-[var(--text-secondary)] hover:text-white"
            >
              Cancel
            </button>
          </div>
        </form>
      )}

      {created.length > 1 && (
        <div className="p-3 rounded-xl border border-emerald-500/30 bg-emerald-500/10 text-xs text-emerald-200 flex flex-wrap items-center justify-between gap-2">
          <span>{created.length} new codes are ready to share.</span>
          <button
            type="button"
            onClick={() => void copy(created.join('\n'), `${created.length} codes copied`)}
            className="px-3 py-1.5 rounded-lg bg-emerald-600 text-white font-bold flex items-center gap-1.5 hover:bg-emerald-700"
          >
            <Copy size={13} /> Copy all
          </button>
        </div>
      )}

      {coupons.length > 5 && (
        <input
          type="search"
          aria-label="Search codes"
          placeholder="Search by code or note"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          className={`${inputCls} max-w-xs`}
        />
      )}

      {loading ? (
        <div className="py-10 flex justify-center">
          <Loader2 className="animate-spin text-[var(--accent-indigo)]" />
        </div>
      ) : loadError ? (
        <p role="alert" className="text-xs text-rose-300">
          Could not load the codes: {loadError}. If this is the first time, run supabase_coupons.sql in Supabase.
        </p>
      ) : (
        <div className="overflow-x-auto rounded-lg border border-[var(--border-subtle)]">
          <StackTable className="w-full text-left text-xs bg-[var(--bg-tertiary)] md:min-w-[820px]">
            <thead>
              <tr className="border-b border-[var(--border-subtle)] bg-[var(--bg-secondary)] text-[var(--text-muted)]">
                <th className="p-3">Code</th>
                <th className="p-3">Gives</th>
                <th className="p-3">Period</th>
                <th className="p-3">Used</th>
                <th className="p-3">Per person</th>
                <th className="p-3">Last day</th>
                <th className="p-3">Status</th>
                <th className="p-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody>
              {visible.map((c) => {
                const status = couponStatus(c)
                const busy = busyId === c.id
                return (
                  <Fragment key={c.id}>
                    <tr className="border-b border-[var(--border-subtle)] text-[var(--text-secondary)]">
                      <td className="p-3">
                        <span className="font-mono font-bold text-[var(--text-primary)]">{c.code}</span>
                        {c.note && <span className="block text-[10px] text-[var(--text-muted)]">{c.note}</span>}
                      </td>
                      <td className="p-3">
                        {benefit(c)}
                        {c.plan_slug && <span className="block text-[10px] text-[var(--text-muted)]">{c.plan_slug} only</span>}
                      </td>
                      <td className="p-3">{periodLabel(c.access_period) || 'Same as plan'}</td>
                      <td className="p-3">
                        <button
                          type="button"
                          disabled={!c.users.length}
                          aria-expanded={openId === c.id}
                          onClick={() => setOpenId(openId === c.id ? null : c.id)}
                          className="flex items-center gap-1 font-mono text-[var(--text-primary)] disabled:text-[var(--text-secondary)]"
                        >
                          {c.users.length > 0 && (openId === c.id ? <ChevronDown size={12} /> : <ChevronRight size={12} />)}
                          {c.used} / {c.max_uses ?? '∞'}
                        </button>
                      </td>
                      <td className="p-3 font-mono">{c.per_user_limit}</td>
                      <td className="p-3 whitespace-nowrap">{c.expires_at ? fmtDate(c.expires_at) : 'No end date'}</td>
                      <td className="p-3">
                        <span className={`px-2 py-0.5 rounded text-[10px] font-bold whitespace-nowrap ${status.cls}`}>{status.label}</span>
                      </td>
                      <td className="p-3">
                        <div className="flex items-center justify-end gap-0.5">
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() =>
                              void run(
                                c,
                                () => couponService.update(c.id, { active: !c.active }),
                                c.active ? `${c.code} is now off.` : `${c.code} is now on.`
                              )
                            }
                            className="px-2 py-1 mr-1 rounded text-[10px] font-bold bg-[var(--bg-secondary)] border border-[var(--border-subtle)] hover:text-white disabled:opacity-40"
                          >
                            {c.active ? 'Turn off' : 'Turn on'}
                          </button>
                          <button type="button" className={iconBtn} title="Copy code" aria-label={`Copy code ${c.code}`} onClick={() => void copy(c.code, 'Code copied')}>
                            <Copy size={13} />
                          </button>
                          <button type="button" className={iconBtn} title="Copy signup link with this code" aria-label={`Copy signup link for ${c.code}`} onClick={() => void copy(shareLink(c.code), 'Signup link copied')}>
                            <Link2 size={13} />
                          </button>
                          <button type="button" className={iconBtn} title="Edit" aria-label={`Edit ${c.code}`} onClick={() => openEdit(c)}>
                            <Pencil size={13} />
                          </button>
                          {/* Used codes keep their history, so they can only be turned off */}
                          {!c.users.length && (
                            <button type="button" disabled={busy} className={iconBtn} title="Delete" aria-label={`Delete ${c.code}`} onClick={() => handleDelete(c)}>
                              <Trash2 size={13} className="text-rose-400" />
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                    {openId === c.id && (
                      <tr className="border-b border-[var(--border-subtle)] bg-[var(--bg-secondary)]">
                        <td colSpan={8} className="p-3">
                          <ul className="space-y-1 text-[11px] text-[var(--text-secondary)]">
                            {c.users.map((u, i) => (
                              <li key={i}>
                                <span className="text-[var(--text-primary)] font-semibold">{u.full_name || 'Member'}</span>{' '}
                                <span className="font-mono">{u.email}</span> · {fmtDate(u.created_at)}
                                {u.payment_status === 'created' && ' · payment waiting'}
                                {u.payment_status === 'captured' && ' · paid'}
                                {u.payment_status === 'failed' && ' · payment declined, not counted'}
                              </li>
                            ))}
                          </ul>
                          {c.used > c.users.length && (
                            <p className="mt-1 text-[10px] text-[var(--text-muted)]">Showing the latest {c.users.length}.</p>
                          )}
                        </td>
                      </tr>
                    )}
                  </Fragment>
                )
              })}
              {!visible.length && (
                <tr>
                  <td colSpan={8} className="p-6 text-center text-[var(--text-muted)]">
                    {coupons.length ? 'No code matches your search.' : 'No codes yet. Create one to share with your audience.'}
                  </td>
                </tr>
              )}
            </tbody>
          </StackTable>
        </div>
      )}
    </div>
  )
}
