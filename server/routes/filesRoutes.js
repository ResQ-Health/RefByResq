import express from 'express';
import { servePublicFile, serveSignedFile } from '../controllers/phase3Controller.js';

const router = express.Router();

router.get('/public/:fileId', servePublicFile);
router.get('/:fileId', serveSignedFile);

export default router;
