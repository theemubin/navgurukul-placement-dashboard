// Rules a student can never get around, not even with an interest request:
// the job's campus list and a female-only job. Checked on the server for every apply and
// every interest request. Other unmet criteria are fine for an interest request,
// which the Campus PoC reviews.

const { resolvedValues } = require('./matchService');

const idOf = (value) => String(value?._id || value || '');

/**
 * @returns {null | { code: 'campus' | 'gender', message: string }} null when the student may go ahead
 */
function hardEligibilityBlock(student, job) {
  const campuses = (job?.eligibility?.campuses || []).map(idOf).filter(Boolean);
  if (campuses.length > 0) {
    const studentCampus = idOf(student?.campus);
    if (!studentCampus || !campuses.includes(studentCampus)) {
      return { code: 'campus', message: 'This job is only open to students from other campuses.' };
    }
  }

  if (job?.eligibility?.femaleOnly) {
    if (resolvedValues(student).gender !== 'female') {
      return { code: 'gender', message: 'This job is only open to female students.' };
    }
  }

  return null;
}

module.exports = { hardEligibilityBlock };
