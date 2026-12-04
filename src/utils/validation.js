/**
 * Shared type-safe input validation and sanitization helpers.
 */

export const safeTrim = (val) => (typeof val === 'string' ? val.trim() : '');

export const safeLower = (val) => (typeof val === 'string' ? val.toLowerCase() : '');

export const safeUpper = (val) => (typeof val === 'string' ? val.toUpperCase() : '');

export const isNonEmptyString = (val) => typeof val === 'string' && val.trim().length > 0;

/**
 * Validates that end/due date is not earlier than start date.
 * Returns null if valid, or a clear human-readable error message.
 */
export const validateDateRange = (
  startDate,
  endDate,
  { startLabel = 'Start date', endLabel = 'Due date' } = {}
) => {
  if (!startDate || !endDate) return null;
  const start = new Date(startDate);
  const end = new Date(endDate);
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) {
    return `Invalid ${startLabel.toLowerCase()} or ${endLabel.toLowerCase()}.`;
  }
  if (end < start) {
    return `${endLabel} cannot be before ${startLabel.toLowerCase()}.`;
  }
  return null;
};

/**
 * Neutralizes Excel/CSV formula injection on string cells without altering numeric/date values.
 */
export const sanitizeExcelCell = (value) => {
  if (typeof value !== 'string') return value;
  if (value.length > 0 && /^[=+\-@\t\r]/.test(value)) {
    return `'${value}`;
  }
  return value;
};
