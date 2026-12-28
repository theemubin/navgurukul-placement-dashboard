import axios from 'axios';

// Normalize API base and ensure it always includes '/api'
const rawApi = import.meta.env.VITE_API_URL || (import.meta.env.PROD ? 'https://navgurukul-placement-api.onrender.com' : 'http://localhost:5001');
const API_URL = rawApi.replace(/\/+$/, '') + '/api';

const api = axios.create({
  baseURL: API_URL,
  headers: {
    'Content-Type': 'application/json'
  },
  withCredentials: true // Send cookies (HttpOnly auth_token) with all requests by default
});

// Add auth token to requests
api.interceptors.request.use(
  (config) => {
    const token = localStorage.getItem('token');
    if (token) {
      config.headers.Authorization = `Bearer ${token}`;
    }
    // Debug: log outgoing request summary only in development (avoid logging cookies)
    if (import.meta.env.DEV) {
      try {
        console.debug('API request:', (config.method || '').toUpperCase(), config.url, 'withCredentials=', !!config.withCredentials, 'Authorization=', !!config.headers?.Authorization);
      } catch (e) {
        // ignore
      }
    }
    return config;
  },
  (error) => Promise.reject(error)
);

const allCacheStores = [];

export const clearApiCache = () => {
  allCacheStores.forEach((store) => store.clear());
};

// Handle response errors and automatic cache invalidation on mutations
api.interceptors.response.use(
  (response) => {
    const method = (response.config?.method || '').toLowerCase();
    if (['post', 'put', 'patch', 'delete'].includes(method)) {
      clearApiCache();
    }
    return response;
  },
  (error) => {
    if (import.meta.env.DEV) {
      console.warn('API response error:', error?.response?.status, error?.response?.data, error?.response?.headers);
    }
    if (error.response?.status === 401) {
      // Only redirect to login and clear state if we're not already on an auth/login route 
      // to avoid reload loops or wiping state during AuthCallback's initialization.
      const pathname = window.location.pathname || '';
      const isPublicPath = ['/auth', '/login', '/register', '/portfolios', '/public', '/shared', '/jobs'].some(p => pathname.startsWith(p));
      if (!isPublicPath) {
        // Clear client-side auth state
        localStorage.removeItem('token');
        localStorage.removeItem('user');
        // Notify app of logout
        window.dispatchEvent(new CustomEvent('auth:logout'));
        // Use replace to avoid creating history entries
        window.location.replace('/login');
      }
    }
    return Promise.reject(error);
  }
);

const createCachedGetter = (requestFn, { ttl = 5 * 60 * 1000 } = {}) => {
  const cacheStore = new Map();
  const inflightStore = new Map();
  allCacheStores.push(cacheStore);

  const getter = async (options = {}) => {
    const forceRefresh = options.forceRefresh === true;
    const cacheTTL = options.cacheTTL ?? ttl;
    const now = Date.now();
    const requestOptions = { ...options };
    delete requestOptions.forceRefresh;
    delete requestOptions.cacheTTL;

    const cacheKey = JSON.stringify(requestOptions || {});
    const cachedEntry = cacheStore.get(cacheKey);

    if (!forceRefresh && cachedEntry && (now - cachedEntry.at) < cacheTTL) {
      return cachedEntry.value;
    }

    if (!forceRefresh && inflightStore.has(cacheKey)) {
      return inflightStore.get(cacheKey);
    }

    const inflight = requestFn(requestOptions)
      .then((response) => {
        cacheStore.set(cacheKey, { value: response, at: Date.now() });
        return response;
      })
      .finally(() => {
        inflightStore.delete(cacheKey);
      });

    inflightStore.set(cacheKey, inflight);
    return inflight;
  };

  getter.clear = () => {
    cacheStore.clear();
    inflightStore.clear();
  };

  return getter;
};

const cachedMatchingJobsGetter = createCachedGetter(() => api.get('/jobs/matching'), { ttl: 2 * 60 * 1000 });
const cachedMyStatusGetter = createCachedGetter(() => api.get('/job-readiness/my-status'), { ttl: 2 * 60 * 1000 });
const cachedCheckUrlGetter = createCachedGetter(({ url }) => api.post('/utils/check-url', { url }), { ttl: 60 * 1000 });
const cachedSkillsGetter = createCachedGetter(({ params }) => api.get('/skills', { params }), { ttl: 10 * 60 * 1000 });
const cachedCyclesGetter = createCachedGetter(({ params }) => api.get('/placement-cycles', { params }), { ttl: 5 * 60 * 1000 });
const cachedCampusesGetter = createCachedGetter(() => api.get('/campuses'), { ttl: 10 * 60 * 1000 });
const cachedMeGetter = createCachedGetter(() => api.get('/auth/me', { withCredentials: true }), { ttl: 30 * 1000 });

// Auth APIs
// Same /health endpoint the Login page status checker uses.
// Short timeout so a dead server shows red quickly.
export const healthAPI = {
  getStatus: () => api.get('/health', { timeout: 8000 })
};

