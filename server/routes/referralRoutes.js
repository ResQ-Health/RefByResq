import express from 'express';
import {
  createReferral,
  getReferrals,
  getReferralById,
  patchReferral,
  cancelReferral,
  bookReferral,
  payReferral,
  getClinicianAppointmentsProxy,
} from '../controllers/referralController.js';
import { protect } from '../middleware/authMiddleware.js';

const router = express.Router();

// Clinician authenticated endpoints
router.post('/', protect, createReferral);
router.get('/', protect, getReferrals);
router.get('/clinician-appointments', protect, getClinicianAppointmentsProxy);
router.patch('/:id', protect, patchReferral);
router.post('/:id/cancel', protect, cancelReferral);
router.post('/:id/book', protect, bookReferral);

// Patient / Public direct referral checkout endpoints
router.get('/:id', getReferralById);
router.post('/:id/pay', payReferral);

export default router;
