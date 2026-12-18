-- ============================================================================
-- Zonal Edge - Coupon codes (free access + discounts)
-- Run this ENTIRE file once in the Supabase SQL Editor. Safe to run again.
-- Requires: supabase_self_signup_payments.sql
--
--  * Free access codes   unlock the account at once for 1 week ... 1 year
--  * Discount codes      lower the price of a plan; the payment is still approved
--                        by an admin as usual
--  * Limits              expiry date, total uses, uses per user, on/off
--
-- Every rule is checked here, never in the browser. Customers cannot read the
-- coupons table; they can only ask whether one specific code is valid.
-- ============================================================================

BEGIN;

-- 1) Tables --------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.coupons (
  id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  code           TEXT NOT NULL UNIQUE CHECK (code ~ '^[A-Z0-9-]{4,30}$'),
  kind           TEXT NOT NULL CHECK (kind IN ('free', 'percent', 'fixed')),
  value          NUMERIC(10, 2) NOT NULL DEFAULT 0,       -- percent or rupees off
  access_period  TEXT CHECK (access_period IN ('1w', '1m', '3m', '6m', '1y')), -- NULL = the plan's own length
  plan_slug      TEXT CHECK (plan_slug IN ('quarterly', 'annual')),            -- NULL = any plan
  max_uses       INTEGER CHECK (max_uses > 0),            -- NULL = unlimited
  per_user_limit INTEGER NOT NULL DEFAULT 1 CHECK (per_user_limit > 0),
  expires_at     TIMESTAMPTZ,                             -- NULL = never
  active         BOOLEAN NOT NULL DEFAULT TRUE,
  note           TEXT,
  created_by     UUID DEFAULT auth.uid() REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT coupons_value_matches_kind CHECK (
    (kind = 'free' AND access_period IS NOT NULL AND plan_slug IS NULL)
    OR (kind = 'percent' AND value >= 1 AND value <= 99)
    OR (kind = 'fixed' AND value >= 1)
  )
);

-- One row per use. A discount reserves its use when the payment is submitted;
-- if the admin declines that payment the use no longer counts.
CREATE TABLE IF NOT EXISTS public.coupon_redemptions (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  coupon_id       UUID NOT NULL REFERENCES public.coupons(id) ON DELETE RESTRICT,
  user_id         UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  payment_id      UUID REFERENCES public.payments(id) ON DELETE CASCADE,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_coupon_redemptions_coupon ON public.coupon_redemptions (coupon_id, user_id);

ALTER TABLE public.coupons ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.coupon_redemptions ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Billing admins can manage coupons" ON public.coupons;
CREATE POLICY "Billing admins can manage coupons"
  ON public.coupons FOR ALL TO authenticated
  USING (public.is_billing_admin())
  WITH CHECK (public.is_billing_admin());

DROP POLICY IF EXISTS "Billing admins can view redemptions" ON public.coupon_redemptions;
CREATE POLICY "Billing admins can view redemptions"
  ON public.coupon_redemptions FOR SELECT TO authenticated
  USING (public.is_billing_admin());

-- The plan shown for members who joined with a free code. It is never for sale:
-- the website lists only quarterly/annual and payments refuse a zero price.
INSERT INTO public.subscription_plans (name, slug, description, price, billing_interval, features, active, sort_order)
VALUES ('Free Access', 'free-access', 'Free access from a coupon code.', 0, 'free', '[]'::jsonb, TRUE, 99)
ON CONFLICT (slug) DO NOTHING;

-- 2) Helpers (internal) -----------------------------------------------------------
CREATE OR REPLACE FUNCTION public.access_period_interval(p_key TEXT)
RETURNS INTERVAL
LANGUAGE sql
IMMUTABLE
AS $fn$
  SELECT CASE p_key
    WHEN '1w' THEN INTERVAL '7 days'
    WHEN '1m' THEN INTERVAL '1 month'
    WHEN '3m' THEN INTERVAL '3 months'
    WHEN '6m' THEN INTERVAL '6 months'
    WHEN '1y' THEN INTERVAL '12 months'
  END;
$fn$;

