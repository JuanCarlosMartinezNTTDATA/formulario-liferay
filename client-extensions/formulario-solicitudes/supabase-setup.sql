-- Supabase setup for: Formulario Solicitudes (Supabase)
-- Creates table + RLS policies

begin;

-- 1) Table
create table if not exists public.solicitudes (
    id uuid primary key default gen_random_uuid(),
    created_at timestamptz not null default now(),

    titulo text not null,
    descripcion text not null,
    categoria text not null,
    prioridad int2 not null,
    email text not null,

    -- Previene duplicados en reintento manual
    client_request_id uuid not null unique
);

-- Constraints de validación (sin email_format, se valida en cliente)
alter table public.solicitudes
    add constraint solicitudes_titulo_len check (char_length(titulo) between 5 and 60);

alter table public.solicitudes
    add constraint solicitudes_descripcion_len check (char_length(descripcion) between 20 and 500);

alter table public.solicitudes
    add constraint solicitudes_prioridad_range check (prioridad between 1 and 5);

-- 2) Índice para filtrado y orden
create index if not exists idx_solicitudes_email_created_at
    on public.solicitudes (email, created_at desc);

-- 3) Habilitar RLS
alter table public.solicitudes enable row level security;

-- 4) Políticas RLS para rol anon (sin Supabase Auth)
drop policy if exists "solicitudes_select_own_by_email" on public.solicitudes;
drop policy if exists "solicitudes_insert_own_by_email" on public.solicitudes;
drop policy if exists "solicitudes_update_own_by_email" on public.solicitudes;
drop policy if exists "solicitudes_delete_own_by_email" on public.solicitudes;
drop policy if exists "solicitudes_insert_anon" on public.solicitudes;
drop policy if exists "solicitudes_select_anon" on public.solicitudes;

create policy "solicitudes_insert_anon"
on public.solicitudes
for insert
to anon
with check (true);

create policy "solicitudes_select_anon"
on public.solicitudes
for select
to anon
using (true);

commit;