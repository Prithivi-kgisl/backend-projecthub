/**
 * Universal 4-Stage Mapper for Solution Proposals (Server)
 * Seamlessly normalizes both legacy 7-stage proposals and new 4-stage proposals.
 */

export const getMapped4Stages = (proposal = {}) => {
  const stages = proposal.stages || {};

  // Stage 1: Problem & Root Cause
  const stage1 = {
    painPoint:
      stages.problemAndRootCause?.painPoint ||
      proposal.painPoint ||
      stages.problemIdentification?.details ||
      '',
    businessImpact:
      stages.problemAndRootCause?.businessImpact ||
      stages.problemIdentification?.impactLevel ||
      (stages.problemIdentification?.affectedUsers ? `Affected: ${stages.problemIdentification.affectedUsers}` : '') ||
      '',
    rootCause:
      stages.problemAndRootCause?.rootCause ||
      stages.rootCause?.analysis ||
      (stages.rootCause?.underlyingCauses?.length ? stages.rootCause.underlyingCauses.join(', ') : '') ||
      '',
  };

  // Stage 2: Proposed Solution
  const stage2 = {
    solutionDescription:
      stages.proposedSolution?.solutionDescription ||
      stages.proposedSolution?.description ||
      stages.proposedSolution?.summary ||
      stages.proposedSolution?.title ||
      proposal.description ||
      '',
    howItSolves:
      stages.proposedSolution?.howItSolves ||
      stages.proposedSolution?.solutionApproach ||
      '',
    expectedOutcome:
      stages.proposedSolution?.expectedOutcome ||
      proposal.expectedImprovement ||
      '',
  };

  // Stage 3: Implementation & Risks
  const stage3 = {
    technicalApproach:
      stages.implementationAndRisks?.technicalApproach ||
      stages.technicalApproach?.architectureOverview ||
      (stages.technicalApproach?.toolsTechnologies?.length
        ? stages.technicalApproach.toolsTechnologies.join(', ')
        : '') ||
      stages.technicalApproach?.implementationSteps ||
      '',
    risksAndMitigation:
      stages.implementationAndRisks?.risksAndMitigation ||
      stages.riskAssessment?.mitigationStrategy ||
      (stages.riskAssessment?.identifiedRisks?.length
        ? stages.riskAssessment.identifiedRisks.join(', ')
        : '') ||
      '',
    dependencies: stages.implementationAndRisks?.dependencies || '',
  };

  // Stage 4: Resources, Timeline & Benefits
  const stage4 = {
    requiredResources:
      stages.resourcesTimelineBenefits?.requiredResources ||
      (stages.resourcesAndEstimation?.estimatedEffortHours
        ? `${stages.resourcesAndEstimation.estimatedEffortHours} hrs`
        : '') ||
      (stages.resourcesAndEstimation?.requiredSkills?.length
        ? `Skills: ${stages.resourcesAndEstimation.requiredSkills.join(', ')}`
        : '') ||
      '',
    estimatedTimeline:
      stages.resourcesTimelineBenefits?.estimatedTimeline ||
      (stages.resourcesAndEstimation?.timelineWeeks
        ? `${stages.resourcesAndEstimation.timelineWeeks} weeks`
        : '') ||
      '',
    expectedBenefits:
      stages.resourcesTimelineBenefits?.expectedBenefits ||
      stages.expectedBenefits?.quantitativeRoi ||
      stages.expectedBenefits?.businessValue ||
      stages.expectedBenefits?.qualitativeBenefits ||
      '',
  };

  return {
    stage1,
    stage2,
    stage3,
    stage4,
  };
};
