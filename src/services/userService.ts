import { createClient } from '@supabase/supabase-js'
import { supabase } from '@/lib/supabase'
import {
  subscriptionService,
  computeEffectiveStatus,
  MS_DAY,
  type EffectiveStatus,
} from '@/services/subscriptionService'

export interface PaginatedUserRow {
  id: string
  full_name: string
  email: string
  role: string
  status: string
  created_at: string
  plan_name: string
  plan_slug: string
  plan_status: EffectiveStatus
  plan_expires: string
  plan_days: number
}

export interface UserCounts {
  total: number
  pending: number
  active: number
  suspended: number
  paid: number
}

export interface PaginatedUsersParams {
  page?: number
  pageSize?: number
  search?: string
  role?: string
  status?: string
}

export interface PaginatedUsersResult {
  users: PaginatedUserRow[]
  totalCount: number
  page: number
  pageSize: number
  totalPages: number
}

interface RawSubRow {
  id: string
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
  } | null
}

interface RawProfileRow {
  id: string
  email: string
  full_name: string | null
  role: string | null
  status: string | null
  created_at: string
  subscriptions?: RawSubRow[] | null
}

function formatProfileRow(p: RawProfileRow): PaginatedUserRow {
  const subs = p.subscriptions || []
  const running = subs
    .filter((s) => s.status === 'active' || s.status === 'trialing')
    .sort(
      (a, b) =>
        new Date(b.current_period_end || 0).getTime() -
        new Date(a.current_period_end || 0).getTime()
    )
  const row = running[0] || subs[0] || null
  const planEnd = row?.current_period_end || ''
  const planDays = planEnd
    ? Math.max(0, Math.ceil((new Date(planEnd).getTime() - Date.now()) / MS_DAY))
    : 0

  return {
    id: p.id,
    full_name: p.full_name || p.email?.split('@')[0] || 'Trader',
    email: p.email,
    role: p.role || 'user',
    status: p.status || 'pending',
    created_at: p.created_at,
    plan_name: row?.subscription_plans?.name || 'No Plan',
    plan_slug: row?.subscription_plans?.slug || 'none',
    plan_status: row ? computeEffectiveStatus(row) : 'none',
    plan_expires: planEnd,
    plan_days: planDays,
  }
}

