import { supabase } from '@/lib/supabase'
import { addDays, addMonths } from 'date-fns'

export interface SubscriptionPlan {
  id: string
  name: string
  slug: string
  description: string
  price: number
  currency: string
  billing_interval: string
  features: string[]
  active: boolean
  sort_order: number
}

export const COMPLIANCE_PLANS: SubscriptionPlan[] = [
  {
    id: 'plan_quarterly_1499',
    name: 'Quarterly Subscription',
    slug: 'quarterly',
    description: '3 months of uninterrupted market structure analysis with priority level updates.',
    price: 1499,
    currency: 'INR',
    billing_interval: '3 months',
    features: [
      'Multiple market zones',
      'Liquidation levels',
      'Invalidation levels',
      'Detailed market analysis',
      'Open Interest (OI) data',
      '3 continuous months of full access',
    ],
    active: true,
    sort_order: 1,
  },
  {
    id: 'plan_annual_4999',
    name: 'Annual Subscription',
    slug: 'annual',
    description: 'Full year of deep algorithmic market structure analysis and institutional orderflow.',
    price: 4999,
    currency: 'INR',
    billing_interval: '12 months',
    features: [
      'Multiple market zones',
      'Liquidation levels',
      'Invalidation levels',
      'Detailed market analysis',
      'Open Interest (OI) data',
      '12 continuous months of maximum-value access',
    ],
    active: true,
    sort_order: 2,
  },
]

/** Only these plan slugs are offered (kept in sync with the public Terms page). */
export const SANCTIONED_PLAN_SLUGS = ['quarterly', 'annual']

export const MS_DAY = 24 * 60 * 60 * 1000

/** How a subscriber's subscription currently stands (computed from dates, not just DB status).
 *  'none' = the user has never been granted any plan. */
export type EffectiveStatus = 'active' | 'trialing' | 'cancelling' | 'expired' | 'cancelled' | 'none'

export interface MySubscription {
  id: string
  user_id: string
  status: string
  effective_status: EffectiveStatus
  plan_id: string | null
  plan_name: string
  plan_slug: string
  price: number
  currency: string
  billing_interval: string
  current_period_start: string
  current_period_end: string
  days_remaining: number
  cancel_at_period_end: boolean
  is_implicit_trial: boolean
  is_paid: boolean
  has_no_plan: boolean
  notes: string | null
}

export interface AdminSubscriber {
  user_id: string
  full_name: string
  email: string
  phone: string
  role: string
  status: string
  created_at: string
  subscription: {
    id: string
    plan_id: string
    plan_name: string
    plan_slug: string
    price: number
    status: string
    effective_status: EffectiveStatus
    current_period_start: string
    current_period_end: string
    days_remaining: number
    notes: string | null
  } | null
}

/** Manual payment info shown to subscribers (no gateway - the team collects payment
 *  directly via WhatsApp, shares their own UPI / bank details there, and the admin
 *  then activates the plan manually after verifying the money arrived). */
export const MANUAL_PAYMENT = {
  contactEmail: 'support@zonaledge.com',
  whatsappUrl: 'https://wa.me/916383606125',
  whatsappLabel: 'Chat with us on WhatsApp',
}

/** Period length for a plan slug, or for a coupon's access period when it has one. */
export function computePeriodEnd(planSlug: string, from: Date, accessPeriod?: string | null): Date {
  switch (accessPeriod) {
    case '1w':
      return addDays(from, 7)
    case '1m':
      return addMonths(from, 1)
    case '3m':
      return addMonths(from, 3)
    case '6m':
      return addMonths(from, 6)
    case '1y':
      return addMonths(from, 12)
  }
  switch (planSlug) {
    case 'free-trial':
      return addDays(from, 7)
    case 'monthly':
      return addMonths(from, 1)
    case 'quarterly':
      return addMonths(from, 3)
    case 'annual':
      return addMonths(from, 12)
    default:
      return addMonths(from, 1)
  }
}

function daysUntil(dateIso: string): number {
  return Math.max(0, Math.ceil((new Date(dateIso).getTime() - Date.now()) / MS_DAY))
}

/** Derive the real status: an "active" row whose period ended must read as expired. */
export function computeEffectiveStatus(sub: {
  status: string
  cancel_at_period_end: boolean
  current_period_end: string | null
}): EffectiveStatus {
  const now = Date.now()
  const end = sub.current_period_end ? new Date(sub.current_period_end).getTime() : null

  if (sub.status === 'active' || sub.status === 'trialing') {
    if (end !== null && end < now) {
      return sub.cancel_at_period_end ? 'cancelled' : 'expired'
    }
    if (sub.cancel_at_period_end) return 'cancelling'
    return sub.status === 'trialing' ? 'trialing' : 'active'
  }
  if (sub.status === 'cancelled') return 'cancelled'
  return 'expired'
}

