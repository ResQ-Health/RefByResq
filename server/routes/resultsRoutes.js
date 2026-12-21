import express from 'express';
import { protect } from '../middleware/authMiddleware.js';
import {
  listResults,
  getResultById,
  reviewResult,
  acknowledgeResult,
} from '../controllers/resultsController.js';

const router = express.Router();

router.get('/', protect, listResults);
router.get('/:id', protect, getResultById);
router.post('/:id/review', protect, reviewResult);
router.post('/:id/acknowledge', protect, acknowledgeResult);

export default router;
