// Runs before every test file, before any app module is imported. dotenv never overrides
// variables that are already set, so these win over the values in a developer's .env.
Object.assign(process.env, {
  NODE_ENV: "test",
  CORS_ORIGIN: "http://localhost:5173",
  APP_URL: "http://localhost:5173",
  TRUST_PROXY: "",
  ACCESS_TOKEN_SECRET: "test-access-secret-that-is-long-enough-000",
  REFRESH_TOKEN_SECRET: "test-refresh-secret-that-is-long-enough-11",
  DATABASE_URL: "postgresql://test:test@127.0.0.1:1/test",
  AWS_ACCESS_KEY_ID: "test",
  AWS_SECRET_ACCESS_KEY: "test",
  AWS_ENDPOINT_URL_S3: "http://127.0.0.1:1",
  AWS_REGION: "test",
  OPENROUTER_KEY: "test",
  GEMINI_API_KEY: "test",
  SMTP_HOST: "",
  SMTP_USER: "",
  SMTP_PASS: "",
  MAIL_FROM: "",
});
