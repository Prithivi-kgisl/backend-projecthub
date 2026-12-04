import path from 'path';
import { fileURLToPath } from 'url';
import { jest } from '@jest/globals';
import { generateProposalPdfBuffer } from '../../src/utils/pdfGenerator.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export const emailCalls = [];

export function resetEmailCalls() {
  emailCalls.length = 0;
}

let cachedApp = null;

/**
 * Returns the Express app with SMTP/emailService mocked in-memory
 * so tests can verify email call counts without hitting real SMTP.
 */
export async function getTestApp() {
  if (cachedApp) return cachedApp;

  const emailServicePath = path.resolve(__dirname, '../../src/services/emailService.js');

  jest.unstable_mockModule(emailServicePath, () => ({
    generateProposalPdfBuffer,
    sendFinalApprovalEmail: jest.fn(async ({ proposal, pmUser, clientEmail, directorEmail, solutionDocs = [] }) => {
      const recipients = [];
      if (pmUser?.email) recipients.push(pmUser.email);
      if (clientEmail) recipients.push(clientEmail);
      if (directorEmail) recipients.push(directorEmail);
      else if (process.env.DIRECTOR_EMAIL) recipients.push(process.env.DIRECTOR_EMAIL);

      const uniqueRecipients = [...new Set(recipients)];
      const pdfBuffer = await generateProposalPdfBuffer(proposal, solutionDocs);
      const pdfFileName = `${proposal.proposalId}_Approval_Summary.pdf`;

      const record = {
        proposalId: proposal.proposalId,
        proposalMongoId: String(proposal._id),
        recipients: uniqueRecipients,
        pdfFileName,
        pdfSize: pdfBuffer.length,
        calledAt: new Date(),
      };
      emailCalls.push(record);

      return {
        success: true,
        simulated: true,
        sentAt: new Date(),
        recipients: uniqueRecipients,
        missingRoles: [],
        pdfFileName,
        pdfSize: pdfBuffer.length,
      };
    }),
  }));

  const { default: app } = await import('../../src/app.js');
  cachedApp = app;
  return cachedApp;
}