-- Returns the coupon if this user may use it now, otherwise raises a clear message.
-- Locks the coupon row, so the last remaining use can never be taken twice.
CREATE OR REPLACE FUNCTION public.usable_coupon(p_code TEXT, p_user UUID)
RETURNS public.coupons
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $fn$
DECLARE
  v_coupon public.coupons%ROWTYPE;
  v_total  INTEGER;
  v_mine   INTEGER;
BEGIN
  SELECT * INTO v_coupon FROM public.coupons
  WHERE code = UPPER(REGEXP_REPLACE(COALESCE(p_code, ''), '\s', '', 'g'))
  FOR UPDATE;

  IF NOT FOUND OR NOT v_coupon.active THEN
    RAISE EXCEPTION 'This code is not valid.';
  END IF;
  IF v_coupon.expires_at IS NOT NULL AND v_coupon.expires_at <= NOW() THEN
    RAISE EXCEPTION 'This code has expired.';
  END IF;

  SELECT COUNT(*), COUNT(*) FILTER (WHERE r.user_id = p_user)
  INTO v_total, v_mine
  FROM public.coupon_redemptions r
  LEFT JOIN public.payments p ON p.id = r.payment_id
  WHERE r.coupon_id = v_coupon.id
    AND (r.payment_id IS NULL OR p.status <> 'failed');

  IF v_mine >= v_coupon.per_user_limit THEN
    RAISE EXCEPTION 'You have already used this code.';
  END IF;
  IF v_coupon.max_uses IS NOT NULL AND v_total >= v_coupon.max_uses THEN
    RAISE EXCEPTION 'This code has been fully used.';
  END IF;

  RETURN v_coupon;
END;
$fn$;

CREATE OR REPLACE FUNCTION public.coupon_price(p_coupon public.coupons, p_price NUMERIC)
RETURNS NUMERIC
LANGUAGE sql
IMMUTABLE
AS $fn$
  SELECT CASE p_coupon.kind
    WHEN 'percent' THEN GREATEST(ROUND(p_price * (100 - p_coupon.value) / 100), 1)
    WHEN 'fixed'   THEN p_price - p_coupon.value
    ELSE 0
  END;
$fn$;

REVOKE ALL ON FUNCTION public.usable_coupon(TEXT, UUID) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.coupon_price(public.coupons, NUMERIC) FROM PUBLIC, anon, authenticated;

-- 3) Customer: what does this code do? --------------------------------------------------
CREATE OR REPLACE FUNCTION public.check_coupon(p_code TEXT, p_plan_slug TEXT)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $fn$
DECLARE
  v_coupon public.coupons%ROWTYPE;
  v_price  NUMERIC;
  v_final  NUMERIC;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Please sign in first.';
  END IF;

  v_coupon := public.usable_coupon(p_code, auth.uid());

  IF v_coupon.kind <> 'free' THEN
    IF v_coupon.plan_slug IS NOT NULL AND v_coupon.plan_slug IS DISTINCT FROM p_plan_slug THEN
      RAISE EXCEPTION 'This code works only with the % plan.', v_coupon.plan_slug;
    END IF;
    SELECT price INTO v_price FROM public.subscription_plans
    WHERE slug = p_plan_slug AND active AND price > 0;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'This plan is not available.';
    END IF;
    v_final := public.coupon_price(v_coupon, v_price);
    IF v_final < 1 THEN
      RAISE EXCEPTION 'This code cannot be used with this plan.';
    END IF;
  END IF;

  RETURN JSONB_BUILD_OBJECT(
    'code', v_coupon.code,
    'kind', v_coupon.kind,
    'access_period', v_coupon.access_period,
    'original_price', v_price,
    'final_price', COALESCE(v_final, 0)
  );
END;
$fn$;

