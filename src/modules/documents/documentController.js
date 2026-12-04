import { Document } from '../../models/Document.js';
import { Folder } from '../../models/Folder.js';
import { Project } from '../../models/Project.js';
import fs from 'fs';
import path from 'path';
import { ROLES } from '../../config/constants.js';
import logger from '../../utils/logger.js';
import { isAdminOrPMRole } from '../../utils/permissions.js';

export const getDocuments = async (req, res, next) => {
  try {
    const { projectId, folderId, search } = req.query;
    const query = { organizationId: req.organizationId };

    if (projectId) query.projectId = projectId;
    if (folderId !== undefined) query.folderId = folderId || null;

    if (search) {
      query.$or = [
        { name: { $regex: search, $options: 'i' } },
        { originalName: { $regex: search, $options: 'i' } },
      ];
    }

    const isPaginated = req.query.page !== undefined || req.query.limit !== undefined;
    const safePage = Math.max(1, parseInt(req.query.page, 10) || 1);
    const safeLimit = Math.min(100, Math.max(1, parseInt(req.query.limit, 10) || 12));
    const skip = (safePage - 1) * safeLimit;

    let docQuery = Document.find(query)
      .populate('uploadedById', 'name email employeeId')
      .populate('projectId', 'name key')
      .sort({ createdAt: -1 });

    if (isPaginated) {
      docQuery = docQuery.skip(skip).limit(safeLimit);
    }

    const [docs, totalDocs, folders] = await Promise.all([
      docQuery,
      Document.countDocuments(query),
      Folder.find({
        organizationId: req.organizationId,
        ...(projectId ? { projectId } : {}),
      }).sort({ name: 1 }),
    ]);

    res.json({
      success: true,
      data: {
        documents: docs,
        folders,
      },
      pagination: {
        page: isPaginated ? safePage : 1,
        limit: isPaginated ? safeLimit : totalDocs,
        total: totalDocs,
        pages: isPaginated ? (Math.ceil(totalDocs / safeLimit) || 1) : 1,
      },
    });
  } catch (err) {
    next(err);
  }
};

export const createFolder = async (req, res, next) => {
  try {
    const { name, projectId, parentId } = req.body;

    const folder = await Folder.create({
      organizationId: req.organizationId,
      name,
      projectId: projectId || undefined,
      parentId: parentId || null,
      createdBy: req.user._id,
    });

    res.status(201).json({
      success: true,
      message: 'Folder created successfully',
      data: folder,
    });
  } catch (err) {
    next(err);
  }
};

export const uploadDocument = async (req, res, next) => {
  try {
    const { name, projectId, folderId, description, category } = req.body;
    let fileUrl = 'https://res.cloudinary.com/demo/image/upload/sample.jpg';
    let originalName = 'uploaded_document.pdf';
    let fileType = 'application/pdf';
    let fileSize = 1024 * 1024 * 1.5;

    if (req.file) {
      originalName = req.file.originalname;
      fileType = req.file.mimetype;
      fileSize = req.file.size;
      fileUrl = `/uploads/${req.file.filename}`;
    }

    const doc = await Document.create({
      organizationId: req.organizationId,
      projectId: projectId || undefined,
      folderId: folderId || null,
      name: name || originalName,
      originalName,
      fileUrl,
      fileType,
      fileSize,
      description: description || '',
      category: category || 'General',
      uploadedById: req.user._id,
    });

    const populated = await Document.findById(doc._id)
      .populate('uploadedById', 'name email')
      .populate('projectId', 'name key');

    res.status(201).json({
      success: true,
      message: 'Document uploaded successfully',
      data: populated,
    });
  } catch (err) {
    next(err);
  }
};

export const updateDocument = async (req, res, next) => {
  try {
    const doc = await Document.findOne({
      _id: req.params.id,
      organizationId: req.organizationId,
    });

    if (!doc) {
      return res.status(404).json({ success: false, message: 'Document not found.' });
    }

    const isOwner = String(doc.uploadedById) === String(req.user._id);
    if (!isOwner && !isAdminOrPMRole(req.user)) {
      return res.status(403).json({
        success: false,
        message: 'Only the uploader, a Project Manager, or an Administrator can edit this document.',
      });
    }

    if (req.body.name !== undefined && !String(req.body.name).trim()) {
      return res.status(400).json({ success: false, message: 'Document name is required.' });
    }

    const fields = ['name', 'description', 'category', 'folderId'];
    const changedFields = [];
    fields.forEach((f) => {
      if (req.body[f] !== undefined) {
        const val = f === 'name' ? String(req.body[f]).trim() : f === 'folderId' ? (req.body[f] || null) : req.body[f];
        if (String(doc[f] ?? '') !== String(val ?? '')) {
          changedFields.push(f);
        }
        doc[f] = val;
      }
    });

    await doc.save();

    const populated = await Document.findById(doc._id)
      .populate('uploadedById', 'name email')
      .populate('projectId', 'name key');

    logger.info({
      reqId: req.id,
      user: req.user._id,
      role: req.user.role,
      action: 'updateDocument',
      entity: 'Document',
      outcome: 'ok',
      msg: `Updated document ${doc._id} fields: [${changedFields.join(', ') || 'none'}]`,
    });

    res.json({
      success: true,
      message: 'Document updated successfully.',
      data: populated,
    });
  } catch (err) {
    next(err);
  }
};

export const deleteDocument = async (req, res, next) => {
  try {
    const doc = await Document.findOneAndDelete({
      _id: req.params.id,
      organizationId: req.organizationId,
    });

    if (!doc) {
      return res.status(404).json({ success: false, message: 'Document not found.' });
    }

    res.json({
      success: true,
      message: 'Document deleted successfully',
    });
  } catch (err) {
    next(err);
  }
};
