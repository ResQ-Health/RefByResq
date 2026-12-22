import express from 'express';
import { protect } from '../middleware/authMiddleware.js';
import {
  listNotifications,
  markNotificationsRead,
  getNotificationPrefs,
  updateNotificationPrefs,
} from '../controllers/resultsController.js';

const router = express.Router();

router.get('/', protect, listNotifications);
router.post('/read', protect, markNotificationsRead);
router.get('/preferences', protect, getNotificationPrefs);
router.put('/preferences', protect, updateNotificationPrefs);

export default router;
