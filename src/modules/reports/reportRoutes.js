import express from 'express';
import { getReportsData } from './reportController.js';
import { protect } from '../../middleware/authMiddleware.js';

const router = express.Router();

router.use(protect);

router.get('/', getReportsData);

export default router;
