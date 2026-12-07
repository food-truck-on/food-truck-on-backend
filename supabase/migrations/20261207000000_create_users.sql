-- 사장님(소셜 로그인 사용자) 테이블
create table if not exists users (
  id bigint generated always as identity primary key,
  provider text not null check (provider in ('kakao', 'google')),
  provider_id text not null,
  nickname text not null,
  -- refresh token 원문은 저장하지 않고 SHA-256 hex 해시만 저장한다. NULL 이면 로그아웃 상태.
  refresh_token_hash text,
  refresh_token_expires_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (provider, provider_id),
  -- 해시와 만료 시각은 함께 저장되거나 함께 비워진다.
  constraint users_refresh_token_pair_check
    check ((refresh_token_hash is null) = (refresh_token_expires_at is null))
);

-- refresh 재발급은 해시로 사용자를 찾는다.
create unique index if not exists users_refresh_token_hash_key
  on users (refresh_token_hash)
  where refresh_token_hash is not null;

-- updated_at 자동 갱신
create or replace function set_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

drop trigger if exists users_set_updated_at on users;
create trigger users_set_updated_at
  before update on users
  for each row
  execute function set_updated_at();

-- 서버는 service_role 키로만 접근한다. 정책을 두지 않아 anon·authenticated 키로는 읽고 쓸 수 없다.
alter table users enable row level security;
