-- ============================================================================
-- Zonal Edge - Self signup, UPI payment requests & one-tap approval
-- Run this ENTIRE file once in the Supabase SQL Editor. Safe to run again.
-- Requires: supabase_schema.sql, supabase_live_sync.sql, supabase_schema_oi.sql,
--           supabase_auth_launch_fix.sql (all already applied on the live project).
--
-- If you ever run this file again, run supabase_coupons.sql again after it.
--
--  1. payment_settings            your UPI ID, edited from the Billing page
--  2. payment-proofs bucket       private storage for payment screenshots
--  3. submit_payment_request()    the only way a customer can create a request;
--                                 the price comes from the plan, UTRs are unique
--  4. approve_payment_request()   records payment + starts plan + unlocks account
--  5. has_active_access()         premium data is readable by paying members only
-- ============================================================================

BEGIN;

-- 1) Payment details shown to customers ----------------------------------------
CREATE TABLE IF NOT EXISTS public.payment_settings (
  id          INTEGER PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  upi_id      TEXT NOT NULL DEFAULT '',
  payee_name  TEXT NOT NULL DEFAULT '',
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
-- First-run values only; later edits made on the Billing page are never overwritten.
INSERT INTO public.payment_settings (id, upi_id, payee_name)
VALUES (1, 'viknesh.vicky.984-1@okicici', 'Viknesh / Tamil Brush Up')
ON CONFLICT (id) DO NOTHING;

ALTER TABLE public.payment_settings ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Signed-in users can read payment settings" ON public.payment_settings;
CREATE POLICY "Signed-in users can read payment settings"
  ON public.payment_settings FOR SELECT TO authenticated USING (TRUE);

DROP POLICY IF EXISTS "Billing admins can manage payment settings" ON public.payment_settings;
CREATE POLICY "Billing admins can manage payment settings"
  ON public.payment_settings FOR ALL TO authenticated
  USING (public.is_billing_admin())
  WITH CHECK (public.is_billing_admin());

-- 2) Private bucket for payment screenshots --------------------------------------
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES ('payment-proofs', 'payment-proofs', FALSE, 5242880,
        ARRAY['image/jpeg', 'image/png', 'image/webp'])
ON CONFLICT (id) DO UPDATE SET
  public = FALSE,
  file_size_limit = EXCLUDED.file_size_limit,
  allowed_mime_types = EXCLUDED.allowed_mime_types;

-- Files are stored as <user id>/<random name>; nobody can write into another folder.
DROP POLICY IF EXISTS "Users can upload their own payment proof" ON storage.objects;
CREATE POLICY "Users can upload their own payment proof"
  ON storage.objects FOR INSERT TO authenticated
  WITH CHECK (bucket_id = 'payment-proofs' AND (storage.foldername(name))[1] = auth.uid()::text);

DROP POLICY IF EXISTS "Owner and billing admins can view payment proofs" ON storage.objects;
CREATE POLICY "Owner and billing admins can view payment proofs"
  ON storage.objects FOR SELECT TO authenticated
  USING (
    bucket_id = 'payment-proofs'
    AND ((storage.foldername(name))[1] = auth.uid()::text OR public.is_billing_admin())
  );

-- 3) Payment requests ---------------------------------------------------------------
ALTER TABLE public.payments ADD COLUMN IF NOT EXISTS utr TEXT;
ALTER TABLE public.payments ADD COLUMN IF NOT EXISTS proof_path TEXT;

-- One UTR can back only one live or accepted payment. Declined ones free it again.
CREATE UNIQUE INDEX IF NOT EXISTS uniq_payments_live_utr
  ON public.payments (utr)
  WHERE utr IS NOT NULL AND status IN ('created', 'captured');

-- Customers no longer insert rows directly (that let them choose the amount).
DROP POLICY IF EXISTS "Users can submit activation requests" ON public.payments;

