import express from 'express';
import multer from 'multer';
import path from 'path';
import fs from 'fs';
import {
  getProposals,
  getProposalStats,
  createProposal,
  exportProposalsExcel,
  getProposalById,
  updateProposal,
  deleteProposal,
  submitProposal,
  reviewProposal,
  pmReview,
  adminReview,
  retryApprovalEmail,
  uploadProposalDocument,
  deleteProposalDocument,
  downloadProposalDocument,
  downloadProposalPdf,
  addProposalComment,
  importCsvData,
} from './proposalController.js';
import { protect, authorize } from '../../middleware/authMiddleware.js';

const uploadDir = path.resolve('uploads');
if (!fs.existsSync(uploadDir)) {
  fs.mkdirSync(uploadDir, { recursive: true });
}

const storage = multer.diskStorage({
  destination: (req, file, cb) => cb(null, uploadDir),
  filename: (req, file, cb) => {
    const uniqueSuffix = Date.now() + '-' + Math.round(Math.random() * 1e9);
    cb(null, 'prop-' + uniqueSuffix + path.extname(file.originalname));
  },
});

const fileFilter = (req, file, cb) => {
  const allowedExts = ['.pdf', '.doc', '.docx', '.xls', '.xlsx', '.ppt', '.pptx', '.txt', '.png', '.jpg', '.jpeg'];
  const ext = path.extname(file.originalname).toLowerCase();
  if (allowedExts.includes(ext)) {
    cb(null, true);
  } else {
    const err = new Error(`File type '${ext}' is not supported. Allowed formats: PDF, Word, Excel, PowerPoint, Text, Images.`);
    err.statusCode = 400;
    cb(err);
  }
};

const upload = multer({
  storage,
  limits: { fileSize: 10 * 1024 * 1024 }, // 10MB limit
  fileFilter,
});

const router = express.Router();

router.use(protect);

// Dashboard Stats & List
router.get('/stats', getProposalStats);
router.get('/export-excel', exportProposalsExcel);
router.get('/', getProposals);
router.post('/', createProposal);
router.post('/import-csv', importCsvData);

// Specific Proposal Operations
router.get('/:id', getProposalById);
router.put('/:id', updateProposal);
router.delete('/:id', deleteProposal);
router.post('/:id/submit', submitProposal);
router.post('/:id/review', reviewProposal);
router.post('/:id/pm-review', pmReview);
router.post('/:id/admin-review', adminReview);
router.post('/:id/retry-email', retryApprovalEmail);

// Documents & PDF
router.post('/:id/documents', upload.single('file'), uploadProposalDocument);
router.delete('/:id/documents/:docId', deleteProposalDocument);
router.get('/:id/documents/:docId/download', downloadProposalDocument);
router.get('/:id/pdf', downloadProposalPdf);

// Comments
router.post('/:id/comments', addProposalComment);

export default router;
