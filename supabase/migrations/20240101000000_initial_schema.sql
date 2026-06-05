-- =============================================================
-- Slotted — Initial Schema
-- Run this in: Supabase Dashboard → SQL Editor → New query
-- =============================================================

-- Extensions
create extension if not exists "uuid-ossp";

-- =============================================================
-- USERS (extends Supabase auth.users)
-- =============================================================
create table public.users (
  id                              uuid references auth.users(id) on delete cascade primary key,
  email                           text not null,
  google_calendar_token           text,
  google_calendar_refresh_token   text,
  google_calendar_token_expiry    timestamptz,
  onboarding_completed            boolean not null default false,
  created_at                      timestamptz default now()
);

-- =============================================================
-- USER GOALS
-- =============================================================
create table public.user_goals (
  id                      uuid default uuid_generate_v4() primary key,
  user_id                 uuid references public.users(id) on delete cascade not null,
  goal_type               text not null
                            check (goal_type in ('IRONMAN','HALF_IRONMAN','MARATHON','HYROX','GENERAL_FITNESS')),
  race_date               date,
  training_days_per_week  int not null check (training_days_per_week between 3 and 7),
  created_at              timestamptz default now()
);

-- =============================================================
-- USER PREFERENCES  (key-value — adding new types never needs a schema change)
-- =============================================================
create table public.user_preferences (
  id                uuid default uuid_generate_v4() primary key,
  user_id           uuid references public.users(id) on delete cascade not null,
  preference_type   text not null,       -- 'time' | 'workout' | 'environmental'
  preference_key    text not null,
  preference_value  jsonb not null,
  source            text not null default 'explicit'
                      check (source in ('explicit','implicit')),
  created_at        timestamptz default now(),
  updated_at        timestamptz default now(),
  unique (user_id, preference_key)
);

-- =============================================================
-- PREFERENCE SUGGESTIONS  (implicit learning surfacing)
-- =============================================================
create table public.preference_suggestions (
  id                          uuid default uuid_generate_v4() primary key,
  user_id                     uuid references public.users(id) on delete cascade not null,
  suggestion_type             text not null,
  pattern_description         text not null,
  suggested_preference_key    text not null,
  suggested_preference_value  jsonb not null,
  times_observed              int not null default 0,
  status                      text not null default 'pending'
                                check (status in ('pending','confirmed','dismissed','permanently_dismissed')),
  created_at                  timestamptz default now(),
  resolved_at                 timestamptz
);

-- =============================================================
-- TRAINING PLANS
-- =============================================================
create table public.training_plans (
  id            uuid default uuid_generate_v4() primary key,
  user_id       uuid references public.users(id) on delete cascade not null,
  goal_id       uuid references public.user_goals(id) on delete cascade not null,
  total_weeks   int not null,
  generated_at  timestamptz default now(),
  plan_json     jsonb not null
);

-- =============================================================
-- WORKOUTS
-- =============================================================
create table public.workouts (
  id                      uuid default uuid_generate_v4() primary key,
  plan_id                 uuid references public.training_plans(id) on delete cascade not null,
  week_number             int not null,
  day_of_week             int not null check (day_of_week between 0 and 6), -- 0=Sun 6=Sat
  discipline              text not null,   -- RUN | BIKE | SWIM | STRENGTH | HYROX | BRICK | REST
  workout_type            text not null,   -- Easy | Threshold | Long | Base | etc.
  duration_minutes        int,
  distance                text,            -- '20 miles', '2000m', etc.
  calendar_event_id       text,
  completed               boolean not null default false,
  scheduled_date          date,
  actual_start_time       timestamptz,
  actual_duration_minutes int,
  rescheduled_count       int not null default 0,
  last_rescheduled_at     timestamptz
);

-- =============================================================
-- BEHAVIORAL SIGNALS  (feeds implicit preference learning)
-- =============================================================
create table public.behavioral_signals (
  id            uuid default uuid_generate_v4() primary key,
  user_id       uuid references public.users(id) on delete cascade not null,
  workout_id    uuid references public.workouts(id) on delete cascade not null,
  signal_type   text not null,
  -- signal_type values:
  --   completed_at_time     → signal_value: { "time": "07:30" }
  --   rescheduled_from_day  → signal_value: { "from": 2, "to": 3 }
  --   marked_incomplete     → signal_value: { "day_of_week": 2 }
  --   duration_shortened    → signal_value: { "planned": 90, "actual": 45 }
  signal_value  jsonb not null,
  recorded_at   timestamptz default now()
);

-- =============================================================
-- INDEXES
-- =============================================================
create index idx_user_goals_user_id               on public.user_goals(user_id);
create index idx_user_preferences_user_id         on public.user_preferences(user_id);
create index idx_user_preferences_key             on public.user_preferences(user_id, preference_key);
create index idx_preference_suggestions_user      on public.preference_suggestions(user_id);
create index idx_preference_suggestions_status    on public.preference_suggestions(user_id, status);
create index idx_training_plans_user_id           on public.training_plans(user_id);
create index idx_workouts_plan_id                 on public.workouts(plan_id);
create index idx_workouts_scheduled_date          on public.workouts(scheduled_date);
create index idx_workouts_calendar_event_id       on public.workouts(calendar_event_id) where calendar_event_id is not null;
create index idx_behavioral_signals_user_id       on public.behavioral_signals(user_id);
create index idx_behavioral_signals_workout_id    on public.behavioral_signals(workout_id);

-- =============================================================
-- ROW LEVEL SECURITY
-- =============================================================
alter table public.users                  enable row level security;
alter table public.user_goals             enable row level security;
alter table public.user_preferences       enable row level security;
alter table public.preference_suggestions enable row level security;
alter table public.training_plans         enable row level security;
alter table public.workouts               enable row level security;
alter table public.behavioral_signals     enable row level security;

-- users
create policy "users: select own"  on public.users for select using (auth.uid() = id);
create policy "users: insert own"  on public.users for insert with check (auth.uid() = id);
create policy "users: update own"  on public.users for update using (auth.uid() = id);

-- user_goals
create policy "goals: all own"  on public.user_goals for all using (auth.uid() = user_id);

-- user_preferences
create policy "prefs: all own"  on public.user_preferences for all using (auth.uid() = user_id);

-- preference_suggestions
create policy "suggestions: all own"  on public.preference_suggestions for all using (auth.uid() = user_id);

-- training_plans
create policy "plans: all own"  on public.training_plans for all using (auth.uid() = user_id);

-- workouts  (indirect ownership via training_plans)
create policy "workouts: all own"  on public.workouts for all
  using (
    plan_id in (select id from public.training_plans where user_id = auth.uid())
  );

-- behavioral_signals
create policy "signals: all own"  on public.behavioral_signals for all using (auth.uid() = user_id);

-- =============================================================
-- REALTIME  (enable for live dashboard updates)
-- =============================================================
alter publication supabase_realtime add table public.workouts;
alter publication supabase_realtime add table public.preference_suggestions;

-- =============================================================
-- TRIGGERS
-- =============================================================

-- Auto-create user profile row on first sign-in
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer set search_path = public
as $$
begin
  insert into public.users (id, email)
  values (new.id, new.email)
  on conflict (id) do nothing;
  return new;
end;
$$;

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- Auto-update updated_at on preferences
create or replace function public.set_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

create trigger user_preferences_updated_at
  before update on public.user_preferences
  for each row execute function public.set_updated_at();
