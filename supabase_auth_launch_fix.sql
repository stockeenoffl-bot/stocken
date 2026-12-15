-- ============================================================================
-- Zonal Edge - Production Auth, Super Admin, Approval Workflow & Scaling Fix
-- ============================================================================
-- Run this ONCE in your Supabase SQL Editor:
--   https://supabase.com/dashboard/project/otxrkvqkjwikliugmxyz/sql
--
-- What this script fixes:
--   1. Adds missing enum values ('super_admin', 'editor', 'analyst') to user_role
--      and ('pending', 'active', 'inactive', 'suspended', 'banned') to user_status.
--   2. Fixes existing/previous accounts that couldn't log in:
--      - Confirms any stuck unconfirmed auth.users emails
--      - Backfills missing public.profiles rows for existing auth.users as 'active'
--      - Ensures Stockenofficial@gmail.com (case-insensitive) is 'super_admin' & 'active'
--   3. Updates handle_new_user() trigger so NEW signups start as 'pending'
--      (requiring Admin approval before login) while Super Admin is always 'active'.
--   4. Hardens RLS policies (adds INSERT policy, prevents users from self-approving
--      or self-promoting their role/status, allows editors & admins properly).
--   5. Adds production indexes for fast paginated user & subscription queries.
-- ============================================================================

-- 1) Ensure enum values exist (safe to re-run) --------------------------------
ALTER TYPE public.user_role ADD VALUE IF NOT EXISTS 'super_admin';
ALTER TYPE public.user_role ADD VALUE IF NOT EXISTS 'admin';
ALTER TYPE public.user_role ADD VALUE IF NOT EXISTS 'editor';
ALTER TYPE public.user_role ADD VALUE IF NOT EXISTS 'analyst';
ALTER TYPE public.user_role ADD VALUE IF NOT EXISTS 'user';

ALTER TYPE public.user_status ADD VALUE IF NOT EXISTS 'pending';
ALTER TYPE public.user_status ADD VALUE IF NOT EXISTS 'active';
ALTER TYPE public.user_status ADD VALUE IF NOT EXISTS 'inactive';
ALTER TYPE public.user_status ADD VALUE IF NOT EXISTS 'suspended';
ALTER TYPE public.user_status ADD VALUE IF NOT EXISTS 'banned';

-- Commit enum changes before using them in DML (Supabase SQL Editor runs as a script;
-- if you see "unsafe use of new value", run section 1 first, then sections 2-7).

-- 2) Ensure default status for NEW profiles is 'pending' ----------------------
ALTER TABLE public.profiles
  ALTER COLUMN status SET DEFAULT 'pending'::public.user_status;

-- 3) Fix helper functions for RLS ---------------------------------------------
CREATE OR REPLACE FUNCTION public.is_admin()
RETURNS BOOLEAN AS $$
BEGIN
  RETURN EXISTS (
    SELECT 1 FROM public.profiles
    WHERE id = auth.uid()
      AND status::text = 'active'
      AND role::text IN ('super_admin', 'admin', 'editor', 'analyst')
  );
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

CREATE OR REPLACE FUNCTION public.is_billing_admin()
RETURNS BOOLEAN AS $$
BEGIN
  RETURN EXISTS (
    SELECT 1 FROM public.profiles
    WHERE id = auth.uid()
      AND status::text = 'active'
      AND role::text IN ('super_admin', 'admin')
  );
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

-- 4) Fix handle_new_user() trigger for all new signups ------------------------
CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS trigger AS $$
DECLARE
  v_email TEXT;
  v_full_name TEXT;
  v_req_role TEXT;
  v_role public.user_role;
  v_status public.user_status;
BEGIN
  v_email := LOWER(TRIM(COALESCE(NEW.email, '')));
  v_full_name := NULLIF(TRIM(COALESCE(NEW.raw_user_meta_data->>'full_name', '')), '');
  IF v_full_name IS NULL THEN
    v_full_name := SPLIT_PART(v_email, '@', 1);
  END IF;

  v_req_role := LOWER(TRIM(COALESCE(NEW.raw_user_meta_data->>'role', 'user')));

  IF v_email = 'stockenofficial@gmail.com' THEN
    v_role := 'super_admin'::public.user_role;
    v_status := 'active'::public.user_status;
  ELSIF v_req_role IN ('editor', 'analyst') THEN
    v_role := 'editor'::public.user_role;
    v_status := 'pending'::public.user_status;
  ELSE
    v_role := 'user'::public.user_role;
    v_status := 'pending'::public.user_status;
  END IF;

  INSERT INTO public.profiles (id, email, full_name, display_name, role, status)
  VALUES (
    NEW.id,
    COALESCE(NEW.email, v_email),
    v_full_name,
    v_full_name,
    v_role,
    v_status
  )
  ON CONFLICT (id) DO UPDATE SET
    email = EXCLUDED.email,
    full_name = COALESCE(NULLIF(public.profiles.full_name, ''), EXCLUDED.full_name),
    updated_at = NOW();

  RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

DROP TRIGGER IF EXISTS on_auth_user_created ON auth.users;
CREATE TRIGGER on_auth_user_created
  AFTER INSERT ON auth.users
  FOR EACH ROW EXECUTE FUNCTION public.handle_new_user();