export const authAPI = {
  login: (data) => api.post('/auth/login', data),
  register: (data) => api.post('/auth/register', data),
  // getMe supports cookie-based auth: include credentials when requesting
  getMe: (options = {}) => cachedMeGetter(options),
  // Android app settings, including the APK download link (null until a release is published)
  getMobileConfig: () => api.get('/auth/mobile/config'),
  changePassword: (data) => api.put('/auth/change-password', data),
  // Exchange short-lived code (cookie will be set by server)
  exchange: (code) => api.post('/auth/google/exchange', { code }, { withCredentials: true }),
  logout: () => api.post('/auth/logout', {}, { withCredentials: true }),
  requestRole: (data) => api.post('/auth/request-role', data)
};

// User APIs
const cachedGetStudents = createCachedGetter(({ params }) => api.get('/users/students', { params }), { ttl: 30 * 1000 });

export const userAPI = {
  getStudents: (params, options = {}) => cachedGetStudents({ params, ...options }),
  exportStudents: (params) => api.get('/users/students/export', { params, responseType: 'blob' }),
  getStudentExportOptions: () => api.get('/users/students/export-options'),
  getStudent: (id) => api.get(`/users/students/${id}`),
  updateProfile: (data) => api.put('/users/profile', data),
  submitProfile: () => api.post('/users/profile/submit'),
  addSkill: (skillId) => api.post('/users/profile/skills', { skillId }),
  approveSkill: (studentId, skillId, status) =>
    api.put(`/users/students/${studentId}/skills/${skillId}`, { status }),
  getPendingSkills: () => api.get('/users/pending-skills'),
  getPendingProfiles: (params) => api.get('/users/pending-profiles', { params }),
  approveProfile: (studentId, status, revisionNotes) =>
    api.put(`/users/students/${studentId}/profile/approve`, { status, revisionNotes }),
  requestProfileChanges: (studentId, revisionNotes) =>
    api.put(`/users/students/${studentId}/profile/approve`, { status: 'needs_revision', revisionNotes }),
  updateStudentProfile: (studentId, data) =>
    api.put(`/users/students/${studentId}/profile`, data),
  getEligibleCount: (params) => api.get('/users/eligible-count', { params }),
  getStudentLocations: () => api.get('/users/student-locations'),
  // Get list of coordinators for assignment/filtering
  getCoordinators: () => api.get('/users/coordinators'),
  // Admin/Manager user management
  getUsers: (params) => api.get('/users', { params }),
  getUser: (id) => api.get(`/users/${id}`),
  updateUser: (id, data) => api.put(`/users/${id}`, data),
  // Managed campuses for Campus POCs
  getManagedCampuses: () => api.get('/users/managed-campuses'),
  updateManagedCampuses: (campusIds, discordUserId) =>
    api.put('/users/managed-campuses', { campusIds, discordUserId }),
  uploadAvatar: (file) => {
    const formData = new FormData();
    formData.append('avatar', file);
    return api.put('/users/profile/avatar', formData, {
      headers: { 'Content-Type': 'multipart/form-data' }
    });
  },
  uploadResume: (file) => {
    const formData = new FormData();
    formData.append('resume', file);
    return api.put('/users/profile', formData, {
      headers: { 'Content-Type': 'multipart/form-data' }
    });
  },
  // Export presets (personal)
  getExportPresets: () => api.get('/users/me/export-presets'),
  createExportPreset: (data) => api.post('/users/me/export-presets', data),
  deleteExportPreset: (id) => api.delete(`/users/me/export-presets/${id}`),
  // AI API Keys (personal for coordinators/managers)
  getAIKeys: () => api.get('/users/me/ai-keys'),
  addAIKey: (data) => api.post('/users/me/ai-keys', data),
  updateAIKey: (keyId, data) => api.patch(`/users/me/ai-keys/${keyId}`, data),
  deleteAIKey: (keyId) => api.delete(`/users/me/ai-keys/${keyId}`),
  setPrimaryResume: (resumeId) => api.put(`/users/profile/resumes/${resumeId}/primary`),
  deleteResume: (resumeId) => api.delete(`/users/profile/resumes/${resumeId}`),
  updateStudentStatus: (studentId, status) => api.put(`/users/students/${studentId}/status`, { status })
};

// Settings APIs
let pipelineStagesCache = null;
let pipelineStagesCacheAt = 0;
let pipelineStagesCachePromise = null;

