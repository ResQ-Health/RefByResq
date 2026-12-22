import express from 'express';
import { protect } from '../middleware/authMiddleware.js';
import { getEarnings } from '../controllers/earningsController.js';

const router = express.Router();

router.get('/', protect, getEarnings);

export default router;
