const bool = (value: string | undefined, fallback: boolean) =>
  value === undefined || value === '' ? fallback : ['1', 'true', 'yes'].includes(value.toLowerCase());

export default () => ({
  port: Number(process.env.PORT) || 4000,
  isProd: process.env.NODE_ENV === 'production',
  appUrl: process.env.APP_URL || 'http://localhost:3000',
  jwt: {
    accessSecret: process.env.JWT_ACCESS_SECRET || 'dev-access-secret-change-me',
    accessExpiresIn: process.env.JWT_ACCESS_EXPIRES_IN || '15m',
    refreshSecret: process.env.JWT_REFRESH_SECRET || 'dev-refresh-secret-change-me',
    refreshExpiresIn: process.env.JWT_REFRESH_EXPIRES_IN || '7d',
  },
  security: {
    sessionTimeoutStaffMin: Number(process.env.SESSION_TIMEOUT_STAFF_MIN) || 15,
    sessionTimeoutPatientMin: Number(process.env.SESSION_TIMEOUT_PATIENT_MIN) || 30,
    loginMaxAttempts: Number(process.env.LOGIN_MAX_ATTEMPTS) || 5,
    twoFactorEnforced: bool(process.env.TWO_FACTOR_ENFORCED, true),
    fileEncryptionKey: process.env.FILE_ENCRYPTION_KEY || '',
  },
  uploads: {
    dir: process.env.UPLOAD_DIR || './uploads',
    maxMb: Number(process.env.UPLOAD_MAX_MB) || 10,
  },
  mail: {
    host: process.env.SMTP_HOST || '',
    port: Number(process.env.SMTP_PORT) || 587,
    user: process.env.SMTP_USER || '',
    password: process.env.SMTP_PASSWORD || '',
    from: process.env.MAIL_FROM || 'Healora <no-reply@healora.local>',
  },
  sms: {
    provider: (process.env.SMS_PROVIDER || '').toLowerCase(),
    apiKey: process.env.SMS_API_KEY || '',
    senderName: process.env.SMS_SENDER_NAME || 'HEALORA',
  },
});