export const settingsAPI = {
  getSettings: createCachedGetter(() => api.get('/settings'), { ttl: 10 * 60 * 1000 }),
  getRoleCategories: createCachedGetter(() => api.get('/settings/role-categories'), { ttl: 10 * 60 * 1000 }),
  getSetting: (key) => api.get(`/settings/${key}`),
  updateSetting: (key, value) => api.put(`/settings/${key}`, { value }),
  addItem: (key, item) => api.post(`/settings/${key}/add`, { item }),
  removeItem: (key, item) => api.post(`/settings/${key}/remove`, { item }),
  initSettings: () => api.post('/settings/init'),
  addCourseSkill: (skill) => api.post('/settings/course-skills', { skill }),
  addSchool: (school) => api.post('/settings/schools', { school }),
  syncSchools: () => api.post('/settings/sync-schools'),
  // Pipeline stages
  getPipelineStages: async (options = {}) => {
    const forceRefresh = options.forceRefresh === true;
    const cacheTTL = options.cacheTTL ?? 5 * 60 * 1000;
    const now = Date.now();

    if (!forceRefresh && pipelineStagesCache && (now - pipelineStagesCacheAt) < cacheTTL) {
      return { data: { data: pipelineStagesCache } };
    }

    if (!forceRefresh && pipelineStagesCachePromise) {
      return pipelineStagesCachePromise;
    }

    pipelineStagesCachePromise = api.get('/settings/pipeline-stages')
      .then((response) => {
        const stages = response.data?.data || [];
        pipelineStagesCache = stages;
        pipelineStagesCacheAt = Date.now();
        return response;
      })
      .finally(() => {
        pipelineStagesCachePromise = null;
      });

    return pipelineStagesCachePromise;
  },
  createPipelineStage: (stage) => api.post('/settings/pipeline-stages', stage),
  updatePipelineStage: (stageId, updates) => api.put(`/settings/pipeline-stages/${stageId}`, updates),
  deletePipelineStage: (stageId) => api.delete(`/settings/pipeline-stages/${stageId}`),
  reorderPipelineStages: (stageIds) => api.put('/settings/pipeline-stages-order', { stageIds }),
  getAIConfig: () => api.get('/settings/ai-config'),
  updateAIConfig: (config) => api.put('/settings/ai-config', config),
  getAIStatus: () => api.get('/settings/ai-status'),
  updateSettings: (data) => api.put('/settings', data),
  addHigherEducationOption: (data) => api.post('/settings/higher-education/add', data),
  requestHigherEducationOption: (data) => api.post('/settings/higher-education/request', data),
  removeHigherEducationOption: (data, force = false) =>
    api.delete('/settings/higher-education', { data: { ...data, force } }),
  addInstitutionOption: (institution, pincode = '') => api.post('/settings/institutions/add', { institution, pincode }),
  addCouncilPostOption: (post) => api.post('/settings/council-posts', { post }),
  removeCouncilPostOption: (post, force = false) =>
    api.delete(`/settings/council-posts/${encodeURIComponent(post)}`, { params: { force } }),
  addLocationOption: (location) => api.post('/settings/locations/add', { location }),
  addCompanyOption: (companyData) => api.post('/settings/companies/add', companyData),
  updateProficiencyRubrics: (rubrics) => api.put('/settings/proficiency-rubrics', { rubrics }),
  getEducationAnalytics: () => api.get('/settings/analytics/education'),
  getProfileOptionsAnalytics: createCachedGetter(() => api.get('/settings/analytics/profile-options'), { ttl: 10 * 60 * 1000 }),
  getOptionStudents: (params) => api.get('/settings/analytics/option-students', { params }),
  renameEducationItem: (data) => api.post('/settings/education/rename', data)
};

// Job APIs
const dedupedGetJobs = createCachedGetter(
  (params) => api.get('/jobs', { params }),
  { ttl: 0 }
);

export const jobAPI = {
  getJobs: (params) => dedupedGetJobs(params),
  getMatchingJobs: (options = {}) => cachedMatchingJobsGetter(options),
  getJob: (id) => api.get(`/jobs/${id}`),
  getJobWithMatch: (id) => api.get(`/jobs/${id}/match`),
  getCompanies: () => api.get('/jobs/companies'),
  getLocations: () => api.get('/jobs/locations'),
  createJob: (data) => api.post('/jobs', data),
  updateJob: (id, data) => afterApplicationChange(api.put(`/jobs/${id}`, data)),
  deleteJob: (id) => api.delete(`/jobs/${id}`),
  updateJobStatus: (id, status, notes) => afterApplicationChange(api.patch(`/jobs/${id}/status`, { status, notes })),
  // Export job applications
  exportJobApplications: (id, data) => api.post(`/jobs/${id}/export`, data, { responseType: 'blob' }),
  // AI-powered JD parsing
  parseJDFromUrl: (url) => api.post('/jobs/parse-jd', { url }),
  parseJDFromPDF: (file) => {
    const formData = new FormData();
    formData.append('pdf', file);
    return api.post('/jobs/parse-jd', formData, {
      headers: { 'Content-Type': 'multipart/form-data' }
    });
  },
  parseJDFromText: (text) => api.post('/jobs/parse-jd', { text }),
  generateJobPostWithAI: (data) => api.post('/jobs/ai-fill', data),
  // Interest requests (for <60% match students)
  submitInterest: (jobId, data) => api.post(`/jobs/${jobId}/interest`, data),
  getAllInterestRequests: (params) => api.get(`/jobs/interest-requests/all`, { params }),
  reviewInterestRequest: (requestId, data) => api.patch(`/jobs/interest-requests/${requestId}`, data),
  // FAQ/Questions
  getQuestions: (jobId) => api.get(`/jobs/${jobId}/questions`),
  askQuestion: (jobId, question) => api.post(`/jobs/${jobId}/questions`, { question }),
  answerQuestion: (jobId, questionId, answer, isPublic) => api.patch(`/jobs/${jobId}/questions/${questionId}`, { answer, isPublic }),
  // Timeline
  addTimelineEvent: (jobId, event, description, metadata) => api.post(`/jobs/${jobId}/timeline`, { event, description, metadata }),
  // Expected update
  updateExpectedDate: (jobId, expectedUpdateDate, expectedUpdateNote) => api.patch(`/jobs/${jobId}/expected-update`, { expectedUpdateDate, expectedUpdateNote }),
  // Coordinator assignment
  assignCoordinator: (jobId, coordinatorId) => api.patch(`/jobs/${jobId}/coordinator`, { coordinatorId }),
  broadcastJob: (jobId) => api.post(`/jobs/${jobId}/broadcast`),
  getMessageRecipients: (jobId) => api.get(`/jobs/${jobId}/message-recipients`),
  // The server answers within ~20 s even when Discord is slow; the browser stops waiting at 45 s.
  sendMessage: (jobId, message) => api.post(`/jobs/${jobId}/send-message`, { message }, { timeout: 45000 }),
  bulkUpdate: (jobId, data) => afterApplicationChange(api.post(`/jobs/${jobId}/bulk-update`, data)),
  getCoordinatorJobStats: (params) => api.get('/jobs/stats/summary', { params })
};

