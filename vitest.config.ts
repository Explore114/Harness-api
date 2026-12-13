import { defineWorkersConfig } from '@cloudflare/vitest-pool-workers/config';

// 单元/集成测试统一跑在 Workers 运行时（miniflare）中，D1/KV/R2 使用本地实例
export default defineWorkersConfig({
  test: {
    testTimeout: 20000,
    setupFiles: ['./test/setup.ts'],
    poolOptions: {
      workers: {
        singleWorker: true,
        miniflare: {
          compatibilityDate: '2026-01-01',
          d1Databases: ['DB'],
          kvNamespaces: ['KV_STATE'],
          r2Buckets: ['LOG_BUCKET'],
          bindings: {
            APP_ENV: 'test',
            APP_VERSION: '1.0.0-test',
            ADMIN_ORIGIN: 'http://localhost:8787',
            MASTER_KEY: 'MDEyMzQ1Njc4OWFiY2RlZjAxMjM0NTY3ODlhYmNkZWY=',
            ADMIN_JWT_SECRET: 'test-jwt-secret-test-jwt-secret-123456',
            IP_SALT: 'test-ip-salt',
            OAUTH_CLIENT_ID: 'test-client-id',
            OAUTH_CLIENT_SECRET: 'test-client-secret',
            OAUTH_REDIRECT_URI: 'http://localhost:8787/auth/callback',
            OAUTH_AUTHORIZE_URL: 'https://idp.test/account/authorize.php',
            OAUTH_TOKEN_URL: 'https://idp.test/account/api/token.php',
            OAUTH_USERINFO_URL: 'https://idp.test/account/api/userinfo.php',
          },
        },
      },
    },
  },
});
