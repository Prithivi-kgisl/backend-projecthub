import express from 'express';
import multer from 'multer';
import path from 'path';
import fs from 'fs';
import {
  getProblemStatements,
  createProblemStatement,
  getProblemStatementById,
  updateProblemStatement,
  deleteProblemStatement,
  uploadProblemStatementDocument,
  downloadProblemStatementDocument,
  deleteProblemStatementDocument,
} from './problemStatementController.js';
import { protect } from '../../middleware/authMiddleware.js';

const uploadDir = path.resolve('uploads');
if (!fs.existsSync(uploadDir)) {
  fs.mkdirSync(uploadDir, { recursive: true });
}

const storage = multer.diskStorage({
  destination: (req, file, cb) => cb(null, uploadDir),
  filename: (req, file, cb) => {
    const uniqueSuffix = Date.now() + '-' + Math.round(Math.random() * 1e9);
    cb(null, 'ps-' + uniqueSuffix + path.extname(file.originalname));
  },
});

const fileFilter = (req, file, cb) => {
  const allowedExts = ['.pdf', '.doc', '.docx', '.xls', '.xlsx', '.ppt', '.pptx', '.txt', '.png', '.jpg', '.jpeg'];
  const ext = path.extname(file.originalname).toLowerCase();
  if (allowedExts.includes(ext)) {
    cb(null, true);
  } else {
    const err = new Error(`File type '${ext}' is not supported.`);
    err.statusCode = 400;
    cb(err);
  }
};

const upload = multer({
  storage,
  limits: { fileSize: 10 * 1024 * 1024 },
  fileFilter,
});

const router = express.Router();

router.use(protect);

router.get('/', getProblemStatements);
router.post('/', createProblemStatement);
router.get('/:id', getProblemStatementById);
router.put('/:id', updateProblemStatement);
router.delete('/:id', deleteProblemStatement);

// Documents
router.post('/:id/documents', upload.single('file'), uploadProblemStatementDocument);
router.get('/:id/documents/:docId/download', downloadProblemStatementDocument);
router.delete('/:id/documents/:docId', deleteProblemStatementDocument);

export default router;