// Application APIs
// The cached getter takes an options object (it spreads its argument), so the id goes in { id }.
const cachedGetApplication = createCachedGetter(
  ({ id }) => api.get(`/applications/${id}`),
  { ttl: 2 * 60 * 1000 }
);
const resolveApplicationId = (id) => (id && typeof id === 'object' ? (id._id || id.id || id.value || '') : id);

const dedupedGetApplications = createCachedGetter(
  (params) => api.get('/applications', { params, headers: { 'Cache-Control': 'no-cache' } }),
  { ttl: 0 }
);

const cachedGetPipelineBottlenecks = createCachedGetter(
  (params) => api.get('/applications/analytics/bottlenecks', { params }),
  { ttl: 3 * 60 * 1000 }
);

const cachedGetStagnantStudents = createCachedGetter(
  (params) => api.get('/applications/analytics/stagnant-students', { params }),
  { ttl: 3 * 60 * 1000 }
);

const cachedGetStudent360Report = createCachedGetter(
  ({ studentId, params }) => api.get(`/applications/analytics/student-360/${studentId}`, { params }),
  { ttl: 3 * 60 * 1000 }
);

// Anything that changes an application makes these cached reads stale.
const clearApplicationCaches = () => {
  cachedGetApplication.clear();
  cachedGetPipelineBottlenecks.clear();
  cachedGetStagnantStudents.clear();
  cachedGetStudent360Report.clear();
};
const afterApplicationChange = (request) => request.then((response) => {
  clearApplicationCaches();
  return response;
});

export const applicationAPI = {
  // Add no-cache header to avoid conditional requests returning 304
  getApplications: (params) => dedupedGetApplications(params),
  // Every page of a list (e.g. all applicants of a job for triage), not only the first `limit` rows.
  getAllApplications: async (params = {}) => {
    const limit = params.limit || 100;
    const applications = [];
    for (let page = 1; page <= 100; page += 1) {
      const res = await dedupedGetApplications({ ...params, limit, page });
      const batch = res.data?.applications || [];
      applications.push(...batch);
      const pages = res.data?.pagination?.pages || 0;
      if (batch.length < limit || page >= pages) break;
    }
    return { data: { applications, pagination: { current: 1, pages: 1, total: applications.length } } };
  },
  getApplication: (id, { forceRefresh = false } = {}) => cachedGetApplication({ id: resolveApplicationId(id), forceRefresh }),
  apply: (jobId, coverLetter, customResponses, type = 'regular', resume = '') => api.post('/applications', { jobId, coverLetter, customResponses, type, resume }),
  updateStatus: (id, status, feedbackOrComment, comment) => {
    // Backwards compatible: if only feedbackOrComment is provided, send it as both feedback and comment
    const body = comment !== undefined
      ? { status, feedback: feedbackOrComment, comment }
      : { status, feedback: feedbackOrComment, comment: feedbackOrComment };
    return afterApplicationChange(api.put(`/applications/${id}/status`, body));
  },
  updateRound: (id, roundData) => afterApplicationChange(api.put(`/applications/${id}/rounds`, roundData)),
  getMissingReasons: () => api.get('/applications/missing-reasons'),
  saveMissingReasons: (reasons) => afterApplicationChange(api.put('/applications/missing-reasons', { reasons })),
  addRecommendation: (id, reason) => api.put(`/applications/${id}/recommend`, { reason }),
  withdraw: (id) => afterApplicationChange(api.put(`/applications/${id}/withdraw`)),
  exportCSV: (params) => api.get('/applications/export/csv', { params, responseType: 'blob' }),
  // Enhanced export with field selection
  getExportFields: () => api.get('/applications/export/fields'),
  exportXLS: (data) => api.post('/applications/export/xls', data, { responseType: 'blob' }),
  // Bottlenecks & Stagnation 360 Analytics
  getPipelineBottlenecks: (params) => cachedGetPipelineBottlenecks(params),
  getStagnantStudents: (params) => cachedGetStagnantStudents(params),
  getStudent360Report: (studentId, params) => cachedGetStudent360Report({ studentId, params }),
  generateStudentAISummary: (studentId) => api.post(`/applications/analytics/student-360/${studentId}/ai-summary`),
  logIntervention: (id, data) => afterApplicationChange(api.post(`/applications/${id}/interventions`, data))
};