async function getAdminId(): Promise<string | null> {
  const {
    data: { user },
  } = await supabase.auth.getUser()
  return user?.id ?? null
}

/** Notify a subscriber that their plan changed (best-effort, never blocks the grant). */
async function notifyUser(userId: string, title: string, message: string) {
  try {
    await supabase.from('notifications').insert({
      user_id: userId,
      title,
      message,
      type: 'subscription',
      priority: 'normal',
      action_url: '/app/subscription',
    })
  } catch {
    /* notification is cosmetic - ignore failures */
  }
}

const fmtDate = (d: Date) =>
  d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' })

/** Extract a readable message from an unknown thrown value. */
export function errMsg(e: unknown): string {
  if (e && typeof e === 'object' && 'message' in e) {
    const m = (e as { message?: unknown }).message
    if (m) return String(m)
  }
  return String(e)
}

/** A row of the `payments` table (manual payment / activation request). */
export interface PaymentRow {
  id: string
  user_id: string
  provider: string
  amount: number | string
  currency: string
  status: string
  subscription_id: string | null
  recorded_by?: string | null
  /** Private screenshot in the payment-proofs bucket. */
  proof_path?: string | null
  paid_at: string | null
  created_at: string
  metadata: {
    plan_id?: string
    plan_slug?: string
    plan_name?: string
    method?: string
    reference?: string | null
    note?: string | null
    requested_at?: string
    confirmed_by?: string
    rejected_at?: string
    rejection_reason?: string
    coupon_code?: string
    original_price?: number
    /** Set when the coupon replaces the plan's own length, e.g. '6m'. */
    access_period?: string | null
  } | null
  profiles?: PaymentCustomer | null
}

export interface PaymentCustomer {
  full_name: string | null
  email: string | null
  phone: string | null
}

/** Internal shape of a subscriptions row joined with its plan. */
interface SubRow {
  id: string
  user_id: string
  plan_id: string
  status: string
  current_period_start: string | null
  current_period_end: string | null
  cancel_at_period_end: boolean
  notes?: string | null
  subscription_plans?: {
    name?: string
    slug?: string
    price?: number | string
    currency?: string
    billing_interval?: string
  } | null
}

export interface GrantOptions {
  userId: string
  planSlug: string
  /** "today" starts a fresh period now; "extend" starts after the current expiry. */
  startMode?: 'today' | 'extend'
  /** Amount actually received. Defaults to the plan price. */
  amount?: number
  /** UPI / Bank Transfer / Cash / Other */
  method?: string
  /** UTR / transaction reference from the payer. */
  reference?: string
  notes?: string
  /** When confirming a subscriber's "I have paid" request, mark that row captured. */
  paymentRowId?: string
  /** From the coupon on that request; replaces the plan's own length. */
  accessPeriod?: string | null
}