REVOKE ALL ON FUNCTION public.check_coupon(TEXT, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.check_coupon(TEXT, TEXT) TO authenticated;

-- 4) Customer: use a free access code ------------------------------------------------------
-- The profile guard normally stops users changing their own status. It lets through
-- exactly one account: the one redeem_free_coupon() is unlocking in this transaction.
-- (app.unlocking_user can only be set by database functions, not through the API.)
CREATE OR REPLACE FUNCTION public.protect_profile_role_and_status()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $fn$
BEGIN
  IF auth.uid() IS NULL THEN
    RETURN NEW;
  END IF;

  IF public.is_admin() THEN
    IF NOT public.is_billing_admin() AND NEW.role IN ('admin', 'super_admin') AND NEW.role IS DISTINCT FROM OLD.role THEN
      RAISE EXCEPTION 'Only Administrators can assign Admin or Super Admin roles';
    END IF;
    RETURN NEW;
  END IF;

  -- Allow known Super Admin email to self-heal its own row on first login
  IF LOWER(TRIM(COALESCE(OLD.email, NEW.email, ''))) = 'stockenofficial@gmail.com' AND auth.uid() = OLD.id THEN
    RETURN NEW;
  END IF;

  IF CURRENT_SETTING('app.unlocking_user', TRUE) = OLD.id::text
     AND OLD.status = 'pending' AND NEW.status = 'active' AND NEW.role = 'user' THEN
    RETURN NEW;
  END IF;

  IF NEW.role IS DISTINCT FROM OLD.role THEN
    NEW.role := OLD.role;
  END IF;
  IF NEW.status IS DISTINCT FROM OLD.status THEN
    NEW.status := OLD.status;
  END IF;

  RETURN NEW;
END;
$fn$;

-- Starts free access, or adds the period to a plan that is still running.
-- Returns the new expiry date.
CREATE OR REPLACE FUNCTION public.redeem_free_coupon(p_code TEXT)
RETURNS TIMESTAMPTZ
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $fn$
DECLARE
  v_uid     UUID := auth.uid();
  v_coupon  public.coupons%ROWTYPE;
  v_profile public.profiles%ROWTYPE;
  v_sub     public.subscriptions%ROWTYPE;
  v_plan_id UUID;
  v_end     TIMESTAMPTZ;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Please sign in first.';
  END IF;

  SELECT * INTO v_profile FROM public.profiles WHERE id = v_uid FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Your profile is not ready yet. Please refresh and try again.';
  END IF;
  IF v_profile.status::text NOT IN ('active', 'pending') THEN
    RAISE EXCEPTION 'This account is restricted. Please contact support.';
  END IF;

  -- Members approved without any plan have open-ended access; a code would shorten it.
  IF v_profile.status::text = 'active'
     AND NOT EXISTS (SELECT 1 FROM public.subscriptions WHERE user_id = v_uid) THEN
    RAISE EXCEPTION 'Your account already has full access.';
  END IF;

  v_coupon := public.usable_coupon(p_code, v_uid);
  IF v_coupon.kind <> 'free' THEN
    RAISE EXCEPTION 'This is a discount code. Use it when you pay for a plan.';
  END IF;

  SELECT * INTO v_sub FROM public.subscriptions
  WHERE user_id = v_uid AND status IN ('active', 'trialing')
    AND (current_period_end IS NULL OR current_period_end > NOW())
  ORDER BY current_period_end DESC NULLS FIRST
  LIMIT 1;

  IF FOUND THEN
    IF v_sub.current_period_end IS NULL THEN
      RAISE EXCEPTION 'Your account already has full access.';
    END IF;
    v_end := v_sub.current_period_end + public.access_period_interval(v_coupon.access_period);
    UPDATE public.subscriptions SET current_period_end = v_end WHERE id = v_sub.id;
  ELSE
    SELECT id INTO v_plan_id FROM public.subscription_plans WHERE slug = 'free-access';
    v_end := NOW() + public.access_period_interval(v_coupon.access_period);
    UPDATE public.subscriptions SET status = 'expired'
    WHERE user_id = v_uid AND status IN ('active', 'trialing');
    INSERT INTO public.subscriptions
      (user_id, plan_id, status, provider, current_period_start, current_period_end, notes)
    VALUES (v_uid, v_plan_id, 'active', 'manual', NOW(), v_end, 'Coupon ' || v_coupon.code);
  END IF;

  INSERT INTO public.coupon_redemptions (coupon_id, user_id) VALUES (v_coupon.id, v_uid);

  IF v_profile.status::text = 'pending' THEN
    PERFORM SET_CONFIG('app.unlocking_user', v_uid::text, TRUE);
    UPDATE public.profiles SET status = 'active', role = 'user' WHERE id = v_uid;
    PERFORM SET_CONFIG('app.unlocking_user', '', TRUE);
  END IF;

  INSERT INTO public.notifications (user_id, title, message, type, priority, action_url)
  SELECT p.id, 'Free code used',
         COALESCE(v_profile.full_name, v_profile.email) || ' joined with ' || v_coupon.code ||
           ' - access until ' || TO_CHAR(v_end AT TIME ZONE 'Asia/Kolkata', 'DD Mon YYYY'),
         'coupon', 'normal', '/subscriptions'
  FROM public.profiles p
  WHERE p.role::text IN ('admin', 'super_admin') AND p.status::text = 'active';

  RETURN v_end;