// Post-Placement APIs
const cachedMyPostPlacementGetter = createCachedGetter(() => api.get('/post-placements/me'), { ttl: 60 * 1000 });
const cachedAdminPostPlacementsGetter = createCachedGetter((params) => api.get('/post-placements/admin', { params }), { ttl: 30 * 1000 });

export const postPlacementAPI = {
  getMyPlacement: (options = {}) => cachedMyPostPlacementGetter(options),
  selfReportPlacement: (data) => api.post('/post-placements/me/self-report', data),
  resetMyPlacement: () => api.delete('/post-placements/me'),
  updateMyPlacement: (data) => api.put('/post-placements/me', data),
  getMyDocuments: () => api.get('/post-placements/me/documents'),
  uploadMyDocument: ({ file, documentType, documentPeriodKey }) => {
    const formData = new FormData();
    formData.append('document', file);
    formData.append('documentType', documentType);
    if (documentPeriodKey) {
      formData.append('documentPeriodKey', documentPeriodKey);
    }
    return api.post('/post-placements/me/documents', formData, {
      headers: { 'Content-Type': 'multipart/form-data' }
    });
  },
  replaceMyDocument: (documentId, file) => {
    const formData = new FormData();
    formData.append('document', file);
    return api.post(`/post-placements/me/documents/${documentId}/replace`, formData, {
      headers: { 'Content-Type': 'multipart/form-data' }
    });
  },
  getAdminPlacements: (params) => cachedAdminPostPlacementsGetter(params),
  getAdminPlacement: (placementId) => api.get(`/post-placements/admin/${placementId}`),
  verifyDocument: (placementId, documentId, status, rejectionReason = '') =>
    api.patch(`/post-placements/admin/${placementId}/documents/${documentId}`, { status, rejectionReason }),
  syncFromApplication: (applicationId) => api.post('/post-placements/sync-from-application', { applicationId })
};

export const dailyTrackerAPI = {
  getMyTracker: (limit) => api.get('/daily-trackers/me', { params: limit ? { limit } : undefined }),
  submitToday: (data) => api.post('/daily-trackers/me', data),
  updateToday: (data) => api.put('/daily-trackers/me/today', data)
};

export const dailyTrackerMonitoringAPI = {
  getPlacements: (params = {}) => api.get('/daily-tracker-monitoring', { params }),
  getStudent: (studentId) => api.get(`/daily-tracker-monitoring/${studentId}`)
};

// Skill APIs
export const skillAPI = {
  getSkills: (params, options = {}) => cachedSkillsGetter({ params, ...options }),
  getCategories: () => api.get('/skills/categories'),
  getSkill: (id) => api.get(`/skills/${id}`),
  createSkill: (data) => api.post('/skills', data),
  updateSkill: (id, data) => api.put(`/skills/${id}`, data),
  deleteSkill: (id) => api.delete(`/skills/${id}`)
};

// Questions APIs (Company Forum)
export const questionAPI = {
  getQuestions: createCachedGetter((params) => api.get('/questions', { params }), { ttl: 60 * 1000 }),
  askQuestion: (data) => api.post('/questions', data),
  answerQuestion: (id, answer) => api.patch(`/questions/${id}/answer`, { answer }),
  deleteQuestion: (id) => api.delete(`/questions/${id}`)
};

// Notification APIs
export const notificationAPI = {
  getNotifications: createCachedGetter((params) => api.get('/notifications', { params }), { ttl: 30 * 1000 }),
  // Includes announcements for closed/filled jobs: students should see that the job they were waiting on has closed.
  getJobAnnouncements: () => api.get('/notifications', { params: { type: 'job_announcement', limit: 20 } }),
  markAllJobAnnouncementsRead: () => api.put('/notifications/read-all', null, { params: { type: 'job_announcement' } }),
  getCampusJobAnnouncements: () => api.get('/notifications/job-announcements/campus'),
  markCampusJobAnnouncementsRead: (announcementIds) => api.put('/notifications/job-announcements/campus/read', { announcementIds }),
  getUnreadCount: () => api.get('/notifications/unread-count'),
  markAsRead: (id) => api.put(`/notifications/${id}/read`),
  markAllAsRead: () => api.put('/notifications/read-all'),
  deleteNotification: (id) => api.delete(`/notifications/${id}`),
  clearRead: () => api.delete('/notifications/clear/read')
};

// "What's new" updates (backend/announcements), one card per role
export const whatsNewAPI = {
  list: () => api.get('/whats-new'),
  markSeen: (id) => api.post(`/whats-new/${encodeURIComponent(id)}/seen`)
};

// Stats APIs
const cachedDashboardGetter = createCachedGetter((options = {}) => api.get('/stats/dashboard', { params: options.params }), { ttl: 5 * 60 * 1000 });
const cachedCampusPocStatsGetter = createCachedGetter(({ status, refresh } = {}) => api.get('/stats/campus-poc', { params: { status, refresh } }), { ttl: 5 * 60 * 1000 });
const cachedEligibleJobsGetter = createCachedGetter(({ cycleId } = {}) => api.get('/stats/campus-poc/eligible-jobs', { params: { cycleId } }), { ttl: 5 * 60 * 1000 });
const cachedCompanyTrackingGetter = createCachedGetter(({ cycleId } = {}) => api.get('/stats/campus-poc/company-tracking', { params: { cycleId } }), { ttl: 3 * 60 * 1000 });
const cachedSchoolTrackingGetter = createCachedGetter(({ cycleId, summary } = {}) => api.get('/stats/campus-poc/school-tracking', {
  params: {
    cycleId,
    summary,
    version: summary === 'lite' ? 2 : undefined
  }
}), { ttl: 3 * 60 * 1000 });
const cachedStudentSummaryGetter = createCachedGetter(({ params } = {}) => api.get('/stats/campus-poc/student-summary', { params }), { ttl: 3 * 60 * 1000 });
const cachedCycleStatsGetter = createCachedGetter(({ refresh } = {}) => api.get('/stats/campus-poc/cycle-stats', { params: { refresh } }), { ttl: 5 * 60 * 1000 });

