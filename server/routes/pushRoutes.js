import express from 'express';
import { protect } from '../middleware/authMiddleware.js';
import {
  getPushPublicKey,
  subscribePush,
  unsubscribePush,
} from '../controllers/resultsController.js';

const router = express.Router();

router.get('/key', protect, getPushPublicKey);
router.post('/subscribe', protect, subscribePush);
router.post('/unsubscribe', protect, unsubscribePush);

export default router;
