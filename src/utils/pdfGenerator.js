import PDFDocument from 'pdfkit';
import { getMapped4Stages } from './stageMapper.js';

/**
 * Generates an A4 PDF summary for a Solution Proposal using PDFKit
 * Returns a Promise that resolves to a Buffer.
 */
export function generateProposalPdfBuffer(proposal, documents = [], history = []) {
  return new Promise((resolve, reject) => {
    try {
      const doc = new PDFDocument({
        size: 'A4',
        margins: { top: 40, bottom: 40, left: 40, right: 40 },
        bufferPages: true,
      });

      const chunks = [];
      doc.on('data', (chunk) => chunks.push(chunk));
      doc.on('end', () => resolve(Buffer.concat(chunks)));
      doc.on('error', (err) => reject(err));

      const { stage1, stage2, stage3, stage4 } = getMapped4Stages(proposal);
      const pageWidth = doc.page.width - 80; // 595.28 - 80 = 515.28
      const leftX = 40;

      // Brand / Title Header
      doc.rect(leftX, doc.y, pageWidth, 42).fill('#1E293B');
      doc.fillColor('#FFFFFF')
        .font('Helvetica-Bold')
        .fontSize(14)
        .text('PROJECTHUB  |  SOLUTION PROPOSAL SUMMARY', leftX + 14, doc.y - 32, { width: pageWidth - 28 });
      doc.moveDown(1.5);

      // Proposal Summary Bar
      const summaryStartY = doc.y;
      doc.rect(leftX, summaryStartY, pageWidth, 56).fill('#F8FAFC').stroke('#E2E8F0');
      doc.fillColor('#0F172A').fontSize(12).font('Helvetica-Bold')
        .text(proposal.title || 'Untitled Proposal', leftX + 12, summaryStartY + 10, { width: pageWidth - 140 });

      // Badges (Proposal ID & Status)
      const badgeY = summaryStartY + 10;
      doc.rect(leftX + pageWidth - 120, badgeY, 110, 18).fill('#EEF2F6').stroke('#CBD5E1');
      doc.fillColor('#334155').fontSize(9).font('Helvetica-Bold')
        .text(`${proposal.proposalId || 'SP-000'} | ${proposal.status || 'Draft'}`, leftX + pageWidth - 116, badgeY + 4, { width: 102, align: 'center' });

      doc.fillColor('#64748B').fontSize(9).font('Helvetica')
        .text(`Priority: ${proposal.priority || 'Medium'}   |   Category: ${proposal.category || 'General'}   |   Created: ${proposal.createdAt ? new Date(proposal.createdAt).toLocaleDateString() : 'N/A'}`, leftX + 12, summaryStartY + 32, { width: pageWidth - 24 });

      doc.y = summaryStartY + 68;

      // 2-Column Info Grid (Hierarchy, Project, Subproject, Sponsor & Governance)
      const infoBoxY = doc.y;
      const colWidth = (pageWidth - 10) / 2;
      const snap = proposal.classificationSnapshot || {};
      const proj = proposal.projectId || {};
      const sub = proposal.subprojectId || {};

      const pgCode = snap.practiceGroupCode || proj.practiceGroup?.code || '';
      const pgName = snap.practiceGroupName || proj.practiceGroup?.name || '';
      const fnCode = snap.functionCode || proj.function?.code || '';
      const fnName = snap.functionName || proj.function?.name || '';
      const progCode = snap.programCode || proj.program?.code || '';
      const progName = snap.programName || proj.program?.name || '';
      const pKey = snap.projectKey || proj.key || '';
      const pName = snap.projectName || proj.name || 'N/A';
      const subCode = snap.subprojectCode || sub.code || '';
      const subName = snap.subprojectName || sub.name || '';

      const formatPair = (c, n) => (c && n ? `${c} – ${n}` : c || n || '—');
      const projectDisplay = pKey ? `${pKey} · ${pName}` : pName;
      const subprojectDisplay = formatPair(subCode, subName);

      doc.rect(leftX, infoBoxY, pageWidth, 122).fill('#FFFFFF').stroke('#E2E8F0');

      // Left Column
      const cellOpts = { width: colWidth - 14, lineBreak: false, ellipsis: true };
      doc.fillColor('#64748B').fontSize(7.5).font('Helvetica')
        .text('PROJECT:', leftX + 10, infoBoxY + 8)
        .fillColor('#0F172A').font('Helvetica-Bold').fontSize(8.5)
        .text(projectDisplay, leftX + 10, infoBoxY + 17, cellOpts)
        .fillColor('#64748B').font('Helvetica').fontSize(7.5)
        .text('SUB PROJECT:', leftX + 10, infoBoxY + 31)
        .fillColor('#0F172A').font('Helvetica-Bold').fontSize(8.5)
        .text(subprojectDisplay, leftX + 10, infoBoxY + 40, cellOpts)
        .fillColor('#64748B').font('Helvetica').fontSize(7.5)
        .text('PRACTICE GROUP:', leftX + 10, infoBoxY + 54)
        .fillColor('#0F172A').font('Helvetica-Bold').fontSize(8.5)
        .text(formatPair(pgCode, pgName), leftX + 10, infoBoxY + 63, cellOpts)
        .fillColor('#64748B').font('Helvetica').fontSize(7.5)
        .text('FUNCTION:', leftX + 10, infoBoxY + 77)
        .fillColor('#0F172A').font('Helvetica-Bold').fontSize(8.5)
        .text(formatPair(fnCode, fnName), leftX + 10, infoBoxY + 86, cellOpts)
        .fillColor('#64748B').font('Helvetica').fontSize(7.5)
        .text('CLIENT:', leftX + 10, infoBoxY + 100)
        .fillColor('#0F172A').font('Helvetica-Bold').fontSize(8.5)
        .text(proposal.clientName || proj.clientName || '—', leftX + 10, infoBoxY + 109, cellOpts);

      // Right Column
      const rightX = leftX + colWidth + 10;
      doc.fillColor('#64748B').fontSize(7.5).font('Helvetica')
        .text('PROGRAM:', rightX, infoBoxY + 8)
        .fillColor('#0F172A').font('Helvetica-Bold').fontSize(8.5)
        .text(formatPair(progCode, progName), rightX, infoBoxY + 17, cellOpts)
        .fillColor('#64748B').font('Helvetica').fontSize(7.5)
        .text('PROPOSED BY:', rightX, infoBoxY + 31)
        .fillColor('#0F172A').font('Helvetica-Bold').fontSize(8.5)
        .text(`${proposal.proposedById?.name || 'N/A'} (${proposal.proposedById?.email || ''})`, rightX, infoBoxY + 40, cellOpts)
        .fillColor('#64748B').font('Helvetica').fontSize(7.5)
        .text('PROJECT MANAGER:', rightX, infoBoxY + 54)
        .fillColor('#0F172A').font('Helvetica-Bold').fontSize(8.5)
        .text(`${proposal.projectManagerId?.name || 'N/A'} (${proposal.projectManagerId?.email || ''})`, rightX, infoBoxY + 63, cellOpts)
        .fillColor('#64748B').font('Helvetica').fontSize(7.5)
        .text('CREATED DATE:', rightX, infoBoxY + 77)
        .fillColor('#0F172A').font('Helvetica-Bold').fontSize(8.5)
        .text(proposal.createdAt ? new Date(proposal.createdAt).toLocaleDateString() : '—', rightX, infoBoxY + 86, cellOpts)
        .fillColor('#64748B').font('Helvetica').fontSize(7.5)
        .text('SUBMISSION / APPROVAL DATE:', rightX, infoBoxY + 100)
        .fillColor('#0F172A').font('Helvetica-Bold').fontSize(8.5)
        .text(proposal.submissionDate ? new Date(proposal.submissionDate).toLocaleDateString() : (proposal.updatedAt ? new Date(proposal.updatedAt).toLocaleDateString() : '—'), rightX, infoBoxY + 109, cellOpts);

      doc.y = infoBoxY + 134;

      // Section Renderer Helper
      const renderStageSection = (title, items) => {
        if (doc.y > 680) doc.addPage();

        const secStartY = doc.y;
        doc.rect(leftX, secStartY, pageWidth, 22).fill('#F1F5F9');
        doc.fillColor('#1E293B').font('Helvetica-Bold').fontSize(10)
          .text(title, leftX + 8, secStartY + 6);
        doc.y = secStartY + 28;

        for (const item of items) {
          if (doc.y > 720) doc.addPage();
          doc.fillColor('#475569').font('Helvetica-Bold').fontSize(8.5)
            .text(item.label.toUpperCase(), leftX + 8);
          doc.fillColor('#1E293B').font('Helvetica').fontSize(8.5)
            .text(item.value || 'Not provided', leftX + 8, doc.y + 2, { width: pageWidth - 16, lineGap: 2 });
          doc.moveDown(0.6);
        }
        doc.moveDown(0.4);
      };

      // 4 Stages
      renderStageSection('STAGE 1: PROBLEM & ROOT CAUSE', [
        { label: 'Problem / Pain Point', value: stage1.painPoint },
        { label: 'Business Impact', value: stage1.businessImpact },
        { label: 'Root Cause Analysis', value: stage1.rootCause },
      ]);

      renderStageSection('STAGE 2: PROPOSED SOLUTION', [
        { label: 'Solution Overview', value: stage2.solutionOverview },
        { label: 'Technical Approach & Architecture', value: stage2.technicalApproach },
        { label: 'Alternatives Considered', value: stage2.alternativesConsidered },
      ]);

      renderStageSection('STAGE 3: IMPLEMENTATION & RISKS', [
        { label: 'Key Risks & Mitigation Strategy', value: stage3.keyRisks },
        { label: 'Implementation Steps / Milestones', value: stage3.implementationPlan },
      ]);

      renderStageSection('STAGE 4: RESOURCES, TIMELINE & BENEFITS', [
        { label: 'Estimated Effort & Budget', value: stage4.estimatedEffort },
        { label: 'Target Timeline & Rollout Schedule', value: stage4.timeline },
        { label: 'Expected ROI & Business Benefits', value: stage4.expectedROI },
      ]);

      // Approval & Audit History (always rendered, even before formal decisions)
      if (doc.y > 660) doc.addPage();
      const histY = doc.y;
      doc.rect(leftX, histY, pageWidth, 22).fill('#F1F5F9');
      doc.fillColor('#1E293B').font('Helvetica-Bold').fontSize(10)
        .text('APPROVAL & AUDIT HISTORY', leftX + 8, histY + 6);
      doc.y = histY + 28;

      const hWidths = [92, 95, 75, 105, 136];
      const hX = [
        leftX + 6,
        leftX + 100,
        leftX + 198,
        leftX + 276,
        leftX + 384,
      ];

      // Table Header
      const hdrY = doc.y;
      doc.fillColor('#64748B').font('Helvetica-Bold').fontSize(8);
      doc.text('DATE', hX[3], hdrY, { width: hWidths[3] });
      doc.text('ACTION', hX[0], hdrY, { width: hWidths[0] });
      doc.text('BY', hX[1], hdrY, { width: hWidths[1] });
      doc.text('ROLE', hX[2], hdrY, { width: hWidths[2] });
      doc.text('COMMENT / REASON', hX[4], hdrY, { width: hWidths[4] });
      doc.y = hdrY + 14;
      doc.strokeColor('#E2E8F0').lineWidth(0.5).moveTo(leftX, doc.y).lineTo(leftX + pageWidth, doc.y).stroke();
      doc.y += 6;

      if (history && history.length > 0) {
        for (const h of history.slice(0, 15)) {
          const actionText = String(h.action || '—');
          const byText = String(h.userId?.name || h.userRole || 'User');
          const roleText = String(h.userRole || '—');
          const dateText = h.timestamp ? new Date(h.timestamp).toLocaleString() : '—';
          const commentText = String(h.comment || h.metadata?.reason || '—');

          doc.font('Helvetica').fontSize(7.5);
          const rowHeight = Math.max(
            doc.heightOfString(actionText, { width: hWidths[0] }),
            doc.heightOfString(byText, { width: hWidths[1] }),
            doc.heightOfString(roleText, { width: hWidths[2] }),
            doc.heightOfString(dateText, { width: hWidths[3] }),
            doc.heightOfString(commentText, { width: hWidths[4] }),
            10
          );

          if (doc.y + rowHeight > doc.page.height - 60) doc.addPage();

          const rowY = doc.y;
          doc.fillColor('#1E293B').font('Helvetica').fontSize(7.5);
          doc.text(actionText, hX[0], rowY, { width: hWidths[0] });
          doc.text(byText, hX[1], rowY, { width: hWidths[1] });
          doc.text(roleText, hX[2], rowY, { width: hWidths[2] });
          doc.text(dateText, hX[3], rowY, { width: hWidths[3] });
          doc.text(commentText, hX[4], rowY, { width: hWidths[4] });
          doc.y = rowY + rowHeight + 6;
        }
      } else {
        doc.fillColor('#64748B').font('Helvetica-Oblique').fontSize(8.5)
          .text('No decisions or audit events recorded yet.', leftX + 8, doc.y);
        doc.moveDown(0.5);
      }
      doc.moveDown(0.5);

      // Attached Documents
      if (documents && documents.length > 0) {
        if (doc.y > 680) doc.addPage();
        const docHeadY = doc.y;
        doc.rect(leftX, docHeadY, pageWidth, 22).fill('#F1F5F9');
        doc.fillColor('#1E293B').font('Helvetica-Bold').fontSize(10)
          .text(`ATTACHED DOCUMENTS (${documents.length})`, leftX + 8, docHeadY + 6);
        doc.y = docHeadY + 28;

        for (const d of documents) {
          if (doc.y > 740) doc.addPage();
          const categoryLabel = d.category === 'PROBLEM_STATEMENT' ? 'Problem Statement Doc' : 'Solution Doc';
          const sizeKb = d.fileSize ? `${Math.round(d.fileSize / 1024)} KB` : '';
          doc.fillColor('#1E293B').font('Helvetica-Bold').fontSize(8)
            .text(`• ${d.originalName || d.fileName}`, leftX + 8);
          doc.fillColor('#64748B').font('Helvetica').fontSize(7.5)
            .text(`  Category: ${categoryLabel}  |  Size: ${sizeKb}  |  Uploaded: ${d.createdAt ? new Date(d.createdAt).toLocaleDateString() : 'N/A'}`, leftX + 8, doc.y + 1);
          doc.moveDown(0.4);
        }
      }

      // Running Headers and Footers on All Pages (disable bottom margin during footer draw so PDFKit never spawns blank overflow pages)
      const pages = doc.bufferedPageRange();
      for (let i = 0; i < pages.count; i++) {
        doc.switchToPage(i);
        const origBottom = doc.page.margins.bottom;
        const origTop = doc.page.margins.top;
        doc.page.margins.top = 0;
        doc.page.margins.bottom = 0;

        // Header
        doc.fillColor('#94A3B8').fontSize(7).font('Helvetica')
          .text('PROJECTHUB SOLUTION PROPOSAL', leftX, 18, { width: pageWidth / 2, align: 'left', lineBreak: false })
          .text(`ID: ${proposal.proposalId || 'SP-000'}`, leftX + pageWidth / 2, 18, { width: pageWidth / 2, align: 'right', lineBreak: false });
        doc.strokeColor('#E2E8F0').lineWidth(0.5).moveTo(leftX, 29).lineTo(leftX + pageWidth, 29).stroke();

        // Footer
        doc.strokeColor('#E2E8F0').lineWidth(0.5).moveTo(leftX, doc.page.height - 32).lineTo(leftX + pageWidth, doc.page.height - 32).stroke();
        doc.fillColor('#94A3B8').fontSize(7).font('Helvetica')
          .text('Confidential - For Internal Use Only', leftX, doc.page.height - 24, { width: pageWidth / 2, align: 'left', lineBreak: false })
          .text(`Page ${i + 1} of ${pages.count}`, leftX + pageWidth / 2, doc.page.height - 24, { width: pageWidth / 2, align: 'right', lineBreak: false });

        doc.page.margins.top = origTop;
        doc.page.margins.bottom = origBottom;
      }

      doc.end();
    } catch (err) {
      reject(err);
    }
  });
}
