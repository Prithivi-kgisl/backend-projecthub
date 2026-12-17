import mongoose from 'mongoose';
import dotenv from 'dotenv';
import path from 'path';
import { maskMongoUri, validateMongoUri } from '../src/config/db.js';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

dotenv.config({ path: path.resolve(__dirname, '../.env') });

import { SolutionProposal } from '../src/models/SolutionProposal.js';
import { ProblemStatement } from '../src/models/ProblemStatement.js';
import { Counter } from '../src/models/Counter.js';

async function migrate() {
  const mongoUri = process.env.MONGODB_URI;
  if (!validateMongoUri(mongoUri)) {
    console.error('MONGODB_URI is missing or invalid. Set it in server/.env');
    process.exit(1);
  }
  console.log('Connecting to MongoDB at:', maskMongoUri(mongoUri));
  await mongoose.connect(mongoUri);

  const isDryRun = process.argv.includes('--dry-run');
  console.log(`Starting migration (Dry Run: ${isDryRun})...`);

  // 1. Proposals
  const proposals = await SolutionProposal.find().sort({ createdAt: 1 });
  console.log(`Found ${proposals.length} proposals.`);

  const proposalMap = {};
  let pSeq = 0;

  for (const p of proposals) {
    pSeq++;
    const oldId = p.proposalId;
    const newId = `SP-${String(pSeq).padStart(3, '0')}`;
    proposalMap[oldId] = { newId, seq: pSeq, docId: p._id.toString() };

    console.log(`Proposal: ${oldId} -> ${newId} (seq: ${pSeq})`);
    if (!isDryRun) {
      await SolutionProposal.updateOne(
        { _id: p._id },
        { $set: { proposalId: newId, seq: pSeq } }
      );
    }
  }

  // 2. Problem Statements
  const statements = await ProblemStatement.find().sort({ createdAt: 1 });
  console.log(`Found ${statements.length} problem statements.`);

  const statementMap = {};
  let sSeq = 0;

  for (const s of statements) {
    sSeq++;
    const oldId = s.statementId;
    const newId = `PS-${String(sSeq).padStart(3, '0')}`;
    statementMap[oldId] = { newId, seq: sSeq, docId: s._id.toString() };

    console.log(`Statement: ${oldId} -> ${newId} (seq: ${sSeq})`);
    if (!isDryRun) {
      await ProblemStatement.updateOne(
        { _id: s._id },
        { $set: { statementId: newId, seq: sSeq } }
      );
    }
  }

  // 3. Counter records
  if (!isDryRun) {
    await Counter.findOneAndUpdate(
      { _id: 'proposal' },
      { $set: { seq: pSeq } },
      { upsert: true, new: true }
    );
    await Counter.findOneAndUpdate(
      { _id: 'problem_statement' },
      { $set: { seq: sSeq } },
      { upsert: true, new: true }
    );
    console.log(`Counters set: proposal=${pSeq}, problem_statement=${sSeq}`);

    // Save migration map
    const dataDir = path.resolve(__dirname, '../data');
    if (!fs.existsSync(dataDir)) {
      fs.mkdirSync(dataDir, { recursive: true });
    }
    const mapPath = path.join(dataDir, 'id_migration_map.json');
    fs.writeFileSync(mapPath, JSON.stringify({ proposals: proposalMap, statements: statementMap }, null, 2));
    console.log(`Saved migration mapping to ${mapPath}`);
  }

  await mongoose.disconnect();
  console.log('Migration completed successfully.');
}

migrate().catch(err => {
  console.error('Migration failed:', err);
  process.exit(1);
});
