import express from 'express';
import cors from 'cors';
import dotenv from 'dotenv';
import mongoose from 'mongoose';
import crypto from 'node:crypto';

// Polyfill globalThis.crypto for Node 18 MongoDB driver compatibility
if (!globalThis.crypto) {
  globalThis.crypto = crypto;
}

import { connectDB } from './config/db.js';
import { initRedis } from './config/redis.js';
import { initFirebaseAdmin } from './config/firebaseAdmin.js';
import { initMailer } from './config/mailer.js';
import { seedClinicalCatalog } from './config/seedCatalog.js';
import { getJwtSecret } from './config/security.js';

import authRoutes from './routes/authRoutes.js';
import clinicalRoutes from './routes/clinicalRoutes.js';
import referralRoutes from './routes/referralRoutes.js';
import patientRoutes from './routes/patientRoutes.js';
import appointmentRoutes from './routes/appointmentRoutes.js';
import centresRoutes from './routes/centresRoutes.js';
import draftsRoutes from './routes/draftsRoutes.js';
import clinicianRoutes from './routes/clinicianRoutes.js';
import attachmentsRoutes from './routes/attachmentsRoutes.js';
import filesRoutes from './routes/filesRoutes.js';
import resultsRoutes from './routes/resultsRoutes.js';
import notificationsRoutes from './routes/notificationsRoutes.js';
import pushRoutes from './routes/pushRoutes.js';
import supportRoutes from './routes/supportRoutes.js';
import telemetryRoutes from './routes/telemetryRoutes.js';
import earningsRoutes from './routes/earningsRoutes.js';
import payoutsRoutes from './routes/payoutsRoutes.js';

// Load environment variables
dotenv.config();

const app = express();
const PORT = process.env.PORT || 6000;

// Disable Express ETags so CDNs/proxies never cache /api answers (N1)
app.set('etag', false);

// Enable CORS (explicit origin allowlist) and JSON body parser
const defaultAllowedOrigins = [
  'http://localhost:5173',
  'http://127.0.0.1:5173',
  'http://localhost:4173',
  'https://resqhealth.africa',
  'https://www.ref.resqhealth.africa',
  'https://ref.resqhealth.africa',
  'https://www.resqhealth.africa',
  'https://resq-website-dusky.vercel.app',
  'https://resq-client.vercel.app',
  'https://resqclinician-rouge.vercel.app',
];
const vercelHostOrigins = [
  process.env.VERCEL_URL ? `https://${process.env.VERCEL_URL}` : '',
  process.env.VERCEL_BRANCH_URL ? `https://${process.env.VERCEL_BRANCH_URL}` : '',
  process.env.VERCEL_PROJECT_PRODUCTION_URL
    ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}`
    : '',
].filter(Boolean);
const envAllowedOrigins = [
  ...(process.env.CORS_ORIGINS || '').split(','),
  process.env.LANDING_PAGE_URL || '',
  process.env.FRONTEND_URL || '',
  process.env.CLINICIAN_PORTAL_URL || '',
  ...vercelHostOrigins,
]
  .map((o) => o.trim().replace(/\/+$/, ''))
  .filter(Boolean);
const allowedOrigins = new Set([...defaultAllowedOrigins, ...envAllowedOrigins]);
const allowedOriginPatterns = [
  /^https:\/\/([a-z0-9-]+\.)?resqhealth\.africa$/,
  /^https:\/\/(?:resq-website|resqclinician|refbyresq)(?:-[a-z0-9-]+)?\.vercel\.app$/,
];

app.use(
  cors((req, callback) => {
    const origin = (req.headers.origin || '').replace(/\/+$/, '');
    const host = (req.headers['x-forwarded-host'] || req.headers.host || '').split(',')[0].trim();
    const isSameOrigin = Boolean(
      origin && host && (origin === `https://${host}` || origin === `http://${host}`)
    );

    if (
      !origin ||
      isSameOrigin ||
      allowedOrigins.has(origin) ||
      allowedOriginPatterns.some((pattern) => pattern.test(origin))
    ) {
      return callback(null, {
        origin: true,
        credentials: true,
        methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
        allowedHeaders: ['Content-Type', 'Authorization', 'Idempotency-Key', 'X-Request-Id'],
      });
    }

    return callback(new Error(`CORS origin not allowed: ${origin}`));
  })
);