export const userService = {
  async getDashboardStats() {
    const [totalRes, proRes, pendingRes] = await Promise.all([
      supabase.from('profiles').select('*', { count: 'exact', head: true }),
      supabase.from('subscriptions').select('*', { count: 'exact', head: true }).eq('status', 'active'),
      supabase.from('profiles').select('*', { count: 'exact', head: true }).eq('status', 'pending'),
    ])

    return {
      totalUsers: totalRes.count || 0,
      proUsers: proRes.count || 0,
      pendingUsers: pendingRes.count || 0,
    }
  },

  async getUserCounts(): Promise<UserCounts> {
    const [totalRes, pendingRes, activeRes, suspendedRes, paidRes] = await Promise.all([
      supabase.from('profiles').select('*', { count: 'exact', head: true }),
      supabase.from('profiles').select('*', { count: 'exact', head: true }).eq('status', 'pending'),
      supabase.from('profiles').select('*', { count: 'exact', head: true }).eq('status', 'active'),
      supabase
        .from('profiles')
        .select('*', { count: 'exact', head: true })
        .in('status', ['suspended', 'banned', 'inactive']),
      supabase.from('subscriptions').select('*', { count: 'exact', head: true }).eq('status', 'active'),
    ])

    return {
      total: totalRes.count || 0,
      pending: pendingRes.count || 0,
      active: activeRes.count || 0,
      suspended: suspendedRes.count || 0,
      paid: paidRes.count || 0,
    }
  },

  /**
   * Server-side paginated, searchable, filterable user directory.
   * Scales smoothly to thousands of users without loading the entire table into memory.
   */
  async getUsersPaginated(params: PaginatedUsersParams = {}): Promise<PaginatedUsersResult> {
    const page = Math.max(1, params.page || 1)
    const pageSize = Math.min(100, Math.max(5, params.pageSize || 25))
    const from = (page - 1) * pageSize
    const to = from + pageSize - 1

    let query = supabase
      .from('profiles')
      .select(
        'id, email, full_name, role, status, created_at, subscriptions(id, plan_id, status, current_period_start, current_period_end, cancel_at_period_end, notes, subscription_plans(name, slug, price))',
        { count: 'exact' }
      )
      .order('created_at', { ascending: false })

    const q = (params.search || '').trim()
    if (q) {
      // Escape commas/parens for PostgREST .or() syntax safety
      const safe = q.replace(/[,()]/g, '')
      if (safe) {
        query = query.or(`full_name.ilike.%${safe}%,email.ilike.%${safe}%`)
      }
    }

    if (params.role && params.role !== 'all') {
      if (params.role === 'admin') {
        query = query.in('role', ['admin', 'super_admin'])
      } else if (params.role === 'editor') {
        query = query.in('role', ['editor', 'analyst'])
      } else {
        query = query.eq('role', params.role)
      }
    }

    if (params.status && params.status !== 'all') {
      if (params.status === 'suspended') {
        query = query.in('status', ['suspended', 'banned', 'inactive'])
      } else {
        query = query.eq('status', params.status)
      }
    }

    const { data, count, error } = await query.range(from, to)
    if (error) throw error

    const totalCount = count || 0
    const users = ((data || []) as RawProfileRow[]).map(formatProfileRow)

    return {
      users,
      totalCount,
      page,
      pageSize,
      totalPages: Math.max(1, Math.ceil(totalCount / pageSize)),
    }
  },

  async getAllUsers() {
    const { data, error } = await supabase
      .from('profiles')
      .select('*, subscriptions(*, subscription_plans(*))')
      .order('created_at', { ascending: false })
      .limit(100)

    if (error) throw error
    return data
  },

  async updateUserStatus(userId: string, status: string) {
    const { data, error } = await supabase
      .from('profiles')
      .update({ status })
      .eq('id', userId)
      .select('id, status')
      .single()

    if (error) throw error
    return data
  },

  async approveUser(userId: string) {
    const updated = await this.updateUserStatus(userId, 'active')
    // Best-effort welcome notification
    try {
      await supabase.from('notifications').insert({
        user_id: userId,
        title: 'Account Access Approved',
        message: 'Welcome to Zonal Edge! Your account has been approved by an administrator.',
        type: 'account',
        priority: 'normal',
        action_url: '/app',
      })
    } catch {
      // Non-blocking notification
    }
    return updated
  },

  async updateUserRole(userId: string, role: string) {
    const { data, error } = await supabase
      .from('profiles')
      .update({ role })
      .eq('id', userId)
      .select('id, role')
      .single()

    if (error) throw error
    return data
  },

  /**
   * Manually assign a plan to a user (admin action - payment was collected offline).
   */
  async updateUserPlan(userId: string, planSlug: string) {
    await subscriptionService.grantSubscription({
      userId,
      planSlug,
      startMode: 'today',
      method: 'Manual',
      notes: 'Plan assigned from User Management page',
    })
  },

  /**
   * Create a real member account from the Admin portal without signing out the active admin.
   */
  async createMemberAccount(opts: {
    fullName: string
    email: string
    password: string
    role: 'user' | 'editor' | 'admin'
    autoApprove: boolean
    planSlug?: string
  }) {
    const supabaseUrl = import.meta.env.VITE_SUPABASE_URL as string
    const supabaseAnonKey = import.meta.env.VITE_SUPABASE_ANON_KEY as string
    if (!supabaseUrl || !supabaseAnonKey) {
      throw new Error('Supabase configuration is missing.')
    }

    // Isolated client with persistSession: false so the current admin session stays intact
    const tempClient = createClient(supabaseUrl, supabaseAnonKey, {
      auth: {
        persistSession: false,
        autoRefreshToken: false,
        detectSessionInUrl: false,
      },
    })

    const cleanEmail = opts.email.trim().toLowerCase()
    const cleanName = opts.fullName.trim()

    const { data, error } = await tempClient.auth.signUp({
      email: cleanEmail,
      password: opts.password,
      options: {
        data: {
          full_name: cleanName,
          role: opts.role,
        },
      },
    })

    if (error) throw new Error(error.message)
    if (!data.user || (Array.isArray(data.user.identities) && data.user.identities.length === 0)) {
      throw new Error('An account with this email already exists.')
    }

    const newUserId = data.user.id

    // Update profile role & approval status using the authenticated admin client
    const { error: profileErr } = await supabase
      .from('profiles')
      .update({
        full_name: cleanName,
        display_name: cleanName,
        role: opts.role,
        status: opts.autoApprove ? 'active' : 'pending',
      })
      .eq('id', newUserId)

    if (profileErr) {
      // Fallback upsert if trigger hasn't inserted yet
      await supabase.from('profiles').upsert(
        {
          id: newUserId,
          email: cleanEmail,
          full_name: cleanName,
          display_name: cleanName,
          role: opts.role,
          status: opts.autoApprove ? 'active' : 'pending',
        },
        { onConflict: 'id' }
      )
    }

    if (opts.planSlug && opts.planSlug !== 'none') {
      await this.updateUserPlan(newUserId, opts.planSlug)
    }

    return newUserId
  },
}
