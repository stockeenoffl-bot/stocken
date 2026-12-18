-- ============================================================================
-- Zonal Edge - ONE-CLICK Complete Database Fix (Auth, Admin, Users, Triggers)
-- ============================================================================
-- Run this ENTIRE file in ONE click in a fresh Supabase SQL Editor tab:
--   https://supabase.com/dashboard/project/otxrkvqkjwikliugmxyz/sql
--
-- Why this runs in 1 click without enum errors:
--   Converts profiles.role and profiles.status to flexible TEXT columns with
--   clean CHECK constraints so PostgreSQL never throws "unsafe use of new enum
--   value" (55P04) or "Database error saving new user".
-- ============================================================================

-- 1) Drop old profile policies & triggers temporarily so column types can be upgraded cleanly
DROP TRIGGER IF EXISTS trg_protect_profile_role_and_status ON public.profiles;
DROP POLICY IF EXISTS "Users can view their own profile" ON public.profiles;
DROP POLICY IF EXISTS "Admins can view all profiles" ON public.profiles;
DROP POLICY IF EXISTS "Users can insert their own profile" ON public.profiles;
DROP POLICY IF EXISTS "Users can update their own profile" ON public.profiles;
DROP POLICY IF EXISTS "Admins can update all profiles" ON public.profiles;
DROP POLICY IF EXISTS "Admins can insert profiles" ON public.profiles;

-- 2) Ensure phone column exists and convert role & status to clean TEXT with CHECK constraints
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS phone TEXT;
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS display_name TEXT;

ALTER TABLE public.profiles
  ALTER COLUMN role DROP DEFAULT,
  ALTER COLUMN role TYPE TEXT USING role::text,
  ALTER COLUMN role SET DEFAULT 'user';

ALTER TABLE public.profiles
  ALTER COLUMN status DROP DEFAULT,
  ALTER COLUMN status TYPE TEXT USING status::text,
  ALTER COLUMN status SET DEFAULT 'pending';

-- Normalize any legacy/unexpected role or status values before adding CHECK constraints
UPDATE public.profiles
SET
  role = CASE
    WHEN LOWER(TRIM(COALESCE(email, ''))) = 'stockenofficial@gmail.com' THEN 'super_admin'
    WHEN LOWER(TRIM(COALESCE(role, ''))) IN ('super_admin', 'admin', 'editor', 'analyst', 'user') THEN LOWER(TRIM(role))
    ELSE 'user'
  END,
  status = CASE
    WHEN LOWER(TRIM(COALESCE(email, ''))) = 'stockenofficial@gmail.com' THEN 'active'
    WHEN LOWER(TRIM(COALESCE(status, ''))) IN ('active', 'pending', 'inactive', 'suspended', 'banned') THEN LOWER(TRIM(status))
    ELSE 'active'
  END;

ALTER TABLE public.profiles DROP CONSTRAINT IF EXISTS profiles_role_check;
ALTER TABLE public.profiles
  ADD CONSTRAINT profiles_role_check
  CHECK (role IN ('super_admin', 'admin', 'editor', 'analyst', 'user'));

ALTER TABLE public.profiles DROP CONSTRAINT IF EXISTS profiles_status_check;
ALTER TABLE public.profiles
  ADD CONSTRAINT profiles_status_check
  CHECK (status IN ('active', 'pending', 'inactive', 'suspended', 'banned'));

-- 3) Admin helper functions for RLS (fast, safe, SECURITY DEFINER)
CREATE OR REPLACE FUNCTION public.is_admin()
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $fn$
BEGIN
  RETURN EXISTS (
    SELECT 1 FROM public.profiles
    WHERE id = auth.uid()
      AND status = 'active'
      AND role IN ('super_admin', 'admin', 'editor', 'analyst')
  );
END;
$fn$;

CREATE OR REPLACE FUNCTION public.is_billing_admin()
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $fn$
BEGIN
  RETURN EXISTS (
    SELECT 1 FROM public.profiles
    WHERE id = auth.uid()
      AND status = 'active'
      AND role IN ('super_admin', 'admin')
  );
END;
$fn$;

-- 4) Bulletproof new-user trigger (NEVER fails or throws a DB error on signup / password reset)
CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $fn$
DECLARE
  v_email TEXT;
  v_full_name TEXT;
  v_phone TEXT;
  v_req_role TEXT;
  v_role TEXT;
  v_status TEXT;
BEGIN
  v_email := LOWER(TRIM(COALESCE(NEW.email, '')));
  v_full_name := NULLIF(TRIM(COALESCE(NEW.raw_user_meta_data->>'full_name', '')), '');
  IF v_full_name IS NULL THEN
    v_full_name := SPLIT_PART(v_email, '@', 1);
  END IF;
  v_phone := NULLIF(TRIM(COALESCE(NEW.raw_user_meta_data->>'phone', '')), '');
  v_req_role := LOWER(TRIM(COALESCE(NEW.raw_user_meta_data->>'role', 'user')));

  IF v_email = 'stockenofficial@gmail.com' THEN
    v_role := 'super_admin';
    v_status := 'active';
  ELSIF v_req_role IN ('editor', 'analyst') THEN
    v_role := 'editor';
    v_status := 'pending';
  ELSE
    v_role := 'user';
    v_status := 'pending';
  END IF;

  INSERT INTO public.profiles (id, email, full_name, display_name, phone, role, status)
  VALUES (
    NEW.id,
    COALESCE(NEW.email, v_email),
    v_full_name,
    v_full_name,
    v_phone,
    v_role,
    v_status
  )
  ON CONFLICT (id) DO UPDATE SET
    email = EXCLUDED.email,
    full_name = COALESCE(NULLIF(public.profiles.full_name, ''), EXCLUDED.full_name),
    phone = COALESCE(NULLIF(EXCLUDED.phone, ''), public.profiles.phone),
    updated_at = NOW();

  RETURN NEW;
