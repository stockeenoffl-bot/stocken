-- Zonal Edge Compliance & Subscription Plans Update
-- Run this script in the Supabase SQL Editor (https://supabase.com/dashboard/project/_/sql)
--
-- Current offering (manual payments - no gateway):
--   Quarterly  ₹1,499 / 3 months
--   Annual     ₹4,999 / 12 months
-- The Free Trial and Monthly plans are no longer offered and get deactivated.

-- 1. Ensure user_role enum includes 'editor', 'analyst' and 'super_admin'
DO $$ BEGIN
    ALTER TYPE user_role ADD VALUE IF NOT EXISTS 'editor';
EXCEPTION
    WHEN duplicate_object THEN null;
END $$;

DO $$ BEGIN
    ALTER TYPE user_role ADD VALUE IF NOT EXISTS 'analyst';
EXCEPTION
    WHEN duplicate_object THEN null;
END $$;

DO $$ BEGIN
    ALTER TYPE user_role ADD VALUE IF NOT EXISTS 'super_admin';
EXCEPTION
    WHEN duplicate_object THEN null;
END $$;

-- 2. Deactivate every plan that is no longer sold (Free Trial, Monthly, legacy Free/Pro/VIP)
UPDATE public.subscription_plans
SET active = FALSE
WHERE slug NOT IN ('quarterly', 'annual');

-- 3. Upsert the 2 active products (in INR)
INSERT INTO public.subscription_plans (
  name,
  slug,
  description,
  price,
  currency,
  billing_interval,
  features,
  active,
  sort_order
)
VALUES
  (
    'Quarterly Subscription',
    'quarterly',
    '3 months of uninterrupted market structure analysis with priority level updates.',
    1499,
    'INR',
    '3 months',
    '["Multiple market zones", "Liquidation levels", "Invalidation levels", "Detailed market analysis", "Open Interest (OI) data", "3 continuous months of full access"]'::jsonb,
    TRUE,
    1
  ),
  (
    'Annual Subscription',
    'annual',
    'Full year of deep algorithmic market structure analysis and institutional orderflow.',
    4999,
    'INR',
    '12 months',
    '["Multiple market zones", "Liquidation levels", "Invalidation levels", "Detailed market analysis", "Open Interest (OI) data", "12 continuous months of maximum-value access"]'::jsonb,
    TRUE,
    2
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