CREATE OR REPLACE FUNCTION public.submit_payment_request(
  p_plan_slug  TEXT,
  p_utr        TEXT,
  p_proof_path TEXT DEFAULT NULL,
  p_note       TEXT DEFAULT NULL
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

  SELECT * INTO v_plan FROM public.subscription_plans WHERE slug = p_plan_slug AND active;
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

  BEGIN
    INSERT INTO public.payments (user_id, provider, amount, currency, status, utr, proof_path, metadata)
    VALUES (
      v_uid, 'manual', v_plan.price, v_plan.currency, 'created', v_utr, p_proof_path,
      JSONB_BUILD_OBJECT(
        'plan_id', v_plan.id,
        'plan_slug', v_plan.slug,
        'plan_name', v_plan.name,
        'method', 'UPI',
        'reference', v_utr,
        'note', NULLIF(LEFT(TRIM(COALESCE(p_note, '')), 500), ''),
        'requested_at', NOW()
      )
    )
    RETURNING id INTO v_id;
  EXCEPTION WHEN unique_violation THEN
    RAISE EXCEPTION 'This UTR number has already been used. Please check it and try again.';
  END;

  -- Alert every billing admin (bell icon + pop-up in the dashboard)
  INSERT INTO public.notifications (user_id, title, message, type, priority, action_url)
  SELECT p.id,
         'New payment to verify',
         COALESCE(v_profile.full_name, v_profile.email) || ' - ' || v_plan.name || ' - Rs ' ||
           v_plan.price::text || ' - UTR ' || v_utr,
         'payment', 'high', '/subscriptions'
  FROM public.profiles p
  WHERE p.role::text IN ('admin', 'super_admin') AND p.status::text = 'active';

  RETURN v_id;
END;
$fn$;

REVOKE ALL ON FUNCTION public.submit_payment_request(TEXT, TEXT, TEXT, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.submit_payment_request(TEXT, TEXT, TEXT, TEXT) TO authenticated;

-- 4) One-tap approval ------------------------------------------------------------------
-- All or nothing: payment captured, plan started (or stacked on the current one when
-- renewing early) and the account unlocked. Returns the new expiry date.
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

  SELECT GREATEST(NOW(), MAX(current_period_end)) INTO v_start
  FROM public.subscriptions
  WHERE user_id = v_pay.user_id AND status IN ('active', 'trialing');
  v_start := COALESCE(v_start, NOW());

  v_end := CASE v_plan.slug
    WHEN 'quarterly' THEN v_start + INTERVAL '3 months'
    WHEN 'annual'    THEN v_start + INTERVAL '12 months'
    WHEN 'monthly'   THEN v_start + INTERVAL '1 month'
  END;
  IF v_end IS NULL THEN
    RAISE EXCEPTION 'Plan "%" has no fixed length. Use "Edit & approve" instead.', v_plan.slug;
  END IF;

  UPDATE public.subscriptions
  SET status = 'expired', notes = 'Replaced by a newer plan'
  WHERE user_id = v_pay.user_id AND status IN ('active', 'trialing');

  INSERT INTO public.subscriptions
    (user_id, plan_id, status, provider, current_period_start, current_period_end, granted_by)
  VALUES (v_pay.user_id, v_plan.id, 'active', 'manual', v_start, v_end, v_admin)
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

REVOKE ALL ON FUNCTION public.approve_payment_request(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.approve_payment_request(UUID) TO authenticated;

-- 5) Only members with access can read premium data -----------------------------------------
-- Access = approved account AND (a running plan, OR never had a plan at all).
-- The second case keeps members you approved by hand without assigning a plan.
CREATE OR REPLACE FUNCTION public.has_active_access()
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $fn$
  SELECT public.is_admin() OR EXISTS (
    SELECT 1 FROM public.profiles p
    WHERE p.id = auth.uid()
      AND p.status::text = 'active'
      AND (
        EXISTS (
          SELECT 1 FROM public.subscriptions s
          WHERE s.user_id = p.id
            AND s.status IN ('active', 'trialing')
            AND (s.current_period_end IS NULL OR s.current_period_end > NOW())
        )
        OR NOT EXISTS (SELECT 1 FROM public.subscriptions s WHERE s.user_id = p.id)
      )
  );
$fn$;

DROP POLICY IF EXISTS "Anyone can read live state" ON public.live_state;
DROP POLICY IF EXISTS "Members can read live state" ON public.live_state;
CREATE POLICY "Members can read live state"
  ON public.live_state FOR SELECT USING (public.has_active_access());

DROP POLICY IF EXISTS "Anyone can view published free analyses" ON public.analyses;
DROP POLICY IF EXISTS "Members can view published analyses" ON public.analyses;
CREATE POLICY "Members can view published analyses"
  ON public.analyses FOR SELECT USING (status = 'published' AND public.has_active_access());

DROP POLICY IF EXISTS "Anyone can view zones for visible analyses" ON public.analysis_zones;
DROP POLICY IF EXISTS "Members can view zones" ON public.analysis_zones;
CREATE POLICY "Members can view zones"
  ON public.analysis_zones FOR SELECT USING (public.has_active_access());

DROP POLICY IF EXISTS "Anyone can view options data" ON public.options_data;
DROP POLICY IF EXISTS "Members can view options data" ON public.options_data;
CREATE POLICY "Members can view options data"
  ON public.options_data FOR SELECT USING (public.has_active_access());

DROP POLICY IF EXISTS "Anyone can view options history" ON public.options_change_history;
DROP POLICY IF EXISTS "Members can view options history" ON public.options_change_history;
CREATE POLICY "Members can view options history"
  ON public.options_change_history FOR SELECT USING (public.has_active_access());

-- 6) Public signup hardening ------------------------------------------------------------------
-- A new signup is always role 'user' + status 'pending' (the column defaults), even if
-- the request asks for another role. Staff roles are set by an admin afterwards.
CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $fn$
DECLARE
  v_email TEXT := LOWER(TRIM(COALESCE(NEW.email, '')));
  v_name  TEXT := COALESCE(
    NULLIF(TRIM(COALESCE(NEW.raw_user_meta_data->>'full_name', '')), ''),
    SPLIT_PART(v_email, '@', 1)
  );
  v_phone TEXT := NULLIF(TRIM(COALESCE(NEW.raw_user_meta_data->>'phone', '')), '');
