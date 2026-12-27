// Runs before every test file (see jest.config.ts), so modules that read
// environment variables at import time find the values they need. dotenv never overrides
// variables that are already set, so a developer's real .env is never used.
Object.assign(process.env, {
  ACCESS_TOKEN_SECRET: "test-access-secret-that-is-at-least-32-chars",
  REFRESH_TOKEN_SECRET: "test-refresh-secret-that-is-at-least-32-chars",
  CORS_ORIGIN: "http://localhost:5173",
  APP_URL: "http://localhost:5173",
  TRUST_PROXY: "",
  DATABASE_URL: "postgresql://test:test@127.0.0.1:1/test",
  AWS_ACCESS_KEY_ID: "test",
  AWS_SECRET_ACCESS_KEY: "test",
  AWS_ENDPOINT_URL_S3: "http://127.0.0.1:1",
  AWS_REGION: "test",
  OPENROUTER_KEY: "test",
  GEMINI_API_KEY: "test",
  BREVO_API_KEY: "",
  SMTP_HOST: "",
  SMTP_USER: "",
  SMTP_PASS: "",
  MAIL_FROM: "",
});