export const statsAPI = {
  getDashboard: (params, options = {}) => cachedDashboardGetter({ params, ...options }),
  getDashboardStats: (params, options = {}) => cachedDashboardGetter({ params, ...options }), // Alias for Manager Dashboard
  getReports: (params) => api.get('/stats/reports', { params }),
  getCampusStats: () => api.get('/stats/campus'),
  getStudentStats: () => api.get('/stats/student'),
  getCampusPocStats: (status, options = {}) => cachedCampusPocStatsGetter({
    status,
    refresh: options.forceRefresh ? 'true' : undefined,
    ...options
  }),
  getEligibleJobs: (cycleId, options = {}) => cachedEligibleJobsGetter({ cycleId, ...options }),
  getJobEligibleStudents: (jobId) => api.get(`/stats/campus-poc/job/${jobId}/eligible-students`),
  notifyEligibleStudents: (jobId) => api.post(`/stats/campus-poc/job/${jobId}/notify-eligible`),
  getCompanyTracking: (cycleId, options = {}) => cachedCompanyTrackingGetter({ cycleId, ...options }),
  getSchoolTracking: (cycleId, options = {}) => cachedSchoolTrackingGetter({ cycleId, ...options }),
  getStudentSummary: (params, options = {}) => cachedStudentSummaryGetter({ params, ...options }),
  getCycleStats: (options = {}) => cachedCycleStatsGetter({
    refresh: options.forceRefresh ? 'true' : undefined,
    ...options
  }),
  getCoordinatorStats: (params) => api.get('/stats/coordinator-stats', { params }),
  getHistoricalCycles: (campusId) => api.get('/stats/historical-cycles', { params: { campus: campusId } }),
  getCampusPlacementTrends: () => api.get('/stats/campus-placement-trends'),
  getLongTermStudentsTrend: () => api.get('/stats/long-term-students-trend'),
  getNeverLoggedInList: (params) => api.get('/stats/never-logged-in-list', { params }),
  getTalentPipeline: createCachedGetter((params) => api.get('/stats/talent-pipeline', { params }), { ttl: 10 * 60 * 1000 }),
  exportTalentPipeline: (params) => api.get('/stats/talent-pipeline/export', { params, responseType: 'blob' }),
  exportStats: (params) => api.get('/stats/export', { params, responseType: 'blob' })
};

// Placement Cycle APIs
export const placementCycleAPI = {
  getCycles: (params, options = {}) => cachedCyclesGetter({ params, ...options }),
  createCycle: (data) => api.post('/placement-cycles', data),
  updateCycle: (id, data) => api.put(`/placement-cycles/${id}`, data),
  deleteCycle: (id) => api.delete(`/placement-cycles/${id}`),
  getCycleStudents: (cycleId, params) => api.get(`/placement-cycles/${cycleId}/students`, { params }),
  assignStudents: (cycleId, studentIds) => api.post(`/placement-cycles/${cycleId}/students`, { studentIds }),
  removeStudents: (cycleId, studentIds) => api.delete(`/placement-cycles/${cycleId}/students`, { data: { studentIds } }),
  getUnassignedStudents: (params) => api.get('/placement-cycles/unassigned/students', { params }),
  updateMyCycle: (cycleId) => api.put('/placement-cycles/my-cycle', { cycleId }),
  updateStudentCycleOnPlacement: (studentId) => api.put(`/placement-cycles/student/${studentId}/placement-success`),
  releaseExpiredStudents: () => api.post('/placement-cycles/release-expired'),
  assignLongTermStudentsToCurrent: () => api.post('/placement-cycles/current/assign-long-term')
};

// Campus APIs
export const campusAPI = {
  getCampuses: (options = {}) => cachedCampusesGetter(options),
  getCampus: (id) => api.get(`/campuses/${id}`),
  createCampus: (data) => api.post('/campuses', data),
  updateCampus: (id, data) => api.put(`/campuses/${id}`, data),
  deleteCampus: (id) => api.delete(`/campuses/${id}`)
};

// ATS Resume Checker APIs
export const atsAPI = {
  getResumes: () => api.get('/ats/resumes'),
  analyze: (resumeId, forceRefresh = false) => api.post('/ats/analyze', { resumeId, forceRefresh }),
  getAnalysis: (resumeId) => api.get(`/ats/resume/${resumeId}`),
  getHistory: (resumeId) => api.get(`/ats/resume/${resumeId}/history`)
};

