-- Vendor Onboarding Automation: database schema.
-- Run this whole file once in the Supabase SQL editor. It is safe to re-run (drops and recreates).
-- All access goes through the backend using the service role key, so RLS is enabled with no
-- policies: the anon key can read nothing, the service role bypasses RLS.

drop table if exists run_events cascade;
drop table if exists runs cascade;
drop table if exists documents cascade;
drop table if exists submissions cascade;
drop table if exists vendors_existing cascade;

-- Master data of already-approved vendors (used for duplicate / fraud checks).
create table vendors_existing (
  id bigint generated always as identity primary key,
  company_name text not null,
  country text not null,
  tax_id text not null,
  bank_account_number text not null,
  bank_account_holder text not null,
  created_at timestamptz not null default now()
);

create table submissions (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  company_name text,
  country text,
  tax_id text,
  contact_email text,
  bank_name text,
  bank_account_holder text,
  bank_account_number text,
  parent_submission_id uuid references submissions(id) on delete set null,
  source text not null default 'form' check (source in ('form', 'csv'))
);

create table documents (
  id uuid primary key default gen_random_uuid(),
  submission_id uuid not null references submissions(id) on delete cascade,
  storage_path text not null,
  original_filename text,
  mime_type text,
  doc_role text not null check (doc_role in ('tax_certificate', 'bank_proof', 'other')),
  classified_type text,
  legible boolean,
  confidence numeric,
  extracted jsonb
);

create table runs (
  id uuid primary key default gen_random_uuid(),
  submission_id uuid not null references submissions(id) on delete cascade,
  status text not null default 'running' check (status in ('running', 'approved', 'pending', 'rejected')),
  decision_summary text,
  reasons jsonb not null default '[]'::jsonb,
  email_subject text,
  email_body text,
  email_sent boolean not null default false,   -- "Mark as sent" flag (email is never really sent)
  email_sent_at timestamptz,
  started_at timestamptz not null default now(),
  finished_at timestamptz
);

create table run_events (
  id bigint generated always as identity primary key,
  run_id uuid not null references runs(id) on delete cascade,
  seq int not null,
  stage text not null,
  status text not null check (status in ('running', 'pass', 'warn', 'fail', 'skipped')),
  message text,
  details jsonb,
  created_at timestamptz not null default now(),
  unique (run_id, seq)
);

create index on documents (submission_id);
create index on runs (submission_id);
create index on runs (started_at desc);
create index on run_events (run_id, seq);
create index on submissions (parent_submission_id);

alter table vendors_existing enable row level security;
alter table submissions enable row level security;
alter table documents enable row level security;
alter table runs enable row level security;
alter table run_events enable row level security;

-- Seed: existing approved vendors.
-- Northwind Supplies' bank account is reused by the "bank_collision" sample (Zenith Traders).
insert into vendors_existing (company_name, country, tax_id, bank_account_number, bank_account_holder) values
  ('Northwind Supplies Pvt Ltd', 'India',          '27AAACN1234F1Z5', '50100234567890', 'Northwind Supplies Pvt Ltd'),
  ('Bluepeak Logistics Pvt Ltd', 'India',          '29AABCB5678K1Z2', '00112233445566', 'Bluepeak Logistics Pvt Ltd'),
  ('Harbor Freight Partners LLC','United States',  '84-1234567',      '021000021998877', 'Harbor Freight Partners LLC'),
  ('Granite & Co Ltd',           'United Kingdom', 'GB123456789',     '40051512345678', 'Granite & Co Ltd'),
  ('Rheinwerk Maschinen GmbH',   'Germany',        'DE811234567',     'DE89370400440532013000', 'Rheinwerk Maschinen GmbH'),
  ('Sunrise Textiles Pvt Ltd',   'India',          '24AAGCS9876M1ZQ', '91802000123456', 'Sunrise Textiles Pvt Ltd');

-- Private storage bucket for uploaded documents (the server also creates it on startup if missing).
insert into storage.buckets (id, name, public)
values ('documents', 'documents', false)
on conflict (id) do nothing;
