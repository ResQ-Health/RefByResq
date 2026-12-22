import app from '../server/index.js';
import mongoose from 'mongoose';
import { connectDB } from '../server/config/db.js';
import { initRedis } from '../server/config/redis.js';
import { initFirebaseAdmin } from '../server/config/firebaseAdmin.js';
import { initMailer } from '../server/config/mailer.js';
import { seedClinicalCatalog } from '../server/config/seedCatalog.js';

let servicesInitialized = false;
let catalogSeeded = false;

export default async function handler(req, res) {
  if (!servicesInitialized) {
    initRedis();
    initFirebaseAdmin();
    initMailer();
    servicesInitialized = true;
  }

  if (mongoose.connection.readyState !== 1) {
    try {
      await connectDB();
    } catch (err) {
      console.error('MongoDB connection error in serverless handler:', err.message);
    }
  }

  const url = String(req.url || '');
  if (mongoose.connection.readyState !== 1 && !url.startsWith('/api/health')) {
    return res.status(503).json({
      success: false,
      message: 'Database connection unavailable. Please configure MONGODB_URI in deployment settings.',
    });
  }

  if (!catalogSeeded && mongoose.connection.readyState === 1) {
    try {
      await seedClinicalCatalog();
      catalogSeeded = true;
    } catch (err) {
      console.error('Catalog seed error in serverless handler:', err.message);
    }
  }

  return app(req, res);
}