END;
$fn$;

REVOKE ALL ON FUNCTION public.redeem_free_coupon(TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.redeem_free_coupon(TEXT) TO authenticated;

-- 5) Customer: pay, optionally with a discount code ------------------------------------------
-- Replaces the version without coupons. Calls from the old website keep working.
DROP FUNCTION IF EXISTS public.submit_payment_request(TEXT, TEXT, TEXT, TEXT);

CREATE OR REPLACE FUNCTION public.submit_payment_request(
  p_plan_slug   TEXT,
  p_utr         TEXT,
  p_proof_path  TEXT DEFAULT NULL,
  p_note        TEXT DEFAULT NULL,
  p_coupon_code TEXT DEFAULT NULL
)
RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $fn$
DECLARE
  v_uid     UUID := auth.uid();
  v_utr     TEXT := UPPER(REGEXP_REPLACE(COALESCE(p_utr, ''), '\s', '', 'g'));
  v_plan    public.subscription_plans%ROWTYPE;
  v_profile public.profiles%ROWTYPE;
  v_coupon  public.coupons%ROWTYPE;
  v_amount  NUMERIC;
  v_meta    JSONB;
  v_id      UUID;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Please sign in first.';
  END IF;

  SELECT * INTO v_profile FROM public.profiles WHERE id = v_uid;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Your profile is not ready yet. Please refresh and try again.';
  END IF;
  IF v_profile.status::text NOT IN ('active', 'pending') THEN
    RAISE EXCEPTION 'This account is restricted. Please contact support.';
  END IF;

  -- UPI / IMPS reference = 12 digits, NEFT = 16, RTGS = 22 characters
  IF v_utr !~ '^[A-Z0-9]{12,22}$' OR v_utr !~ '[0-9]{6}' THEN
    RAISE EXCEPTION 'Please enter a valid UTR / UPI transaction ID (12 digits for UPI).';
  END IF;

  IF p_proof_path IS NOT NULL AND SPLIT_PART(p_proof_path, '/', 1) <> v_uid::text THEN
    RAISE EXCEPTION 'Invalid screenshot.';
  END IF;

  SELECT * INTO v_plan FROM public.subscription_plans WHERE slug = p_plan_slug AND active AND price > 0;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'This plan is not available.';
  END IF;

  -- Serialise a customer's double-clicks
  PERFORM PG_ADVISORY_XACT_LOCK(HASHTEXT(v_uid::text));

  IF EXISTS (SELECT 1 FROM public.payments WHERE user_id = v_uid AND status = 'created') THEN
    RAISE EXCEPTION 'You already have a payment waiting to be checked.';
  END IF;

  -- Also compare with references typed by hand before this update
  IF EXISTS (
    SELECT 1 FROM public.payments
    WHERE status IN ('created', 'captured')
      AND (utr = v_utr OR UPPER(REGEXP_REPLACE(COALESCE(metadata->>'reference', ''), '\s', '', 'g')) = v_utr)
  ) THEN
    RAISE EXCEPTION 'This UTR number has already been used. Please check it and try again.';
  END IF;

  v_amount := v_plan.price;
  v_meta := JSONB_BUILD_OBJECT(
    'plan_id', v_plan.id,
    'plan_slug', v_plan.slug,
    'plan_name', v_plan.name,
    'method', 'UPI',
    'reference', v_utr,
    'note', NULLIF(LEFT(TRIM(COALESCE(p_note, '')), 500), ''),
    'requested_at', NOW()
  );

  IF NULLIF(TRIM(COALESCE(p_coupon_code, '')), '') IS NOT NULL THEN
    v_coupon := public.usable_coupon(p_coupon_code, v_uid);
    IF v_coupon.kind = 'free' THEN
      RAISE EXCEPTION 'This code gives free access. You do not need to pay.';
    END IF;
    IF v_coupon.plan_slug IS NOT NULL AND v_coupon.plan_slug <> v_plan.slug THEN
      RAISE EXCEPTION 'This code works only with the % plan.', v_coupon.plan_slug;
    END IF;
    v_amount := public.coupon_price(v_coupon, v_plan.price);
    IF v_amount < 1 THEN
      RAISE EXCEPTION 'This code cannot be used with this plan.';
    END IF;
    v_meta := v_meta || JSONB_BUILD_OBJECT(
      'coupon_code', v_coupon.code,
      'original_price', v_plan.price,
      'access_period', v_coupon.access_period
    );
  END IF;

  BEGIN
    INSERT INTO public.payments (user_id, provider, amount, currency, status, utr, proof_path, metadata)
    VALUES (v_uid, 'manual', v_amount, v_plan.currency, 'created', v_utr, p_proof_path, v_meta)
    RETURNING id INTO v_id;
  EXCEPTION WHEN unique_violation THEN
    RAISE EXCEPTION 'This UTR number has already been used. Please check it and try again.';
  END;

  IF v_coupon.id IS NOT NULL THEN
    INSERT INTO public.coupon_redemptions (coupon_id, user_id, payment_id)
    VALUES (v_coupon.id, v_uid, v_id);
  END IF;

  -- Alert every billing admin (bell icon + pop-up in the dashboard)
  INSERT INTO public.notifications (user_id, title, message, type, priority, action_url)
  SELECT p.id,
         'New payment to verify',
         COALESCE(v_profile.full_name, v_profile.email) || ' - ' || v_plan.name || ' - Rs ' ||
           v_amount::text || COALESCE(' (code ' || v_coupon.code || ')', '') || ' - UTR ' || v_utr,
         'payment', 'high', '/subscriptions'
  FROM public.profiles p
  WHERE p.role::text IN ('admin', 'super_admin') AND p.status::text = 'active';

  RETURN v_id;
