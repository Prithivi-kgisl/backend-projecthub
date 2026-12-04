import express from 'express';
import {
  getIssues,
  getIssueById,
  createIssue,
  quickCreateIssue,
  updateIssue,
  addIssueComment,
  deleteIssue,
} from './issueController.js';
import { protect } from '../../middleware/authMiddleware.js';

const router = express.Router();

router.use(protect);

router.get('/', getIssues);
router.post('/quick', quickCreateIssue);
router.post('/', createIssue);
router.get('/:id', getIssueById);
router.put('/:id', updateIssue);
router.post('/:id/comments', addIssueComment);
router.delete('/:id', deleteIssue);

export default router;
