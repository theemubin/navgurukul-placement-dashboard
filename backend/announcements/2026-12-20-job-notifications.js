// Shipped with: new-job notifications filtered by the student's "Open For Roles",
// job stage updates for applicants, and notification types that were silently failing.
module.exports = {
  id: '2026-12-20-job-notifications',
  date: '2026-12-20',
  title: 'Job alerts that fit you',
  cards: {
    student: {
      title: 'Job alerts for the roles you want',
      whatItIs: 'You now get a notification only for new jobs that match the roles you picked in "Open For Roles" on your profile. You\'ll also get one when a job you applied to moves forward, goes on hold or closes.',
      howItHelps: [
        'Fewer alerts about jobs you don\'t want, so the ones that matter stand out.',
        'You know straight away when interviews start, when a job is paused, or when it\'s filled.',
        'With the Android app, these alerts arrive on your phone.'
      ],
      steps: [
        'On the website, open My Profile and find "Open For Roles".',
        'Tick every role you want to hear about, then save and submit your profile.',
        'If your profile was already approved, your campus PoC needs to approve it again after this change.',
        'If you leave it empty, you\'ll keep getting alerts for every new job on your campus.'
      ],
      showMe: { label: 'Open my profile', web: '/student/profile', app: 'profile' }
    },
    coordinator: {
      whatItIs: 'New-job notifications now go only to students whose "Open For Roles" includes the job\'s role category. Applicants are also told when a job changes stage.',
      howItHelps: [
        'Students stop ignoring alerts because most of them didn\'t fit.',
        'You don\'t need to message applicants when a job moves to Shortlisting, Interviewing, On Hold or Filled: they\'re told automatically.',
        'A job edit can no longer alert students on campuses the job isn\'t open to.'
      ],
      steps: [
        'When you create a job, pick the right role category. Jobs with "Other" go to every eligible student.',
        'Change a job\'s stage as usual. Applicants still in the process get a notification with the new stage.',
        'Putting a job On Hold? Add a note: it\'s included in the message to applicants.'
      ],
      showMe: { label: 'Open Jobs', web: '/coordinator/jobs' }
    }
  }
};