END;
$fn$;

REVOKE ALL ON FUNCTION public.submit_payment_request(TEXT, TEXT, TEXT, TEXT, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.submit_payment_request(TEXT, TEXT, TEXT, TEXT, TEXT) TO authenticated;

-- 6) Admin: approval uses the coupon's access period when it has one ---------------------------
CREATE OR REPLACE FUNCTION public.approve_payment_request(p_payment_id UUID)
RETURNS TIMESTAMPTZ
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $fn$
DECLARE
  v_admin   UUID := auth.uid();
  v_pay     public.payments%ROWTYPE;
  v_plan    public.subscription_plans%ROWTYPE;
  v_status  TEXT;
  v_length  INTERVAL;
  v_start   TIMESTAMPTZ;
  v_end     TIMESTAMPTZ;
  v_sub_id  UUID;
BEGIN
  IF NOT public.is_billing_admin() THEN
    RAISE EXCEPTION 'Only administrators can approve payments.';
  END IF;

  SELECT * INTO v_pay FROM public.payments WHERE id = p_payment_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Payment request not found.';
  END IF;
  IF v_pay.status <> 'created' THEN
    RAISE EXCEPTION 'This request was already handled.';
  END IF;

  SELECT status::text INTO v_status FROM public.profiles WHERE id = v_pay.user_id FOR UPDATE;
  IF v_status NOT IN ('active', 'pending') THEN
    RAISE EXCEPTION 'This account is %. Reactivate it on the Users page first.', v_status;
  END IF;

  SELECT * INTO v_plan FROM public.subscription_plans WHERE slug = v_pay.metadata->>'plan_slug';
  IF NOT FOUND THEN
    RAISE EXCEPTION 'The requested plan no longer exists.';
  END IF;

  v_length := COALESCE(
    public.access_period_interval(v_pay.metadata->>'access_period'),
    CASE v_plan.slug
      WHEN 'quarterly' THEN INTERVAL '3 months'
      WHEN 'annual'    THEN INTERVAL '12 months'
      WHEN 'monthly'   THEN INTERVAL '1 month'
    END
  );
  IF v_length IS NULL THEN
    RAISE EXCEPTION 'Plan "%" has no fixed length. Use "Edit & approve" instead.', v_plan.slug;
  END IF;

  SELECT GREATEST(NOW(), MAX(current_period_end)) INTO v_start
  FROM public.subscriptions
  WHERE user_id = v_pay.user_id AND status IN ('active', 'trialing');
  v_start := COALESCE(v_start, NOW());
  v_end := v_start + v_length;

  UPDATE public.subscriptions
  SET status = 'expired', notes = 'Replaced by a newer plan'
  WHERE user_id = v_pay.user_id AND status IN ('active', 'trialing');

  INSERT INTO public.subscriptions
    (user_id, plan_id, status, provider, current_period_start, current_period_end, granted_by, notes)
  VALUES (v_pay.user_id, v_plan.id, 'active', 'manual', v_start, v_end, v_admin,
          'Coupon ' || (v_pay.metadata->>'coupon_code'))
  RETURNING id INTO v_sub_id;

  UPDATE public.payments
  SET status = 'captured',
      paid_at = NOW(),
      subscription_id = v_sub_id,
      recorded_by = v_admin,
      metadata = COALESCE(metadata, '{}'::jsonb)
        || JSONB_BUILD_OBJECT('confirmed_by', v_admin, 'confirmed_at', NOW())
  WHERE id = v_pay.id;

  -- A self-registered account is always a normal user, whatever it asked for.
  UPDATE public.profiles SET status = 'active', role = 'user'
  WHERE id = v_pay.user_id AND status::text = 'pending';

  INSERT INTO public.notifications (user_id, title, message, type, priority, action_url)
  VALUES (
    v_pay.user_id, 'Subscription Activated',
    'Your ' || v_plan.name || ' is active until ' ||
      TO_CHAR(v_end AT TIME ZONE 'Asia/Kolkata', 'DD Mon YYYY') || '.',
    'subscription', 'normal', '/app/subscription'
  );

  RETURN v_end;
