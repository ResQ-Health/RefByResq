import express from 'express';
import { protect } from '../middleware/authMiddleware.js';
import { getDrafts, putDraft, deleteDraft } from '../controllers/phase3Controller.js';

const router = express.Router();

router.get('/', protect, getDrafts);
router.put('/:id', protect, putDraft);
router.delete('/:id', protect, deleteDraft);

export default router;