// Utilities
export const utilsAPI = {
  checkUrl: (url, options = {}) => cachedCheckUrlGetter({ url, ...options }),
  checkResumeAts: (resumeId = '') => api.post('/utils/resume-ats/check', { resumeId }),
  analyzeScam: (data) => api.post('/utils/analyze-scam', data),
  testAIKey: () => api.post('/utils/test-ai-key'),
  lookupPincode: (pincode) => api.get(`/utils/pincode/${pincode}`)
};

// Scam Reports API
export const scamReportsAPI = {
  // Save a new scam report
  saveReport: (data) => api.post('/scam-reports', data),

  // Get public reports for browsing
  getPublicReports: (params) => api.get('/scam-reports/public', { params }),

  // Get reports for a specific company
  getCompanyReports: (companyName, params) => api.get(`/scam-reports/company/${encodeURIComponent(companyName)}`, { params }),

  // Get specific report by ID
  getReport: (id) => api.get(`/scam-reports/${id}`),

  // Vote on a report
  voteOnReport: (id, voteType) => api.post(`/scam-reports/${id}/vote`, { voteType }),

  // Delete report (author or admin only)
  deleteReport: (id) => api.delete(`/scam-reports/${id}`),

  // Comments API
  addComment: (reportId, content) => api.post(`/scam-reports/${reportId}/comments`, { content }),
  deleteComment: (reportId, commentId) => api.delete(`/scam-reports/${reportId}/comments/${commentId}`),
  likeComment: (reportId, commentId) => api.post(`/scam-reports/${reportId}/comments/${commentId}/like`)
};

// Self Application APIs (for external jobs)
export const selfApplicationAPI = {
  getAll: (params) => api.get('/self-applications', { params }),
  getOne: (id) => api.get(`/self-applications/${id}`),
  create: (data) => api.post('/self-applications', data),
  update: (id, data) => api.put(`/self-applications/${id}`, data),
  delete: (id) => api.delete(`/self-applications/${id}`),
  updateStatus: (id, statusUpdate) => api.patch(`/self-applications/${id}/status`, statusUpdate),
  verify: (id, data) => api.patch(`/self-applications/${id}/verify`, data),
  getCampusStats: (params) => api.get('/self-applications/stats/campus', { params }),
  getCampusApplications: (params) => api.get('/self-applications', { params })
};

// Job Readiness APIs
export const jobReadinessAPI = {
  // Config management (for Coordinator/Manager)
  getConfig: (params) => api.get('/job-readiness/config', { params }),
  createConfig: (data) => api.post('/job-readiness/config', data),
  seedDefaultCriteria: () => api.post('/job-readiness/config/seed'),
  addCriterion: (configId, data) => api.post(`/job-readiness/config/${configId}/criteria`, data),
  editCriterion: (configId, criteriaId, data) => api.put(`/job-readiness/config/${configId}/criteria/${criteriaId}`, data),
  deleteCriterion: (configId, criteriaId) => api.delete(`/job-readiness/config/${configId}/criteria/${criteriaId}`),
  // Student self-tracking
  getMyStatus: (options = {}) => cachedMyStatusGetter(options),
  updateMyCriterion: (criteriaId, data) => {
    // If there's a file, use FormData
    if (data.proofFile) {
      const formData = new FormData();
      if (data.completed !== undefined) formData.append('completed', data.completed);
      if (data.status) formData.append('status', data.status);
      if (data.selfReportedValue !== undefined) formData.append('selfReportedValue', data.selfReportedValue);
      if (data.notes) formData.append('notes', data.notes);
      formData.append('proofFile', data.proofFile);
      return api.patch(`/job-readiness/my-status/${criteriaId}`, formData, {
        headers: { 'Content-Type': 'multipart/form-data' }
      });
    }
    // Otherwise send JSON
    return api.patch(`/job-readiness/my-status/${criteriaId}`, data);
  },
  // Manager/PoC student readiness operations
  getStudentReadiness: (studentId) => api.get(`/job-readiness/student/${studentId}`),
  updateStudentReadiness: (studentId, data) => api.put(`/job-readiness/student/${studentId}`, data),
  // Campus PoC review
  getCampusStudents: (params) => api.get('/job-readiness/campus-students', { params }),
  verifyStudentCriterion: (studentId, criteriaId, data) =>
    api.patch(`/job-readiness/student/${studentId}/verify/${criteriaId}`, {
      verified: data.verified,
      verificationNotes: data.verificationNotes
    }),
  verifyCriterion: (studentId, criteriaId, status, notes) =>
    api.patch(`/job-readiness/student/${studentId}/verify/${criteriaId}`, {
      verified: status === 'verified',
      verificationNotes: notes
    }),
  addPocComment: (studentId, criteriaId, comment) =>
    api.post(`/job-readiness/student/${studentId}/comment/${criteriaId}`, { comment }),
  addPocRating: (studentId, criteriaId, rating) =>
    api.post(`/job-readiness/student/${studentId}/rate/${criteriaId}`, { rating }),
  getStudentReadiness: (studentId) => api.get(`/job-readiness/student/${studentId}`),
  approveStudentJobReady: (studentId, data) =>
    api.patch(`/job-readiness/student/${studentId}/approve`, data)
  ,
  // Admin: trigger recalculation (manual refresh)
  triggerRecalculate: (data) => api.post('/job-readiness/recalculate', data),
  getRecalcJob: (jobId) => api.get(`/job-readiness/recalculate/${jobId}`)
};