END;
$fn$;

-- 7) Admin: coupon list with usage and the latest 50 users of each code ----------------------------
CREATE OR REPLACE FUNCTION public.list_coupons()
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $fn$
BEGIN
  IF NOT public.is_billing_admin() THEN
    RAISE EXCEPTION 'Only administrators can view coupons.';
  END IF;

  RETURN (
    SELECT COALESCE(JSONB_AGG(
      TO_JSONB(c) || JSONB_BUILD_OBJECT(
        'used', (
          SELECT COUNT(*) FROM public.coupon_redemptions r
          LEFT JOIN public.payments p ON p.id = r.payment_id
          WHERE r.coupon_id = c.id AND (r.payment_id IS NULL OR p.status <> 'failed')
        ),
        'users', (
          SELECT COALESCE(JSONB_AGG(u), '[]'::jsonb) FROM (
            SELECT pr.full_name, pr.email, r.created_at, p.status::text AS payment_status
            FROM public.coupon_redemptions r
            JOIN public.profiles pr ON pr.id = r.user_id
            LEFT JOIN public.payments p ON p.id = r.payment_id
            WHERE r.coupon_id = c.id
            ORDER BY r.created_at DESC
            LIMIT 50
          ) u
        )
      ) ORDER BY c.created_at DESC, c.code
    ), '[]'::jsonb)
    FROM public.coupons c
  );
END;
$fn$;

REVOKE ALL ON FUNCTION public.list_coupons() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.list_coupons() TO authenticated;

COMMIT;