// Prevent caching of any API payload
app.use('/api', (req, res, next) => {
  if (!req.path.startsWith('/files/public/')) {
    res.setHeader('Cache-Control', 'no-store');
  }
  next();
});

app.use(express.json({ limit: '2mb' }));
app.use(express.urlencoded({ extended: true }));

// Geo endpoint (local dev parity with api/geo.js)
app.get('/api/geo', (req, res) => {
  const raw = req.headers['x-vercel-ip-country'];
  const country = typeof raw === 'string' && /^[A-Z]{2}$/.test(raw) ? raw : null;
  res.status(200).json({ country });
});

// Health Check
app.get('/api/health', (req, res) => {
  const dbStatus = mongoose.connection.readyState;
  const dbStatusMap = {
    0: 'disconnected',
    1: 'connected',
    2: 'connecting',
    3: 'disconnecting',
  };
  res.status(200).json({
    status: 'online',
    service: 'RefByResQ Clinician Authentication & Clinical Server',
    environment: process.env.NODE_ENV || 'development',
    database: dbStatusMap[dbStatus] || 'unknown',
    hasMongoUri: !!process.env.MONGODB_URI,
    timestamp: new Date().toISOString(),
  });
});

// Authentication & Clinical Routes
app.use('/api/auth', authRoutes);
app.use('/api/clinical', clinicalRoutes);
app.use('/api/referrals', referralRoutes);
app.use('/api/patients', patientRoutes);
app.use('/api/v1/appointments', appointmentRoutes);
app.use('/api/appointments', appointmentRoutes);

// Phase 3-7 Routes
app.use('/api/centres', centresRoutes);
app.use('/api/drafts', draftsRoutes);
app.use('/api/clinician', clinicianRoutes);
app.use('/api/attachments', attachmentsRoutes);
app.use('/api/files', filesRoutes);
app.use('/api/results', resultsRoutes);
app.use('/api/notifications', notificationsRoutes);
app.use('/api/push', pushRoutes);
app.use('/api/support', supportRoutes);
app.use('/api/telemetry', telemetryRoutes);
app.use('/api/earnings', earningsRoutes);
app.use('/api/payouts', payoutsRoutes);

// 404 Handler for undefined routes
app.use((req, res) => {
  res.status(404).json({ success: false, message: `Route not found: ${req.originalUrl}` });
});

// Global Error Handler
app.use((err, req, res, next) => {
  console.error('Server error:', err);
  if (err?.code === 'LIMIT_FILE_SIZE') {
    return res.status(413).json({ success: false, message: 'That file is too large.' });
  }
  res.status(err.status || 500).json({
    success: false,
    message: err.message || 'Internal Server Error',
  });
});

// Bootstrap Database, Cache, and Services (Persistent environments only)
const startServer = async () => {
  console.log('🔄 Initializing RefByResQ Backend Services...');

  // Verify required JWT secret up front (F5)
  getJwtSecret();

  // 1. Connect MongoDB & Seed Clinical Catalog
  await connectDB();
  await seedClinicalCatalog();

  // 2. Initialize Redis
  initRedis();

  // 3. Initialize Firebase Admin
  initFirebaseAdmin();

  // 4. Initialize Gmail SMTP Mailer
  initMailer();

  // 5. Start HTTP Server
  app.listen(PORT, () => {
    console.log(`=========================================`);
    console.log(`🚀 RefByResQ Server Online!`);
    console.log(`📡 Port: ${PORT}`);
    console.log(`🔗 Health Check: http://localhost:${PORT}/api/health`);
    console.log(`=========================================`);
  });
};

if (!process.env.VERCEL && process.env.NODE_ENV !== 'test' && !process.env.NO_LISTEN) {
  startServer();
}

export default app;
