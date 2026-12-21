import express from 'express';
import { protect } from '../middleware/authMiddleware.js';
import {
  getBanks,
  resolveBankAccount,
  sendBankCode,
  getBankAccount,
  saveBankAccount,
} from '../controllers/earningsController.js';

const router = express.Router();

router.get('/banks', protect, getBanks);
router.post('/bank-account/resolve', protect, resolveBankAccount);
router.post('/bank-account/code', protect, sendBankCode);
router.get('/bank-account', protect, getBankAccount);
router.put('/bank-account', protect, saveBankAccount);

export default router;
