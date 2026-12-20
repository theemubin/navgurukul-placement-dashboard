/**
 * Read-only: counts applications per status and marks the statuses that are not in
 * APPLICATION_STATUSES (backend/constants/applicationStatuses.js), e.g. 'filled' copied from
 * the job stage, or job-only stages like 'closed'. Prints counts only, never student details.
 *
 * Usage: node scripts/count-application-statuses.js
 */
const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '..', '.env') });

const mongoose = require('mongoose');
const Application = require('../models/Application');
const { APPLICATION_STATUSES, APPLICATION_STATUS_ALIASES } = require('../constants/applicationStatuses');

(async () => {
  await mongoose.connect(process.env.MONGODB_URI || 'mongodb://localhost:27017/placement_dashboard');
  console.log(`Database: ${mongoose.connection.name}`);

  const rows = await Application.aggregate([
    { $group: { _id: '$status', count: { $sum: 1 } } },
    { $sort: { count: -1 } }
  ]);

  const total = rows.reduce((sum, r) => sum + r.count, 0);
  let unknown = 0;
  console.log(`Applications: ${total}\n`);
  console.log('Status                      Count');
  for (const { _id, count } of rows) {
    const label = _id === null || _id === undefined ? '(none)' : String(_id);
    let mark = '';
    if (!APPLICATION_STATUSES.includes(_id)) {
      unknown += count;
      mark = APPLICATION_STATUS_ALIASES[_id]
        ? `  <- not an application status (now saved as '${APPLICATION_STATUS_ALIASES[_id]}')`
        : '  <- not an application status';
    }
    console.log(`${label.padEnd(26)}  ${String(count).padStart(5)}${mark}`);
  }
  console.log(`\nNot in APPLICATION_STATUSES: ${unknown}`);

  await mongoose.disconnect();
})().catch(async (error) => {
  console.error(error.message || error);
  await mongoose.disconnect().catch(() => {});
  process.exit(1);
});
