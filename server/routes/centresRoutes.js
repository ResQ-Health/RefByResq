import express from 'express';
import { protect } from '../middleware/authMiddleware.js';
import {
  listCentres,
  getCentreSlots,
  getCentreProfile,
} from '../controllers/centresController.js';

const router = express.Router();

router.get('/', protect, listCentres);
router.get('/:providerId/slots', protect, getCentreSlots);
router.get('/:providerId', protect, getCentreProfile);

export default router;
