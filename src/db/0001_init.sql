-- 0001_init.sql：AI 中转站初始化表结构（字段与 PRD 8.2 逐字段一致）
-- 约定：主键 TEXT(ULID)；时间 INTEGER(Unix 毫秒)；布尔 INTEGER 0/1；积分 REAL

CREATE TABLE IF NOT EXISTS users (
  id              TEXT PRIMARY KEY,
  username        TEXT NOT NULL,
  display_name    TEXT,
  email           TEXT,
  avatar_url      TEXT,
  role            TEXT NOT NULL DEFAULT 'developer',
  status          TEXT NOT NULL DEFAULT 'active',
  session_version INTEGER NOT NULL DEFAULT 1,
  last_login_at   INTEGER,
  created_at      INTEGER NOT NULL,
  updated_at      INTEGER NOT NULL,
  -- 已弃用：v1.1 起仅支持 OAuth2 登录，保留列以兼容历史数据，禁止新增写入
  password_hash   TEXT
);
CREATE UNIQUE INDEX IF NOT EXISTS ux_users_username ON users(username);
CREATE INDEX IF NOT EXISTS ix_users_role_status ON users(role, status);
CREATE INDEX IF NOT EXISTS ix_users_email ON users(email);

CREATE TABLE IF NOT EXISTS oauth_identities (
  id                   TEXT PRIMARY KEY,
  user_id              TEXT NOT NULL,
  provider             TEXT NOT NULL,
  subject              TEXT NOT NULL,
  subject_hash         TEXT NOT NULL,
  display_name         TEXT,
  email                TEXT,
  avatar_url           TEXT,
  refresh_token_cipher TEXT,
  refresh_token_key_id TEXT,
  refresh_expires_at   INTEGER,
  reauth_required      INTEGER NOT NULL DEFAULT 0,
  last_login_at        INTEGER,
  created_at           INTEGER NOT NULL,
  updated_at           INTEGER NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS ux_oauth_identities_provider_subject ON oauth_identities(provider, subject);
CREATE INDEX IF NOT EXISTS ix_oauth_identities_user ON oauth_identities(user_id);
CREATE INDEX IF NOT EXISTS ix_oauth_identities_subject_hash ON oauth_identities(subject_hash);

CREATE TABLE IF NOT EXISTS oauth_states (
  state_hash     TEXT PRIMARY KEY,
  redirect_after TEXT NOT NULL,
  code_verifier  TEXT,
  ua_hash        TEXT,
  ip_hash        TEXT,
  expires_at     INTEGER NOT NULL,
  used_at        INTEGER,
  created_at     INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS ix_oauth_states_expires ON oauth_states(expires_at);

CREATE TABLE IF NOT EXISTS api_keys (
  id                 TEXT PRIMARY KEY,
  user_id            TEXT NOT NULL,
  name               TEXT NOT NULL,
  key_prefix         TEXT NOT NULL,
  key_hash           TEXT NOT NULL,
  status             TEXT NOT NULL DEFAULT 'active',
  rpm_limit          INTEGER NOT NULL DEFAULT 60,
  tpm_limit          INTEGER NOT NULL DEFAULT 200000,
  daily_credit_limit REAL NOT NULL DEFAULT 0,
  allowed_channels   TEXT,
  allowed_models     TEXT,
  total_credit_used  REAL NOT NULL DEFAULT 0,
  expires_at         INTEGER,
  last_used_at       INTEGER,
  created_at         INTEGER NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS ux_api_keys_hash ON api_keys(key_hash);
CREATE INDEX IF NOT EXISTS ix_api_keys_user_status ON api_keys(user_id, status);
CREATE INDEX IF NOT EXISTS ix_api_keys_prefix ON api_keys(key_prefix);

CREATE TABLE IF NOT EXISTS channels (
  id                  TEXT PRIMARY KEY,
  code                TEXT NOT NULL,
  name                TEXT NOT NULL,
  auth_type           TEXT NOT NULL DEFAULT 'cookie',
  base_url            TEXT NOT NULL,
  adapter_version     TEXT NOT NULL DEFAULT 'v1',
  checkin_provider    TEXT NOT NULL DEFAULT 'none',
  priority            INTEGER NOT NULL DEFAULT 100,
  enabled             INTEGER NOT NULL DEFAULT 1,
  default_concurrency INTEGER NOT NULL DEFAULT 10,
  timeout_connect_ms  INTEGER NOT NULL DEFAULT 5000,
  timeout_idle_ms     INTEGER NOT NULL DEFAULT 60000,
  timeout_total_ms    INTEGER NOT NULL DEFAULT 300000,
  config_json         TEXT,
  created_at          INTEGER NOT NULL,
  updated_at          INTEGER NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS ux_channels_code ON channels(code);

CREATE TABLE IF NOT EXISTS upstream_accounts (
  id                        TEXT PRIMARY KEY,
  channel_id                TEXT NOT NULL,
  label                     TEXT NOT NULL,
  external_hint             TEXT,
  credential_type           TEXT NOT NULL,
  credential_cipher         TEXT NOT NULL,
  credential_key_id         TEXT NOT NULL DEFAULT 'k1',
  credential_fingerprint    TEXT NOT NULL,
  checkin_credential_cipher TEXT,
  checkin_credential_key_id TEXT,
  status                    TEXT NOT NULL DEFAULT 'pending',
  status_reason             TEXT,
  credit_balance            REAL NOT NULL DEFAULT 0,
  credit_updated_at         INTEGER,
  avg_daily_consume         REAL NOT NULL DEFAULT 0,
  weight                    REAL NOT NULL DEFAULT 1.0,
  concurrency_limit         INTEGER NOT NULL DEFAULT 10,
  cooldown_until            INTEGER,
  success_count             INTEGER NOT NULL DEFAULT 0,
  failure_count             INTEGER NOT NULL DEFAULT 0,
  consecutive_failures      INTEGER NOT NULL DEFAULT 0,
  last_error_code           TEXT,
  last_error_at             INTEGER,
  last_latency_ms           INTEGER,
  auto_checkin_enabled      INTEGER NOT NULL DEFAULT 0,
  routable                  INTEGER NOT NULL DEFAULT 1,
  last_checkin_at           INTEGER,
  checkin_fail_streak       INTEGER NOT NULL DEFAULT 0,
  tags                      TEXT,
  notes                     TEXT,
  created_by                TEXT NOT NULL,
  created_at                INTEGER NOT NULL,
  updated_at                INTEGER NOT NULL,
  deleted_at                INTEGER
);
CREATE INDEX IF NOT EXISTS ix_accounts_channel_status ON upstream_accounts(channel_id, status);
CREATE INDEX IF NOT EXISTS ix_accounts_auto_checkin ON upstream_accounts(auto_checkin_enabled, status);
CREATE INDEX IF NOT EXISTS ix_accounts_credit_updated ON upstream_accounts(credit_updated_at);
CREATE INDEX IF NOT EXISTS ix_accounts_cooldown ON upstream_accounts(cooldown_until);
CREATE INDEX IF NOT EXISTS ix_accounts_routable ON upstream_accounts(routable, status);

CREATE TABLE IF NOT EXISTS channel_models (
  id                  TEXT PRIMARY KEY,
  channel_id          TEXT NOT NULL,
  model_key           TEXT NOT NULL,
  upstream_model_key  TEXT NOT NULL,
  display_name        TEXT NOT NULL,
  capabilities        TEXT NOT NULL DEFAULT '{}',
  context_window      INTEGER,
  max_output_tokens   INTEGER,
  credit_cost_per_1k  REAL NOT NULL DEFAULT 1.0,
  enabled             INTEGER NOT NULL DEFAULT 1,
  source              TEXT NOT NULL DEFAULT 'sync',
  first_seen_at       INTEGER NOT NULL,
  last_seen_at        INTEGER NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS ux_channel_models_channel_key ON channel_models(channel_id, model_key);
CREATE INDEX IF NOT EXISTS ix_channel_models_key_enabled ON channel_models(model_key, enabled);

CREATE TABLE IF NOT EXISTS account_model_status (
  account_id      TEXT NOT NULL,
  model_id        TEXT NOT NULL,
  available       INTEGER NOT NULL DEFAULT 1,
  last_checked_at INTEGER NOT NULL,
  last_latency_ms INTEGER,
  fail_count      INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (account_id, model_id)
);
CREATE INDEX IF NOT EXISTS ix_account_model_status_model ON account_model_status(model_id, available);

CREATE TABLE IF NOT EXISTS credit_snapshots (
  id          TEXT PRIMARY KEY,
  account_id  TEXT NOT NULL,
  balance     REAL NOT NULL,
  delta       REAL,
  source      TEXT NOT NULL DEFAULT 'sync',
  captured_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS ix_credit_snapshots_account ON credit_snapshots(account_id, captured_at DESC);

CREATE TABLE IF NOT EXISTS request_logs (
  id                TEXT PRIMARY KEY,
  trace_id          TEXT NOT NULL,
  user_id           TEXT,
  api_key_id        TEXT NOT NULL,
  mode              TEXT NOT NULL DEFAULT 'auto',
  strategy          TEXT,
  requested_channel TEXT,
  channel_id        TEXT NOT NULL,
  account_id        TEXT,
  model_key         TEXT NOT NULL,
  stream            INTEGER NOT NULL DEFAULT 0,
  http_status       INTEGER NOT NULL,
  biz_code          TEXT NOT NULL DEFAULT '0',
  upstream_status   INTEGER,
  prompt_tokens     INTEGER NOT NULL DEFAULT 0,
  completion_tokens INTEGER NOT NULL DEFAULT 0,
  total_tokens      INTEGER NOT NULL DEFAULT 0,
  credit_cost       REAL NOT NULL DEFAULT 0,
  latency_ms        INTEGER NOT NULL DEFAULT 0,
  ttfb_ms           INTEGER,
  retry_count       INTEGER NOT NULL DEFAULT 0,
  partial           INTEGER NOT NULL DEFAULT 0,
  fallback_chain    TEXT,
  client_ip_hash    TEXT,
  error_message     TEXT,
  request_bytes     INTEGER,
  response_bytes    INTEGER,
  created_at        INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS ix_request_logs_created ON request_logs(created_at);
CREATE INDEX IF NOT EXISTS ix_request_logs_key_created ON request_logs(api_key_id, created_at);
CREATE INDEX IF NOT EXISTS ix_request_logs_account_created ON request_logs(account_id, created_at);
CREATE INDEX IF NOT EXISTS ix_request_logs_biz_created ON request_logs(biz_code, created_at);

CREATE TABLE IF NOT EXISTS usage_daily (
  stat_date         TEXT NOT NULL,
  user_id           TEXT NOT NULL,
  api_key_id        TEXT NOT NULL,
  channel_id        TEXT NOT NULL,
  model_key         TEXT NOT NULL,
  requests          INTEGER NOT NULL DEFAULT 0,
  successes         INTEGER NOT NULL DEFAULT 0,
  prompt_tokens     INTEGER NOT NULL DEFAULT 0,
  completion_tokens INTEGER NOT NULL DEFAULT 0,
  credit_cost       REAL NOT NULL DEFAULT 0,
  PRIMARY KEY (stat_date, user_id, api_key_id, channel_id, model_key)
);
CREATE INDEX IF NOT EXISTS ix_usage_daily_key_date ON usage_daily(api_key_id, stat_date);

CREATE TABLE IF NOT EXISTS checkin_jobs (
  id             TEXT PRIMARY KEY,
  account_id     TEXT NOT NULL,
  business_date  TEXT NOT NULL,
  provider       TEXT NOT NULL,
  status         TEXT NOT NULL DEFAULT 'pending',
  scheduled_at   INTEGER NOT NULL,
  started_at     INTEGER,
  finished_at    INTEGER,
  attempt_count  INTEGER NOT NULL DEFAULT 0,
  credits_before REAL,
  credits_after  REAL,
  credits_gained REAL NOT NULL DEFAULT 0,
  error_code     TEXT,
  error_message  TEXT,
  trace_id       TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS ux_checkin_jobs_account_date ON checkin_jobs(account_id, business_date);
CREATE INDEX IF NOT EXISTS ix_checkin_jobs_status_scheduled ON checkin_jobs(status, scheduled_at);
CREATE INDEX IF NOT EXISTS ix_checkin_jobs_date_status ON checkin_jobs(business_date, status);

CREATE TABLE IF NOT EXISTS checkin_attempts (
  id            TEXT PRIMARY KEY,
  job_id        TEXT NOT NULL,
  attempt_no    INTEGER NOT NULL,
  started_at    INTEGER NOT NULL,
  finished_at   INTEGER NOT NULL,
  result        TEXT NOT NULL,
  http_status   INTEGER,
  error_code    TEXT,
  error_message TEXT,
  raw_excerpt   TEXT
);
CREATE INDEX IF NOT EXISTS ix_checkin_attempts_job ON checkin_attempts(job_id, attempt_no);

CREATE TABLE IF NOT EXISTS checkin_daily_summary (
  business_date TEXT NOT NULL,
  provider      TEXT NOT NULL,
  total         INTEGER NOT NULL DEFAULT 0,
  success       INTEGER NOT NULL DEFAULT 0,
  skipped       INTEGER NOT NULL DEFAULT 0,
  failed        INTEGER NOT NULL DEFAULT 0,
  credits_gained REAL NOT NULL DEFAULT 0,
  updated_at    INTEGER NOT NULL,
  PRIMARY KEY (business_date, provider)
);

CREATE TABLE IF NOT EXISTS audit_logs (
  id          TEXT PRIMARY KEY,
  actor_type  TEXT NOT NULL,
  actor_id    TEXT NOT NULL,
  action      TEXT NOT NULL,
  target_type TEXT NOT NULL,
  target_id   TEXT NOT NULL,
  before_json TEXT,
  after_json  TEXT,
  ip_hash     TEXT,
  created_at  INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS ix_audit_logs_created ON audit_logs(created_at);
CREATE INDEX IF NOT EXISTS ix_audit_logs_target ON audit_logs(target_type, target_id);
CREATE INDEX IF NOT EXISTS ix_audit_logs_action ON audit_logs(action, created_at);

CREATE TABLE IF NOT EXISTS system_settings (
  key        TEXT PRIMARY KEY,
  value_json TEXT NOT NULL,
  description TEXT,
  updated_at INTEGER NOT NULL,
  updated_by TEXT
);
