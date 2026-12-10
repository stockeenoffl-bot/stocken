-- ============================================================================
-- Zonal Edge - MANUAL Subscription Administration
-- Run ONCE in the Supabase SQL Editor (https://supabase.com/dashboard/project/_/sql)
--
-- Payments on Zonal Edge are collected MANUALLY (UPI / bank transfer / cash).
-- There is NO Stripe / Razorpay integration. The site admin:
--   1. Receives the payment from a subscriber outside the app
--   2. Opens "Subscription & Billing" in the admin dashboard
--   3. Grants / extends the subscriber's plan manually
--
-- This script makes that possible:
--   * is_billing_admin()      - only admin / super_admin may manage billing
--   * New columns            - who granted a subscription / recorded a payment
--   * RLS policies           - admins can write subscriptions & payments,
--                              subscribers can submit "I have paid" requests
--   * cancel_my_subscription()      - safe self-service cancellation
--   * expire_overdue_subscriptions() - auto-marks lapsed plans as expired
-- ============================================================================

-- 0) Admin checks -------------------------------------------------------------
-- Broad admin check (matches supabase_live_sync.sql behaviour)
CREATE OR REPLACE FUNCTION public.is_admin()
RETURNS BOOLEAN AS $$
BEGIN
  RETURN EXISTS (
    SELECT 1 FROM public.profiles
    WHERE id = auth.uid() AND role::text IN ('admin', 'super_admin', 'analyst')
  );
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

-- Strict billing check: only real admins may touch subscriptions/payments
CREATE OR REPLACE FUNCTION public.is_billing_admin()
RETURNS BOOLEAN AS $$
BEGIN
  RETURN EXISTS (
    SELECT 1 FROM public.profiles
    WHERE id = auth.uid() AND role::text IN ('admin', 'super_admin')
  );
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

-- 1) New tracking columns ------------------------------------------------------
ALTER TABLE public.subscriptions
  ADD COLUMN IF NOT EXISTS granted_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS notes TEXT;

ALTER TABLE public.payments
  ADD COLUMN IF NOT EXISTS recorded_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL;

-- Manual collection is the norm now (keep the column, change the default)
ALTER TABLE public.subscriptions ALTER COLUMN provider SET DEFAULT 'manual';
ALTER TABLE public.payments ALTER COLUMN provider SET DEFAULT 'manual';

-- 2) RLS policies ---------------------------------------------------------------

-- Subscriptions: billing admins can create / update / delete rows
DROP POLICY IF EXISTS "Billing admins can manage subscriptions" ON public.subscriptions;
CREATE POLICY "Billing admins can manage subscriptions"
  ON public.subscriptions FOR ALL
  USING (public.is_billing_admin())
  WITH CHECK (public.is_billing_admin());

-- Payments: billing admins can create / update / delete rows
DROP POLICY IF EXISTS "Billing admins can manage payments" ON public.payments;
CREATE POLICY "Billing admins can manage payments"
  ON public.payments FOR ALL
  USING (public.is_billing_admin())
  WITH CHECK (public.is_billing_admin());

-- Payments: a signed-in subscriber may submit their own "I have paid"
-- activation request - but ONLY as a pending 'created' manual request.
-- They can never mark anything as captured / refund themselves.
DROP POLICY IF EXISTS "Users can submit activation requests" ON public.payments;
CREATE POLICY "Users can submit activation requests"
  ON public.payments FOR INSERT
  WITH CHECK (
    auth.uid() = user_id
    AND provider = 'manual'
    AND status = 'created'::public.payment_status
  );

-- 3) Safe self-service cancellation ---------------------------------------------
-- Only ever sets the cancel flags - a subscriber can never touch the
-- period dates, plan, or status of their own subscription.
CREATE OR REPLACE FUNCTION public.cancel_my_subscription(sub_id UUID)
RETURNS BOOLEAN AS $$
DECLARE
  owner UUID;
BEGIN
  SELECT user_id INTO owner FROM public.subscriptions WHERE id = sub_id;
  IF owner IS NULL OR owner <> auth.uid() THEN
    RETURN FALSE;
  END IF;

  UPDATE public.subscriptions
  SET cancel_at_period_end = TRUE,
      cancelled_at = NOW()
  WHERE id = sub_id
    AND user_id = auth.uid();

  RETURN TRUE;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

-- 4) Auto-expiry sweep -----------------------------------------------------------
-- Marks any active/trialing subscription whose period end has passed.
-- Called by the admin "Subscription & Billing" page when it loads.
CREATE OR REPLACE FUNCTION public.expire_overdue_subscriptions()
RETURNS INTEGER AS $$
DECLARE
  affected INTEGER := 0;
BEGIN
  IF NOT public.is_billing_admin() THEN
    RAISE EXCEPTION 'Not authorized to run expiry sweep';
  END IF;

  UPDATE public.subscriptions s
  SET status = CASE
        WHEN s.cancel_at_period_end THEN 'cancelled'::public.subscription_status
        ELSE 'expired'::public.subscription_status
      END
  WHERE s.status IN ('active', 'trialing')
    AND s.current_period_end IS NOT NULL
    AND s.current_period_end < NOW();

  GET DIAGNOSTICS affected = ROW_COUNT;
  RETURN affected;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

-- 5) Current plan lineup (manual payments - no gateway) ---------------------------
-- Only Quarterly (₹1,499 / 3 months) and Annual (₹4,999 / 12 months) are sold.
-- The Free Trial and Monthly plans are deactivated; old subscription rows keep
-- their history and simply expire naturally.
UPDATE public.subscription_plans
SET active = FALSE
WHERE slug NOT IN ('quarterly', 'annual');

INSERT INTO public.subscription_plans (
  name, slug, description, price, currency, billing_interval, features, active, sort_order
)
VALUES
  (
    'Quarterly Subscription',
    'quarterly',
    '3 months of uninterrupted market structure analysis with priority level updates.',
    1499, 'INR', '3 months',
    '["Multiple market zones", "Liquidation levels", "Invalidation levels", "Detailed market analysis", "Open Interest (OI) data", "3 continuous months of full access"]'::jsonb,
    TRUE, 1
  ),
  (
    'Annual Subscription',
    'annual',
    'Full year of deep algorithmic market structure analysis and institutional orderflow.',
    4999, 'INR', '12 months',
    '["Multiple market zones", "Liquidation levels", "Invalidation levels", "Detailed market analysis", "Open Interest (OI) data", "12 continuous months of maximum-value access"]'::jsonb,
    TRUE, 2
  )
ON CONFLICT (slug) DO UPDATE SET
  name = EXCLUDED.name,
  description = EXCLUDED.description,
  price = EXCLUDED.price,
  currency = EXCLUDED.currency,
  billing_interval = EXCLUDED.billing_interval,
  features = EXCLUDED.features,
  active = EXCLUDED.active,
  sort_order = EXCLUDED.sort_order;

-- Done. After running this:
--   * Admin -> Subscription & Billing  : grant / extend / revoke any user's plan
--   * Subscriber -> My Subscription     : sees live status, expiry, requests activation
--   * Plans sold                       : Quarterly ₹1,499 and Annual ₹4,999 only
