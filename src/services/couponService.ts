// Coupon codes. All rules (limits, expiry, price) are enforced in supabase_coupons.sql.
import { supabase } from '@/lib/supabase'
import { broadcastSyncService } from '@/services/broadcastSyncService'

const SELECTED_COUPON_KEY = 'zonal_edge_selected_coupon'

/** Fired after a free code changes the member's plan, so open pages can update. */
export const PLAN_CHANGED_EVENT = 'zonal_edge_plan_changed'

export type CouponKind = 'free' | 'percent' | 'fixed'
export type AccessPeriod = '1w' | '1m' | '3m' | '6m' | '1y'

export const ACCESS_PERIODS: { key: AccessPeriod; label: string }[] = [
  { key: '1w', label: '1 week' },
  { key: '1m', label: '1 month' },
  { key: '3m', label: '3 months' },
  { key: '6m', label: '6 months' },
  { key: '1y', label: '1 year' },
]

export const periodLabel = (key?: string | null) => ACCESS_PERIODS.find((p) => p.key === key)?.label || ''

export interface CouponInput {
  kind: CouponKind
  value: number
  access_period: AccessPeriod | null
  plan_slug: 'quarterly' | 'annual' | null
  max_uses: number | null
  per_user_limit: number
  expires_at: string | null
  note: string | null
}

export interface Coupon extends CouponInput {
  id: string
  code: string
  active: boolean
  created_at: string
  used: number
  /** Latest 50 people who used the code. payment_status is null for free codes. */
  users: { full_name: string | null; email: string; created_at: string; payment_status: string | null }[]
}

export interface CouponCheck {
  code: string
  kind: CouponKind
  access_period: AccessPeriod | null
  original_price: number | null
  final_price: number
}

export const normaliseCode = (code: string) => code.replace(/\s/g, '').toUpperCase()

/** A code from a shared link (/register?code=...), kept until the payment step. */
export const selectedCoupon = {
  get: () => localStorage.getItem(SELECTED_COUPON_KEY) || '',
  set: (code: string) => localStorage.setItem(SELECTED_COUPON_KEY, normaliseCode(code)),
  clear: () => localStorage.removeItem(SELECTED_COUPON_KEY),
}

/** Easy to read out loud: no 0/O or 1/I. */
export function randomCode(length = 8): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'
  return Array.from(crypto.getRandomValues(new Uint8Array(length)), (b) => chars[b % chars.length]).join('')
}

export const couponService = {
  // ------------------------------------------------------------------ customer
  async check(code: string, planSlug: string): Promise<CouponCheck> {
    const { data, error } = await supabase.rpc('check_coupon', { p_code: code, p_plan_slug: planSlug })
    if (error) throw new Error(error.message)
    return data as CouponCheck
  },

  /** Starts (or extends) access right away. Returns the expiry date. */
  async redeemFree(code: string): Promise<string> {
    const { data, error } = await supabase.rpc('redeem_free_coupon', { p_code: code })
    if (error) throw new Error(error.message)
    selectedCoupon.clear()
    window.dispatchEvent(new Event(PLAN_CHANGED_EVENT))
    void broadcastSyncService.refresh()
    return data as string
  },

  // --------------------------------------------------------------------- admin
  async list(): Promise<Coupon[]> {
    const { data, error } = await supabase.rpc('list_coupons')
    if (error) throw new Error(error.message)
    return (data as Coupon[]) || []
  },

  async create(codes: string[], input: CouponInput): Promise<void> {
    const { error } = await supabase.from('coupons').insert(codes.map((code) => ({ code, ...input })))
    if (error?.code === '23505') throw new Error('This code already exists. Choose another name.')
    if (error) throw new Error(error.message)
  },

  async update(id: string, changes: Partial<CouponInput & { active: boolean }>): Promise<void> {
    const { data, error } = await supabase.from('coupons').update(changes).eq('id', id).select('id')
    if (error) throw new Error(error.message)
    if (!data?.length) throw new Error('Could not save the coupon.')
  },

  /** Only unused codes can be deleted; used ones keep their history. */
  async remove(id: string): Promise<void> {
    const { error } = await supabase.from('coupons').delete().eq('id', id)
    if (error) throw new Error(error.message)
  },
}
