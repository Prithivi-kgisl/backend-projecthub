import express from 'express';
import {
  getTasks,
  getTaskById,
  createTask,
  quickCreateTask,
  updateTask,
  updateTaskStatus,
  reorderTasks,
  deleteTask,
  addSubtask,
  toggleSubtask,
  updateSubtask,
  deleteSubtask,
  addTaskDependencies,
  removeTaskDependency,
  addComment,
} from './taskController.js';
import { protect } from '../../middleware/authMiddleware.js';

const router = express.Router();

router.use(protect);

router.get('/', getTasks);
router.post('/quick', quickCreateTask);
router.post('/', createTask);
router.get('/:id', getTaskById);
router.patch('/reorder', reorderTasks);
router.put('/:id', updateTask);
router.patch('/:id/status', updateTaskStatus);
router.delete('/:id', deleteTask);

// Subtasks
router.post('/:taskId/subtasks', addSubtask);
router.put('/:taskId/subtasks/:subtaskId', updateSubtask);
router.patch('/:taskId/subtasks/:subtaskId', toggleSubtask);
router.delete('/:taskId/subtasks/:subtaskId', deleteSubtask);

// Dependencies
router.post('/:id/dependencies', addTaskDependencies);
router.delete('/:id/dependencies/:prereqId', removeTaskDependency);

// Comments
router.post('/:taskId/comments', addComment);

export default router;
