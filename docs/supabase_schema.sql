-- =====================================================================
-- إكسير فارما v5.3 — سكريبت إنشاء قاعدة البيانات السحابية (Supabase)
-- انسخ هذا الكود والصقه في SQL Editor داخل مشروعك المجاني على Supabase
-- ثم اضغط Run لربط جميع فروع الصيدلية ببعضها فوراً
-- =====================================================================

create table if not exists public.exir_chains (
  tenant_id text primary key,
  updated_at timestamptz not null default now(),
  payload jsonb not null
);

-- تفعيل الحماية الأساسية مع السماح بالمزامنة عبر مفتاح المشروع
alter table public.exir_chains enable row level security;

drop policy if exists "Allow chain sync" on public.exir_chains;
create policy "Allow chain sync"
  on public.exir_chains
  for all
  using (true)
  with check (true);
