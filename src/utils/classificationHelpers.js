import mongoose from 'mongoose';
import { Project } from '../models/Project.js';
import { Subproject } from '../models/Subproject.js';
import { isNonEmptyString, safeTrim, safeUpper } from './validation.js';

export const PROJECT_KEY_REGEX = /^[A-Z0-9]{2,12}$/;
export const HIERARCHY_CODE_REGEX = /^[A-Z0-9_-]{2,20}$/;

function extractPair(obj, flatCode, flatName) {
  const rawCode = obj?.code !== undefined ? obj.code : flatCode;
  const rawName = obj?.name !== undefined ? obj.name : flatName;
  return {
    code: safeUpper(safeTrim(rawCode || '')),
    name: safeTrim(rawName || ''),
  };
}

/**
 * Validates Practice Group, Function, and Program code/name pairs directly against Project records:
 * - All three pairs required for new projects (or whenever updating classification)
 * - Codes uppercase [A-Z0-9_-], 2-20 chars
 * - Within the same parent path, one code maps to one name (case-insensitive)
 */
export async function validateProjectClassification({
  organizationId,
  practiceGroup,
  function: func,
  program,
  practiceGroupCode,
  practiceGroupName,
  functionCode,
  functionName,
  programCode,
  programName,
  excludeProjectId = null,
}) {
  const pg = extractPair(practiceGroup, practiceGroupCode, practiceGroupName);
  const fn = extractPair(func, functionCode, functionName);
  const prog = extractPair(program, programCode, programName);

  for (const [label, item] of [
    ['Practice Group', pg],
    ['Function', fn],
    ['Program', prog],
  ]) {
    if (!isNonEmptyString(item.code) || !isNonEmptyString(item.name)) {
      return {
        error: `${label} code and name are required.`,
        status: 400,
      };
    }
    if (!HIERARCHY_CODE_REGEX.test(item.code)) {
      return {
        error: `${label} code '${item.code}' must be 2-20 characters (letters, digits, hyphen, underscore).`,
        status: 400,
      };
    }
  }

  const baseFilter = { organizationId };
  if (excludeProjectId && mongoose.Types.ObjectId.isValid(excludeProjectId)) {
    baseFilter._id = { $ne: excludeProjectId };
  }

  const [existingPg, existingFn, existingProg] = await Promise.all([
    Project.findOne({ ...baseFilter, 'practiceGroup.code': pg.code })
      .select('practiceGroup')
      .lean(),
    Project.findOne({ ...baseFilter, 'practiceGroup.code': pg.code, 'function.code': fn.code })
      .select('function')
      .lean(),
    Project.findOne({
      ...baseFilter,
      'practiceGroup.code': pg.code,
      'function.code': fn.code,
      'program.code': prog.code,
    })
      .select('program')
      .lean(),
  ]);

  if (
    existingPg?.practiceGroup?.name &&
    existingPg.practiceGroup.name.toLowerCase() !== pg.name.toLowerCase()
  ) {
    return {
      error: `Practice Group code ${pg.code} already exists as '${existingPg.practiceGroup.name}'. Select it from the list or use a different code.`,
      status: 400,
    };
  }

  if (
    existingFn?.function?.name &&
    existingFn.function.name.toLowerCase() !== fn.name.toLowerCase()
  ) {
    return {
      error: `Function code ${fn.code} already exists under this Practice Group as '${existingFn.function.name}'. Select it from the list or use a different code.`,
      status: 400,
    };
  }

  if (
    existingProg?.program?.name &&
    existingProg.program.name.toLowerCase() !== prog.name.toLowerCase()
  ) {
    return {
      error: `Program code ${prog.code} already exists under this Function as '${existingProg.program.name}'. Select it from the list or use a different code.`,
      status: 400,
    };
  }

  return {
    classification: {
      practiceGroup: pg,
      function: fn,
      program: prog,
    },
  };
}

export async function validateSubprojectForProject({
  organizationId,
  projectId,
  subprojectId,
  requireActive = false,
}) {
  if (!subprojectId) return { subproject: null };
  if (!mongoose.Types.ObjectId.isValid(subprojectId)) {
    return { error: 'Invalid subproject ID.', status: 400 };
  }

  const sub = await Subproject.findOne({ _id: subprojectId, organizationId }).lean();
  if (!sub) {
    return { error: 'Selected subproject was not found.', status: 400 };
  }

  if (String(sub.projectId) !== String(projectId)) {
    return { error: 'Selected subproject does not belong to the selected project.', status: 400 };
  }

  if (requireActive && sub.status === 'Inactive') {
    return { error: 'Selected subproject is inactive.', status: 400 };
  }

  return { subproject: sub };
}

export async function findProjectIdsByClassification({
  organizationId,
  practiceGroupCode,
  functionCode,
  programCode,
}) {
  const filter = {};
  const pgCode = safeUpper(safeTrim(practiceGroupCode || ''));
  const fnCode = safeUpper(safeTrim(functionCode || ''));
  const prgCode = safeUpper(safeTrim(programCode || ''));

  if (pgCode) filter['practiceGroup.code'] = pgCode;
  if (fnCode) filter['function.code'] = fnCode;
  if (prgCode) filter['program.code'] = prgCode;

  if (Object.keys(filter).length === 0) return null;

  return Project.find({ organizationId, ...filter }).distinct('_id');
}

export function buildClassificationSnapshot(project, subproject = null) {
  return {
    practiceGroupCode: project?.practiceGroup?.code || '',
    practiceGroupName: project?.practiceGroup?.name || '',
    functionCode: project?.function?.code || '',
    functionName: project?.function?.name || '',
    programCode: project?.program?.code || '',
    programName: project?.program?.name || '',
    projectKey: project?.key || '',
    projectName: project?.name || '',
    subprojectCode: subproject?.code || '',
    subprojectName: subproject?.name || '',
  };
}
