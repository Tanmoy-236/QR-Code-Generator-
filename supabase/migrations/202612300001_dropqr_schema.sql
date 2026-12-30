-- DropQR MVP schema. Run once in Supabase SQL Editor.
create table if not exists public.users (
 id uuid primary key, email text not null, password_hash text not null,
 created_at timestamptz not null default now()
);
create unique index if not exists users_email_lower_unique on public.users (lower(email));
create table if not exists public.files (
 id uuid primary key, owner_user_id uuid references public.users(id) on delete set null,
 original_name text not null, stored_name text not null unique,
 mime_type text not null default 'application/octet-stream',
 size_bytes bigint not null check (size_bytes >= 0),
 created_at timestamptz not null default now()
);
create index if not exists files_owner_created_idx on public.files(owner_user_id, created_at desc);
create table if not exists public.shares (
 id uuid primary key, file_id uuid not null references public.files(id) on delete cascade,
 token text not null unique, password_hash text, expires_at timestamptz,
 is_active boolean not null default true, scan_count integer not null default 0,
 download_count integer not null default 0, created_at timestamptz not null default now()
);
create index if not exists shares_file_idx on public.shares(file_id);
create index if not exists shares_expiry_idx on public.shares(expires_at) where expires_at is not null;
alter table public.users enable row level security;
alter table public.files enable row level security;
alter table public.shares enable row level security;
insert into storage.buckets(id,name,public,file_size_limit)
values ('dropqr-files','dropqr-files',false,26214400)
on conflict(id) do update set public=false,file_size_limit=excluded.file_size_limit;
