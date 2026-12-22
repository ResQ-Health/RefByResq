import express from 'express';
import multer from 'multer';
import {
  register,
  verifyCode,
  resendCode,
  login,
  googleAuth,
  getMe,
  updateProfile,
  sendEmailOtp,
  verifyEmailOtp,
  sendPhoneOtp,
  verifyPhoneOtp,
  completeClinicianSetup,
  resetPassword,
  createHandoffCode,
  exchangeHandoffCode,
} from '../controllers/authController.js';
import {
  getSessions,
  deleteSession,
  logoutCurrentSession,
  logoutOtherSessions,
  sendContactCode,
  verifyContactCode,
  getPasswordStatus,
  setOrChangePassword,
  uploadProfilePhoto,
  deleteProfilePhoto,
} from '../controllers/accountController.js';
import { protect } from '../middleware/authMiddleware.js';

const router = express.Router();

const uploadPhoto = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024 },
});

router.post('/register', register);
router.post('/verify-code', verifyCode);
router.post('/resend-code', resendCode);
router.post('/login', login);
router.post('/google', googleAuth);
router.post('/email-otp/send', sendEmailOtp);
router.post('/email-otp/verify', verifyEmailOtp);
router.post('/phone-otp/send', sendPhoneOtp);
router.post('/phone-otp/verify', verifyPhoneOtp);
router.post('/complete-setup', completeClinicianSetup);
router.post('/reset-password', resetPassword);
router.post('/handoff-code', protect, createHandoffCode);
router.post('/exchange-handoff', exchangeHandoffCode);
router.get('/me', protect, getMe);
router.put('/profile', protect, updateProfile);

// Phase 6 & 7 account endpoints
router.get('/sessions', protect, getSessions);
router.delete('/sessions/:id', protect, deleteSession);
router.post('/logout', protect, logoutCurrentSession);
router.post('/logout-others', protect, logoutOtherSessions);
router.post('/contact/send', protect, sendContactCode);
router.post('/contact/verify', protect, verifyContactCode);
router.get('/password', protect, getPasswordStatus);
router.post('/password', protect, setOrChangePassword);
router.put('/profile/photo', protect, uploadPhoto.single('photo'), uploadProfilePhoto);
router.delete('/profile/photo', protect, deleteProfilePhoto);

export default router;
