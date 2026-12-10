import { supabase } from '@/lib/supabase'
import { subscriptionService } from '@/services/subscriptionService'

export const userService = {
  async getDashboardStats() {
    // In a real app, you would use an RPC call or edge function to aggregate these securely
    const { count: totalUsers } = await supabase
      .from('profiles')
      .select('*', { count: 'exact', head: true })

    // Paid, running subscriptions (trials are stored as 'trialing' so this counts real paid users)
    const { count: proUsers } = await supabase
      .from('subscriptions')
      .select('*', { count: 'exact', head: true })
      .eq('status', 'active')

    return {
      totalUsers: totalUsers || 0,
      proUsers: proUsers || 0,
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

    if (error) throw error
    return data
  },

  /**
   * Manually assign a plan to a user (admin action - payment was collected offline).
   * Periods are exact per plan: Free Trial 7 days, Monthly 1 month, Quarterly 3 months, Annual 12 months.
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
}