BEGIN
  INSERT INTO public.profiles (id, email, full_name, display_name, phone)
  VALUES (NEW.id, COALESCE(NEW.email, v_email), v_name, v_name, v_phone)
  ON CONFLICT (id) DO UPDATE SET
    email = EXCLUDED.email,
    full_name = COALESCE(NULLIF(public.profiles.full_name, ''), EXCLUDED.full_name),
    phone = COALESCE(EXCLUDED.phone, public.profiles.phone),
    updated_at = NOW();

  IF v_email = 'stockenofficial@gmail.com' THEN
    UPDATE public.profiles SET role = 'super_admin', status = 'active' WHERE id = NEW.id;
  END IF;

  RETURN NEW;
EXCEPTION
  WHEN OTHERS THEN
    RETURN NEW; -- never block a signup; the app recreates a missing profile
END;
$fn$;

-- If a profile row is missing, its owner may only recreate it as a pending user.
DROP POLICY IF EXISTS "Users can insert their own profile" ON public.profiles;
CREATE POLICY "Users can insert their own profile"
  ON public.profiles FOR INSERT
  WITH CHECK (
    auth.uid() = id
    AND (
      (role = 'user' AND status = 'pending')
      OR LOWER(COALESCE(auth.jwt()->>'email', '')) = 'stockenofficial@gmail.com'
    )
  );

-- 7) Stream notifications so the admin's pop-up appears immediately -----------------------------
DO $$
BEGIN
  ALTER PUBLICATION supabase_realtime ADD TABLE public.notifications;
EXCEPTION
  WHEN duplicate_object THEN NULL;
  WHEN undefined_object THEN NULL;
END $$;

COMMIT;
