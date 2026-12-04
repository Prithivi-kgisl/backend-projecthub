import express from 'express';
import {
  getUsers,
  getUserById,
  createUser,
  updateUser,
  toggleUserStatus,
} from './userController.js';
import { protect, authorize } from '../../middleware/authMiddleware.js';
import { ROLES } from '../../config/constants.js';

const router = express.Router();

router.use(protect);

router.get('/', getUsers);
router.get('/:id', getUserById);
router.post('/', authorize(ROLES.SUPER_ADMIN, ROLES.ADMIN), createUser);
router.put('/:id', authorize(ROLES.SUPER_ADMIN, ROLES.ADMIN), updateUser);
router.patch('/:id/status', authorize(ROLES.SUPER_ADMIN, ROLES.ADMIN), toggleUserStatus);

export default router;