export const subscriptionService = {
  // ---------------------------------------------------------------------------
  // PLANS
  // ---------------------------------------------------------------------------

  async getPlans(): Promise<SubscriptionPlan[]> {
    try {
      const { data, error } = await supabase
        .from('subscription_plans')
        .select('*')
        .eq('active', true)
        .in('slug', SANCTIONED_PLAN_SLUGS)
        .order('sort_order', { ascending: true })

      if (!error && data && data.length > 0) {
        return (data as SubscriptionPlan[]).map((p) => ({ ...p, price: Number(p.price) }))
      }
      // Return standard compliance products
      return COMPLIANCE_PLANS
    } catch {
      return COMPLIANCE_PLANS
    }
  },

  // ---------------------------------------------------------------------------
  // CLIENT (subscriber) SIDE
  // ---------------------------------------------------------------------------

  async getMySubscription(): Promise<MySubscription | null> {
    const {
      data: { user },
    } = await supabase.auth.getUser()
    if (!user) return null

    try {
      const { data: subs } = await supabase
        .from('subscriptions')
        .select('*, subscription_plans(*)')
        .eq('user_id', user.id)
        .order('created_at', { ascending: false })
        .limit(10)

      if (subs && subs.length > 0) {
        const now = Date.now()
        const rows = subs as SubRow[]
        // Prefer the newest still-running subscription, else the newest row
        const running = rows.find(
          (s) =>
            (s.status === 'active' || s.status === 'trialing') &&
            (!s.current_period_end || new Date(s.current_period_end).getTime() > now)
        )
        const row = running || rows[0]
        const plan = row.subscription_plans || {}
        const effective = computeEffectiveStatus(row)

        return {
          id: row.id,
          user_id: row.user_id,
          status: row.status,
          effective_status: effective,
          plan_id: row.plan_id,
          plan_name: plan.name || 'Subscription Plan',
          plan_slug: plan.slug || '',
          price: Number(plan.price ?? 0),
          currency: plan.currency || 'INR',
          billing_interval: plan.billing_interval || '',
          current_period_start: row.current_period_start || user.created_at,
          current_period_end: row.current_period_end || user.created_at,
          days_remaining: row.current_period_end ? daysUntil(row.current_period_end) : 0,
          cancel_at_period_end: Boolean(row.cancel_at_period_end),
          is_implicit_trial: false,
          is_paid: Number(plan.price ?? 0) > 0,
          has_no_plan: false,
          notes: row.notes ?? null,
        }
      }
    } catch (e) {
      console.warn('Subscription fetch fallback:', e)
    }

    // No subscription has ever been granted - the user needs to contact the
    // team (WhatsApp) and pay manually; an admin then activates their plan.
    return {
      id: `sub_none_${user.id.slice(0, 8)}`,
      user_id: user.id,
      status: 'none',
      effective_status: 'none',
      plan_id: null,
      plan_name: 'No Active Plan',
      plan_slug: '',
      price: 0,
      currency: 'INR',
      billing_interval: '',
      current_period_start: user.created_at || new Date().toISOString(),
      current_period_end: user.created_at || new Date().toISOString(),
      days_remaining: 0,
      cancel_at_period_end: false,
      is_implicit_trial: false,
      is_paid: false,
      has_no_plan: true,
      notes: null,
    }
  },

  /** The subscriber's own activation requests ("I have paid" submissions). */
  async getMyActivationRequests() {
    try {
      const { data, error } = await supabase
        .from('payments')
        .select('*')
        .eq('user_id', (await supabase.auth.getUser()).data.user?.id)
        .order('created_at', { ascending: false })
        .limit(10)

      if (error) throw error
      return data || []
    } catch {
      return []
    }
  },

  // ---------------------------------------------------------------------------
  // ADMIN SIDE (manual management - no payment gateway)
  // ---------------------------------------------------------------------------

  /** Marks any lapsed active/trialing subscription as expired (called on admin page load). */
  async expireOverdueSubscriptions(): Promise<number> {
    try {
      const { data, error } = await supabase.rpc('expire_overdue_subscriptions')
      if (!error) return Number(data ?? 0)
    } catch {
      /* migration not applied yet - ignore */
    }
    return 0
  },

  /** Every user with their current subscription state, for the admin table.
   *  Fetches profiles and subscriptions in two unambiguous queries so PostgREST
   *  never throws PGRST201 ("more than one relationship between profiles and subscriptions"). */
  async getAllSubscribers(): Promise<AdminSubscriber[]> {
    await this.expireOverdueSubscriptions()

    const { data: profileRows, error: profError } = await supabase
      .from('profiles')
      .select('id, email, full_name, phone, role, status, created_at')
      .order('created_at', { ascending: false })
      .limit(1000)

    if (profError) throw profError
    const profiles = (profileRows || []) as Array<{
      id: string
      email: string
      full_name: string | null
      phone?: string | null
      role: string
      status: string
      created_at: string
    }>

    if (profiles.length === 0) return []

    const userIds = profiles.map((p) => p.id)
    const { data: subRows } = await supabase
      .from('subscriptions')
      .select('*, subscription_plans(*)')
      .in('user_id', userIds)
      .order('created_at', { ascending: false })

    const subsByUser = new Map<string, SubRow[]>()
    for (const s of (subRows || []) as SubRow[]) {
      const list = subsByUser.get(s.user_id) || []
      list.push(s)
      subsByUser.set(s.user_id, list)
    }

    return profiles.map((p) => {
      const subs = subsByUser.get(p.id) || []
      const running = subs
        .filter((s) => s.status === 'active' || s.status === 'trialing')
        .sort(
          (a, b) =>
            new Date(b.current_period_end || 0).getTime() - new Date(a.current_period_end || 0).getTime()
        )
      const row = running[0] || subs[0] || null

      return {
        user_id: p.id,
        full_name: p.full_name || p.email?.split('@')[0] || 'Trader',
        email: p.email,
        phone: p.phone || '',
        role: p.role || 'user',
        status: p.status || 'active',
        created_at: p.created_at,
        subscription: row
          ? {
              id: row.id,
              plan_id: row.plan_id,
              plan_name: row.subscription_plans?.name || 'Subscription Plan',
              plan_slug: row.subscription_plans?.slug || '',
              price: Number(row.subscription_plans?.price ?? 0),
              status: row.status,
              effective_status: computeEffectiveStatus(row),
              current_period_start: row.current_period_start || '',
              current_period_end: row.current_period_end || '',
              days_remaining: row.current_period_end ? daysUntil(row.current_period_end) : 0,
              notes: row.notes ?? null,
            }
          : null,
      } as AdminSubscriber
    })
  },

  /**
   * Grant (or replace) a subscriber's plan after receiving payment manually.
   * - Retires any previous active subscription
   * - Creates a fresh subscription row with the correct period for the plan
   * - Records a captured manual payment
   * - Notifies the subscriber
   */
  async grantSubscription(opts: GrantOptions) {
    const adminId = await getAdminId()
    const startMode = opts.startMode || 'today'

    // Resolve the real plan row from the database (needs a valid UUID for the FK)
    const { data: plan, error: planError } = await supabase
      .from('subscription_plans')
      .select('*')
      .eq('slug', opts.planSlug)
      .maybeSingle()

    if (planError || !plan) {
      throw new Error(
        'Subscription plans are not configured in the database yet. Run update_compliance_plans.sql in the Supabase SQL editor first.'
      )
    }

    // Find the user's current running subscription (to extend from, or retire)
    const { data: currentSubs } = await supabase
      .from('subscriptions')
      .select('*')
      .eq('user_id', opts.userId)
      .in('status', ['active', 'trialing'])

    let currentEnd: Date | null = null
    for (const s of currentSubs || []) {
      const end = s.current_period_end ? new Date(s.current_period_end) : null
      if (end && end > (currentEnd || new Date(0))) currentEnd = end
    }

    const now = new Date()
    const start = startMode === 'extend' && currentEnd && currentEnd > now ? currentEnd : now
    const end = computePeriodEnd(opts.planSlug, start, opts.accessPeriod)
    const status = opts.planSlug === 'free-trial' ? 'trialing' : 'active'

    // Retire the previous running subscription (history is kept, status moves on)
    if (currentSubs && currentSubs.length > 0) {
      await supabase
        .from('subscriptions')
        .update({ status: 'expired', notes: opts.notes || 'Replaced by a newer plan grant' })
        .eq('user_id', opts.userId)
        .in('status', ['active', 'trialing'])
    }

    // Create the new subscription period
    const { data: newSub, error: subError } = await supabase
      .from('subscriptions')
      .insert({
        user_id: opts.userId,
        plan_id: plan.id,
        status,
        provider: 'manual',
        current_period_start: start.toISOString(),
        current_period_end: end.toISOString(),
        cancel_at_period_end: false,
        cancelled_at: null,
        granted_by: adminId,
        notes: opts.notes || null,
      })
      .select()
      .single()

    if (subError) throw new Error(subError.message)

    // Record the manual payment
    if (opts.paymentRowId) {
      // Confirming the subscriber's own "I have paid" request - keep their original note/refs
      const { data: existing } = await supabase
        .from('payments')
        .select('metadata')
        .eq('id', opts.paymentRowId)
        .single()

      const { error: payError } = await supabase
        .from('payments')
        .update({
          amount: opts.amount ?? plan.price,
          status: 'captured',
          paid_at: new Date().toISOString(),
          subscription_id: newSub.id,
          recorded_by: adminId,
          metadata: {
            ...((existing as { metadata?: PaymentRow['metadata'] } | null)?.metadata || {}),
            method: opts.method || 'UPI',
            reference: opts.reference || null,
            plan_name: plan.name,
            confirmed_by: adminId,
            confirmed_at: new Date().toISOString(),
          },
        })
        .eq('id', opts.paymentRowId)
      if (payError) throw new Error(payError.message)
    } else if (Number(plan.price) > 0) {
      // Direct grant from the admin panel
      const { error: payError } = await supabase.from('payments').insert({
        user_id: opts.userId,
        subscription_id: newSub.id,
        provider: 'manual',
        amount: opts.amount ?? plan.price,
        currency: plan.currency || 'INR',
        status: 'captured',
        paid_at: new Date().toISOString(),
        recorded_by: adminId,
        metadata: {
          method: opts.method || 'UPI',
          reference: opts.reference || null,
          plan_name: plan.name,
          granted_by: adminId,
        },
      })
      if (payError) throw new Error(payError.message)
    }

    // A granted plan also unlocks an account still waiting for approval
    const { error: unlockError } = await supabase
      .from('profiles')
      .update({ status: 'active' })
      .eq('id', opts.userId)
      .eq('status', 'pending')
    if (unlockError) throw new Error(unlockError.message)

    await notifyUser(
      opts.userId,
      status === 'trialing' ? 'Free Trial Activated' : 'Subscription Activated',
      `Your ${plan.name} is now active until ${fmtDate(end)}. Enjoy the full Zonal Edge analysis suite.`
    )

    return newSub
  },

  /** Quick top-up: add days on top of the current running subscription. */
  async extendSubscription(userId: string, days: number) {
    const { data: subs } = await supabase
      .from('subscriptions')
      .select('*')
      .eq('user_id', userId)
      .in('status', ['active', 'trialing'])

    if (!subs || subs.length === 0) {
      throw new Error('This user has no active subscription to extend. Grant a plan instead.')
    }

    const target = subs.reduce((a, b) =>
      new Date(b.current_period_end || 0) > new Date(a.current_period_end || 0) ? b : a
    )

    const currentEnd = target.current_period_end ? new Date(target.current_period_end) : new Date()
    const base = currentEnd > new Date() ? currentEnd : new Date()
    const newEnd = new Date(base.getTime() + days * MS_DAY)

    const { error } = await supabase
      .from('subscriptions')
      .update({ current_period_end: newEnd.toISOString() })
      .eq('id', target.id)

    if (error) throw new Error(error.message)
    await notifyUser(
      userId,
      'Subscription Extended',
      `Your subscription has been extended by ${days} day${days > 1 ? 's' : ''}. New expiry: ${fmtDate(newEnd)}.`
    )
    return newEnd
  },

  /** Immediately cut a subscriber's access. */
  async revokeSubscription(subscriptionId: string) {
    const { error } = await supabase
      .from('subscriptions')
      .update({
        status: 'cancelled',
        cancel_at_period_end: false,
        cancelled_at: new Date().toISOString(),
        notes: 'Revoked by administrator',
      })
      .eq('id', subscriptionId)

    if (error) throw new Error(error.message)
    return true
  },

  /** Decline a subscriber's "I have paid" request (payment could not be verified). */
  async rejectPaymentRequest(paymentId: string, reason: string) {
    const adminId = await getAdminId()
    const { data: row } = await supabase.from('payments').select('*').eq('id', paymentId).single()

    const { error } = await supabase
      .from('payments')
      .update({
        status: 'failed',
        recorded_by: adminId,
        metadata: {
          ...(row?.metadata || {}),
          rejected_at: new Date().toISOString(),
          rejection_reason: reason || 'Payment could not be verified',
        },
      })
      .eq('id', paymentId)

    if (error) throw new Error(error.message)

    if (row?.user_id) {
      await notifyUser(
        row.user_id,
        'Activation Request Declined',
        `We could not verify the payment for ${row.metadata?.plan_name || 'your plan'}. ${
          reason ? `Reason: ${reason}. ` : ''
        }Please contact support@zonaledge.com.`
      )
    }
    return true
  },

  /** Payment records for the admin. Pass a status to filter ('created' = pending requests).
   *  Joins profiles separately to avoid ambiguous FK relationship (user_id vs recorded_by). */
  async getAdminPayments(status?: string): Promise<PaymentRow[]> {
    try {
      let query = supabase
        .from('payments')
        .select('*')
        .order('created_at', { ascending: false })
        .limit(200)

      if (status) query = query.eq('status', status)

      const { data: payments, error } = await query
      if (error) throw error
      const rows = (payments || []) as PaymentRow[]
      if (rows.length === 0) return []

      const userIds = Array.from(new Set(rows.map((r) => r.user_id).filter(Boolean)))
      const { data: profs } = await supabase
        .from('profiles')
        .select('id, full_name, email, phone')
        .in('id', userIds)

      const profMap = new Map<string, PaymentCustomer>()
      for (const p of (profs || []) as Array<PaymentCustomer & { id: string }>) {
        profMap.set(p.id, { full_name: p.full_name, email: p.email, phone: p.phone })
      }

      return rows.map((r) => ({
        ...r,
        profiles: profMap.get(r.user_id) || null,
      }))
    } catch {
      return []
    }
  },
}