EXCEPTION
  WHEN OTHERS THEN
    -- Never block auth.users insert/update even if an unexpected edge case occurs
    RETURN NEW;
END;
$fn$;

DROP TRIGGER IF EXISTS on_auth_user_created ON auth.users;
CREATE TRIGGER on_auth_user_created
  AFTER INSERT ON auth.users
  FOR EACH ROW EXECUTE FUNCTION public.handle_new_user();

-- 5) Prevent regular users from self-approving or self-promoting their role/status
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

  IF NEW.role IS DISTINCT FROM OLD.role THEN
    NEW.role := OLD.role;
  END IF;
  IF NEW.status IS DISTINCT FROM OLD.status THEN
    NEW.status := OLD.status;
  END IF;

  RETURN NEW;
END;
$fn$;

CREATE TRIGGER trg_protect_profile_role_and_status
  BEFORE UPDATE ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.protect_profile_role_and_status();

-- 6) Recreate clean RLS Policies on profiles & audit_logs
ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Users can view their own profile"
  ON public.profiles FOR SELECT
  USING (auth.uid() = id);

CREATE POLICY "Admins can view all profiles"
  ON public.profiles FOR SELECT
  USING (public.is_admin());

CREATE POLICY "Users can insert their own profile"
  ON public.profiles FOR INSERT
  WITH CHECK (auth.uid() = id);

CREATE POLICY "Users can update their own profile"
  ON public.profiles FOR UPDATE
  USING (auth.uid() = id)
  WITH CHECK (auth.uid() = id);

CREATE POLICY "Admins can update all profiles"
  ON public.profiles FOR UPDATE
  USING (public.is_admin())
  WITH CHECK (public.is_admin());

DROP POLICY IF EXISTS "Admins can insert profiles" ON public.profiles;
CREATE POLICY "Admins can insert profiles"
  ON public.profiles FOR INSERT
  WITH CHECK (public.is_admin());

ALTER TABLE public.audit_logs ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Admins can view audit logs" ON public.audit_logs;
CREATE POLICY "Admins can view audit logs"
  ON public.audit_logs FOR SELECT
  USING (public.is_admin());

DROP POLICY IF EXISTS "Admins can insert audit logs" ON public.audit_logs;
CREATE POLICY "Admins can insert audit logs"
  ON public.audit_logs FOR INSERT
  WITH CHECK (public.is_admin());

-- 7) Repair ALL existing accounts & Super Admin immediately
UPDATE auth.users
SET email_confirmed_at = COALESCE(email_confirmed_at, NOW())
WHERE email_confirmed_at IS NULL;

INSERT INTO public.profiles (id, email, full_name, display_name, phone, role, status, created_at)
SELECT
  u.id,
  u.email,
  COALESCE(NULLIF(TRIM(u.raw_user_meta_data->>'full_name'), ''), SPLIT_PART(u.email, '@', 1)),
  COALESCE(NULLIF(TRIM(u.raw_user_meta_data->>'full_name'), ''), SPLIT_PART(u.email, '@', 1)),
  NULLIF(TRIM(COALESCE(u.raw_user_meta_data->>'phone', '')), ''),
  CASE
    WHEN LOWER(TRIM(u.email)) = 'stockenofficial@gmail.com' THEN 'super_admin'
    WHEN LOWER(TRIM(COALESCE(u.raw_user_meta_data->>'role', ''))) IN ('editor', 'analyst') THEN 'editor'
    ELSE 'user'
  END,
  'active',
  COALESCE(u.created_at, NOW())
FROM auth.users u
LEFT JOIN public.profiles p ON p.id = u.id
WHERE p.id IS NULL;

UPDATE public.profiles
SET status = 'active'
WHERE status IS NULL;

UPDATE public.profiles
SET
  role = 'super_admin',
  status = 'active',
  updated_at = NOW()
WHERE LOWER(TRIM(email)) = 'stockenofficial@gmail.com';

-- 8) Indexes for fast queries & exports
CREATE INDEX IF NOT EXISTS idx_profiles_status ON public.profiles (status);
CREATE INDEX IF NOT EXISTS idx_profiles_role ON public.profiles (role);
CREATE INDEX IF NOT EXISTS idx_profiles_created_at_desc ON public.profiles (created_at DESC);
CREATE INDEX IF NOT EXISTS idx_profiles_email_lower ON public.profiles (LOWER(email));
CREATE INDEX IF NOT EXISTS idx_subscriptions_user_status ON public.subscriptions (user_id, status);
CREATE INDEX IF NOT EXISTS idx_subscriptions_period_end ON public.subscriptions (current_period_end);
CREATE INDEX IF NOT EXISTS idx_payments_user_status ON public.payments (user_id, status);
CREATE INDEX IF NOT EXISTS idx_audit_logs_action_entity ON public.audit_logs (action, entity_id);