// Bulk Upload APIs
export const bulkUploadAPI = {
  // Download sample templates
  downloadStudentsSample: () => api.get('/bulk-upload/sample/students', { responseType: 'blob' }),
  downloadSelfApplicationsSample: () => api.get('/bulk-upload/sample/self-applications', { responseType: 'blob' }),
  downloadSelfApplicationsCampusSample: () => api.get('/bulk-upload/sample/self-applications-campus', { responseType: 'blob' }),
  downloadAttendanceSample: () => api.get('/bulk-upload/sample/attendance', { responseType: 'blob' }),
  // Upload files
  uploadStudents: (file) => {
    const formData = new FormData();
    formData.append('file', file);
    return api.post('/bulk-upload/students', formData, {
      headers: { 'Content-Type': 'multipart/form-data' }
    });
  },
  uploadSelfApplications: (file) => {
    const formData = new FormData();
    formData.append('file', file);
    return api.post('/bulk-upload/self-applications', formData, {
      headers: { 'Content-Type': 'multipart/form-data' }
    });
  },
  uploadSelfApplicationsCampus: (file) => {
    const formData = new FormData();
    formData.append('file', file);
    return api.post('/bulk-upload/self-applications/campus', formData, {
      headers: { 'Content-Type': 'multipart/form-data' }
    });
  },
  uploadAttendance: (file) => {
    const formData = new FormData();
    formData.append('file', file);
    return api.post('/bulk-upload/attendance', formData, {
      headers: { 'Content-Type': 'multipart/form-data' }
    });
  }
};

// Recruitment Lead APIs
export const leadAPI = {
  getLeads: () => api.get('/leads'),
  updateLead: (id, data) => api.patch(`/leads/${id}`, data)
};

export const featuredPlacementAPI = {
  getFeaturedPlacements: () => api.get('/featured-placements'),
  getAvailablePlacements: () => api.get('/featured-placements/available'),
  createFeaturedPlacement: (data) => api.post('/featured-placements', data),
  updateFeaturedPlacement: (id, data) => api.put(`/featured-placements/${id}`, data),
  deleteFeaturedPlacement: (id) => api.delete(`/featured-placements/${id}`),
  reorderFeaturedPlacements: (placements) => api.put('/featured-placements/reorder/batch', { placements }),
  uploadHeroImage: (id, file) => {
    const formData = new FormData();
    formData.append('heroImage', file);
    return api.put(`/featured-placements/${id}/image`, formData, {
      headers: { 'Content-Type': 'multipart/form-data' }
    });
  }
};

// Ghar Dashboard Integration APIs
export const gharAPI = {
  connectionStatus: () => api.get('/ghar/connection-status'),
  studentPreview: (email, isDev) => api.get(`/ghar/student-preview/${email}?isDev=${isDev}`),
  syncStudent: (email) => api.post('/ghar/sync-student', { email }),
  syncVisible: (params = {}) => api.post('/ghar/sync-visible', params),
  importAll: (params = {}) => {
    const { campus = '', isDev = true, stdIdStart, stdIdEnd } = params;
    let url = `/ghar/import-all-students?isDev=${isDev}`;
    if (campus) url += `&campus=${encodeURIComponent(campus)}`;
    if (stdIdStart) url += `&stdIdStart=${stdIdStart}`;
    if (stdIdEnd) url += `&stdIdEnd=${stdIdEnd}`;
    return api.post(url);
  },
  batchSync: (campusId) => api.post('/ghar/batch-sync', { campusId }),
  getAttendanceConfig: (isDev) => api.get(`/ghar/attendance-config?isDev=${isDev}`),
  dailyBulkSync: () => api.post('/ghar/daily-bulk-sync'),
  getSyncStatus: () => api.get('/ghar/sync-status')
};

// Login Background APIs
export const loginBackgroundAPI = {
  getBackgrounds: () => api.get('/login-backgrounds'),
  uploadBackground: (file) => {
    const formData = new FormData();
    formData.append('background', file);
    return api.post('/login-backgrounds/upload', formData, {
      headers: { 'Content-Type': 'multipart/form-data' }
    });
  },
  deleteBackground: (filename) => api.delete(`/login-backgrounds/${encodeURIComponent(filename)}`)
};

// Public APIs (No auth required)
export const publicAPI = {
  submitLead: (data) => axios.post(`${API_URL}/public/leads`, data),
  getJob: (id) => axios.get(`${API_URL}/public/jobs/${id}`)
};

// Resolve local upload relative paths or absolute Cloudinary URLs
export const resolveResumeUrl = (url) => {
  if (!url) return '';
  if (url.startsWith('http://') || url.startsWith('https://')) return url;
  // Fallback to backend base url
  const cleanApi = rawApi.replace(/\/+$/, '');
  return `${cleanApi}${url.startsWith('/') ? '' : '/'}${url}`;
};

// Portfolio APIs (public, no auth required)
export const portfolioAPI = {
  getPortfolioStudents: (params) => api.get('/users/portfolio', { params }),
  getPortfolioCampuses: () => api.get('/users/portfolio/campuses'),
  getPortfolioSkills: () => api.get('/users/portfolio/skills')
};

export default api;
