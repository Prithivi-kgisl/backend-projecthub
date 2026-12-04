import express from 'express';
import {
  getSubprojects,
  createSubproject,
  updateSubproject,
  toggleSubprojectStatus,
  deleteSubproject,
} from './subprojectController.js';
import { protect } from '../../middleware/authMiddleware.js';

const router = express.Router();

router.use(protect);

router.get('/', getSubprojects);
router.post('/', createSubproject);
router.put('/:id', updateSubproject);
router.patch('/:id/status', toggleSubprojectStatus);
router.delete('/:id', deleteSubproject);

export default router;