-- 5) Prevent non-admin users from self-approving or self-promoting ------------
CREATE OR REPLACE FUNCTION public.protect_profile_role_and_status()
RETURNS trigger AS $$
BEGIN
  -- Allow service_role / SQL Editor / security definer functions (auth.uid() IS NULL)
  IF auth.uid() IS NULL THEN
    RETURN NEW;
  END IF;

  -- Allow active admins/editors to modify other users' status/role
  IF public.is_admin() THEN
    -- Editors cannot promote anyone to admin or super_admin
    IF NOT public.is_billing_admin() AND NEW.role::text IN ('admin', 'super_admin') AND NEW.role IS DISTINCT FROM OLD.role THEN
      RAISE EXCEPTION 'Only Administrators can assign Admin or Super Admin roles';
    END IF;
    RETURN NEW;
  END IF;

  -- Regular users updating their own profile cannot change role or status
  IF NEW.role IS DISTINCT FROM OLD.role THEN
    NEW.role := OLD.role;
  END IF;
  IF NEW.status IS DISTINCT FROM OLD.status THEN
    NEW.status := OLD.status;
  END IF;

  RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

DROP TRIGGER IF EXISTS trg_protect_profile_role_and_status ON public.profiles;
CREATE TRIGGER trg_protect_profile_role_and_status
  BEFORE UPDATE ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.protect_profile_role_and_status();

-- 6) Fix Profiles RLS Policies (add INSERT, keep strict SELECT/UPDATE) --------
DROP POLICY IF EXISTS "Users can view their own profile" ON public.profiles;
CREATE POLICY "Users can view their own profile"
  ON public.profiles FOR SELECT
  USING (auth.uid() = id);

DROP POLICY IF EXISTS "Admins can view all profiles" ON public.profiles;
CREATE POLICY "Admins can view all profiles"
  ON public.profiles FOR SELECT
  USING (public.is_admin());

DROP POLICY IF EXISTS "Users can insert their own profile" ON public.profiles;
CREATE POLICY "Users can insert their own profile"
  ON public.profiles FOR INSERT
  WITH CHECK (
    auth.uid() = id
    AND role::text IN ('user', 'editor')
    AND status::text = 'pending'
  );

DROP POLICY IF EXISTS "Users can update their own profile" ON public.profiles;
CREATE POLICY "Users can update their own profile"
  ON public.profiles FOR UPDATE
  USING (auth.uid() = id)
  WITH CHECK (auth.uid() = id);

DROP POLICY IF EXISTS "Admins can update all profiles" ON public.profiles;
CREATE POLICY "Admins can update all profiles"
  ON public.profiles FOR UPDATE
  USING (public.is_admin())
  WITH CHECK (public.is_admin());

-- 7) Repair ALL existing accounts & Super Admin so they can log in ------------
-- 7a. Confirm any existing unconfirmed auth.users so previous accounts can log in
UPDATE auth.users
SET email_confirmed_at = COALESCE(email_confirmed_at, NOW())
WHERE email_confirmed_at IS NULL;

-- 7b. Backfill missing profiles for all existing auth.users (active by default for existing accounts)
INSERT INTO public.profiles (id, email, full_name, display_name, role, status)
SELECT
  u.id,
  u.email,
  COALESCE(NULLIF(TRIM(u.raw_user_meta_data->>'full_name'), ''), SPLIT_PART(u.email, '@', 1)),
  COALESCE(NULLIF(TRIM(u.raw_user_meta_data->>'full_name'), ''), SPLIT_PART(u.email, '@', 1)),
  CASE
    WHEN LOWER(TRIM(u.email)) = 'stockenofficial@gmail.com' THEN 'super_admin'::public.user_role
    WHEN LOWER(TRIM(COALESCE(u.raw_user_meta_data->>'role', ''))) IN ('editor', 'analyst') THEN 'editor'::public.user_role
    ELSE 'user'::public.user_role
  END,
  'active'::public.user_status
FROM auth.users u
LEFT JOIN public.profiles p ON p.id = u.id
WHERE p.id IS NULL;

-- 7c. Ensure existing accounts stuck in 'inactive' or NULL are active (leave explicitly suspended/banned untouched)
UPDATE public.profiles
SET status = 'active'::public.user_status
WHERE status IS NULL;

-- 7d. Guarantee Super Admin account (case-insensitive match!) is super_admin + active
UPDATE public.profiles
SET
  role = 'super_admin'::public.user_role,
  status = 'active'::public.user_status,
  updated_at = NOW()
WHERE LOWER(TRIM(email)) = 'stockenofficial@gmail.com';

-- 8) Performance Indexes for Scale (thousands of users & subscriptions) -------
CREATE INDEX IF NOT EXISTS idx_profiles_status ON public.profiles (status);
CREATE INDEX IF NOT EXISTS idx_profiles_role ON public.profiles (role);
CREATE INDEX IF NOT EXISTS idx_profiles_created_at_desc ON public.profiles (created_at DESC);
CREATE INDEX IF NOT EXISTS idx_profiles_email_lower ON public.profiles (LOWER(email));
CREATE INDEX IF NOT EXISTS idx_subscriptions_user_status ON public.subscriptions (user_id, status);
CREATE INDEX IF NOT EXISTS idx_subscriptions_period_end ON public.subscriptions (current_period_end);
CREATE INDEX IF NOT EXISTS idx_payments_user_status ON public.payments (user_id, status);
CREATE INDEX IF NOT EXISTS idx_notifications_user_created ON public.notifications (user_id, created_at DESC);
