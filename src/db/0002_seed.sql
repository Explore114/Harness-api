-- 0002_seed.sql：内置渠道与系统配置默认值
-- base_url 与 endpoints 均为占位符，部署前必须由运维按合规方式填入，禁止在代码中硬编码上游地址

INSERT OR IGNORE INTO channels (
  id, code, name, auth_type, base_url, adapter_version, checkin_provider,
  priority, enabled, default_concurrency, timeout_connect_ms, timeout_idle_ms,
  timeout_total_ms, config_json, created_at, updated_at
) VALUES
  ('01JQZ8TR4E00000000000000A', 'trae', 'Trae', 'cookie', 'https://REPLACE_ME',
   'v1', 'trae', 100, 1, 10, 5000, 60000, 300000, '{"endpoints":{}}', 0, 0),
  ('01JQZ8CB0DY0000000000000B', 'codebuddy', 'CodeBuddy', 'cookie', 'https://REPLACE_ME',
   'v1', 'workbuddy', 100, 1, 10, 5000, 60000, 300000, '{"endpoints":{}}', 0, 0);

INSERT OR IGNORE INTO system_settings (key, value_json, description, updated_at, updated_by) VALUES
  ('router.weights', '{"credit":0.45,"avail":0.2,"latency":0.15,"reliab":0.2}', '自动路由权重', 0, NULL),
  ('router.min_credit', '5', '参与路由的最低积分', 0, NULL),
  ('router.stale_seconds', '600', '积分新鲜度阈值（秒）', 0, NULL),
  ('router.sticky_ttl_sec', '600', '粘性会话有效期（秒）', 0, NULL),
  ('relay.max_attempts', '3', '单请求最大尝试次数', 0, NULL),
  ('relay.timeout_total_ms', '300000', '单次上游总超时（毫秒）', 0, NULL),
  ('sync.model_interval_min', '360', '模型同步周期（分钟）', 0, NULL),
  ('sync.credit_interval_min', '30', '积分同步周期（分钟）', 0, NULL),
  ('checkin.enabled', 'true', '自动签到总开关', 0, NULL),
  ('checkin.cron', '"0 16 * * *"', '签到 cron（UTC，对应北京时间 00:00）', 0, NULL),
  ('checkin.jitter_max_sec', '1800', '单账号签到抖动上限（秒）', 0, NULL),
  ('checkin.max_concurrent_per_channel', '5', '渠道级签到并发上限', 0, NULL),
  ('checkin.precheck_status', 'false', '签到前是否先查询签到状态', 0, NULL),
  ('log.request_body_sample_rate', '0', '请求体采样率（0 表示不落库）', 0, NULL),
  ('auth.provider', '"hopex-unified"', '统一认证提供方标识', 0, NULL),
  ('auth.state_ttl_sec', '600', 'state 有效期（秒）', 0, NULL),
  ('auth.persist_refresh_token', 'false', '是否加密持久化 refresh_token', 0, NULL),
  ('auth.auto_provision', 'false', '首次登录是否自动创建 developer 用户', 0, NULL),
  ('auth.session_ttl_sec', '7200', '平台会话 JWT 有效期（秒）', 0, NULL),
  ('auth.strict_ua_bind', 'true', 'state 是否绑定 UA 哈希', 0, NULL);
