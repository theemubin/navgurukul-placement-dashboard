// Shipped with: job statuses (Cancelled, On Hold, No Applications/No Selection - Closed),
// deadline timer fix and closed-job labels on job messages (PR #38).
module.exports = {
  id: '2026-12-19-job-statuses',
  date: '2026-12-19',
  title: 'Clearer job statuses',
  cards: {
    coordinator: {
      whatItIs: '"Close" is now called "Cancelled", and jobs have three new statuses: On Hold, No Applications - Closed and No Selection - Closed.',
      howItHelps: [
        'Students and campus PoCs see why a job ended, instead of a plain "Closed".',
        'When you cancel a job, your reason goes to every applicant still in the process, so you don\'t have to message them one by one.',
        'The two closing statuses only appear when they fit, so they can\'t be picked by mistake.',
        'Messages you sent about a job stay on students\' dashboards after it ends, with a label showing its status.'
      ],
      steps: [
        'Open Jobs and change a job\'s status from its status menu, or drag it on the board.',
        'Choose Cancelled when the job won\'t go ahead and write the reason. Applicants still in the process are rejected with it and notified.',
        'Choose On Hold to pause a job. Students can\'t apply while it\'s on hold, and you can reopen it later.',
        'No Applications - Closed appears only after the deadline has passed with no applications.',
        'No Selection - Closed appears only when every applicant has been rejected with a reason. Add any missing reasons first.'
      ],
      showMe: { label: 'Open Jobs', web: '/coordinator/jobs' }
    },
    manager: {
      whatItIs: 'Jobs now record why they ended: Cancelled (with a reason), Positions filled, No Applications - Closed or No Selection - Closed. Jobs can also be put On Hold.',
      howItHelps: [
        'You can see why jobs ended, not just that they closed.',
        'No Selection - Closed needs a rejection reason for every applicant, so students always get feedback.',
        'Students and campus PoCs see the same labels, so fewer people ask what happened to a job.'
      ]
    },
    campus_poc: {
      whatItIs: 'Jobs now show why they ended: Job cancelled, Positions filled, Closed - no applications or Closed - no selection. Jobs can also be On Hold.',
      howItHelps: [
        'You can tell students where a job stands without asking the coordinator.',
        'Job messages stay on your dashboard after a job ends, with a red label showing its status.',
        'The deadline timer now stops at the exact deadline.'
      ],
      steps: [
        'Open your dashboard and look at the job cards and job messages.',
        'A red label means the job has ended, and says why.',
        'On Hold means the job is paused: students can\'t apply until it reopens.'
      ],
      showMe: { label: 'Open dashboard', web: '/campus-poc' }
    },
    student: {
      title: 'Know where every job stands',
      whatItIs: 'The deadline timer now stops at the exact deadline, and you can see when a job you applied to has ended and why.',
      howItHelps: [
        'No more trying to apply to a job that looks open but has already closed.',
        'If a job is cancelled or filled, you\'ll know, so you can focus on other jobs.',
        'Messages about a job stay on your website dashboard even after the job ends.'
      ],
      steps: [
        'On the website, open your dashboard and look at the job messages.',
        'A red label means the job has ended: Job cancelled (it won\'t go ahead), Positions filled, Closed - no applications, or Closed - no selection (no one was selected).',
        'On Hold means the job is paused. You can\'t apply right now, but it may open again.',
        'When the timer shows Closed, applications for that job have ended.'
      ],
      showMe: { label: 'See jobs', web: '/student/jobs', app: 'jobs' }
    }
  }
};
