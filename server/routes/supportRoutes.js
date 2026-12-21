import express from 'express';
import { protect } from '../middleware/authMiddleware.js';
import { listTickets, createTicket } from '../controllers/supportTelemetryController.js';

const router = express.Router();

router.get('/tickets', protect, listTickets);
router.post('/tickets', protect, createTicket);

export default router;
