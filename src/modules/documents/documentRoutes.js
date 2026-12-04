import express from 'express';
import multer from 'multer';
import path from 'path';
import fs from 'fs';
import {
  getDocuments,
  createFolder,
  uploadDocument,
  updateDocument,
  deleteDocument,
} from './documentController.js';
import { protect } from '../../middleware/authMiddleware.js';

const uploadDir = path.resolve('uploads');
if (!fs.existsSync(uploadDir)) {
  fs.mkdirSync(uploadDir, { recursive: true });
}

const storage = multer.diskStorage({
  destination: (req, file, cb) => cb(null, uploadDir),
  filename: (req, file, cb) => {
    const uniqueSuffix = Date.now() + '-' + Math.round(Math.random() * 1e9);
    cb(null, uniqueSuffix + path.extname(file.originalname));
  },
});
const upload = multer({ storage, limits: { fileSize: 10 * 1024 * 1024 } });

const router = express.Router();

router.use(protect);

router.get('/', getDocuments);
router.post('/folders', createFolder);
router.post('/upload', upload.single('file'), uploadDocument);
router.put('/:id', updateDocument);
router.delete('/:id', deleteDocument);

export default router;
