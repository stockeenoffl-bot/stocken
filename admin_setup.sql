-- Run this script in the Supabase SQL Editor to make an account a Super Admin.
-- Uses case-insensitive email matching so capitalization differences never miss the row.

ALTER TYPE public.user_role ADD VALUE IF NOT EXISTS 'super_admin';
ALTER TYPE public.user_role ADD VALUE IF NOT EXISTS 'editor';
ALTER TYPE public.user_role ADD VALUE IF NOT EXISTS 'analyst';

UPDATE public.profiles
SET role = 'super_admin'::public.user_role,
    status = 'active'::public.user_status,
    updated_at = NOW()
WHERE LOWER(TRIM(email)) = LOWER('Stockenofficial@gmail.com');

-- After running this, log out and log back in on Zonal Edge to access the full Super Admin console.
