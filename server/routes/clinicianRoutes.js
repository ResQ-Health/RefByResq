import express from 'express';
import multer from 'multer';
import { protect } from '../middleware/authMiddleware.js';
import {
  uploadLicence,
  updateSignature,
  acceptTerms,
} from '../controllers/phase3Controller.js';

const router = express.Router();

const uploadLicenceFile = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024 },
});

const uploadSigFile = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 300 * 1024 },
});

router.post('/licence', protect, uploadLicenceFile.single('file'), uploadLicence);
router.put('/signature', protect, uploadSigFile.single('signature'), updateSignature);
router.post('/terms', protect, acceptTerms);

export default router;
