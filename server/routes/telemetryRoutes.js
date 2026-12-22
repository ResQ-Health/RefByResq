import express from 'express';
import { recordTelemetry } from '../controllers/supportTelemetryController.js';

const router = express.Router();

router.post('/', recordTelemetry);

export default router;
