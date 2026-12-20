import { useState, useEffect } from 'react';
import { useNavigate, useLocation, Link } from 'react-router-dom';
import { useAuth } from '../../context/AuthContext';
import { applicationAPI, jobAPI, settingsAPI, resolveResumeUrl } from '../../services/api';
import { LoadingSpinner, StatusBadge, Pagination, EmptyState, Modal } from '../../components/common/UIComponents';
import { Search, Filter, Eye, CheckCircle, XCircle, Clock, MessageSquare, Download, Users, ExternalLink, Mail, ShieldAlert, Layers } from 'lucide-react';
import PipelineBottleneckAnalyzer from '../../components/common/PipelineBottleneckAnalyzer';
import toast from 'react-hot-toast';

import { formatDisplayDate } from '../../utils/dateFormat';
const Applications = () => {
  const navigate = useNavigate();
  const location = useLocation();
  const { user } = useAuth();
  const [appSubTab, setAppSubTab] = useState('list'); // 'list' | 'bottlenecks'

  const canManageJob = (job) => {
    if (!user) return false;
    // Removing the blocker: all coordinators and managers can edit any job or student movement.
    return true;
  };

  const [applications, setApplications] = useState([]);
  const [jobs, setJobs] = useState([]);
  const [loading, setLoading] = useState(true);
  const [filters, setFilters] = useState({
    status: '',
    job: '',
    search: '',
    myLeads: false
  });
  const [daysFilter, setDaysFilter] = useState('');
  const [searchInput, setSearchInput] = useState('');
  const [selectedJobTitle, setSelectedJobTitle] = useState('');
  const [groupByCompany, setGroupByCompany] = useState(false);
  const [pagination, setPagination] = useState({ page: 1, totalPages: 1, total: 0 });
  const [selectedApplication, setSelectedApplication] = useState(null);
  const [selectedIds, setSelectedIds] = useState([]);
  const [showDetailModal, setShowDetailModal] = useState(false);
  const [showFeedbackModal, setShowFeedbackModal] = useState(false);
  const [feedback, setFeedback] = useState('');
  const [newStatus, setNewStatus] = useState('');
  const [selectedRoundIndex, setSelectedRoundIndex] = useState(0);
  const [discordThreadId, setDiscordThreadId] = useState('');
  const [pipelineStages, setPipelineStages] = useState([]);
  const [statusCounts, setStatusCounts] = useState({});
  const [loadingStatusCounts, setLoadingStatusCounts] = useState(true);

  const getStudentDisplayName = (student) => {
    if (!student) return '';
    if (student.name) return student.name;
    return [student.firstName, student.lastName].filter(Boolean).join(' ').trim();
  };

  // The API returns studentProfile (plus the resolvedProfile virtual, which prefers Ghar values).
  const getStudentField = (student, key) => student?.resolvedProfile?.[key] || student?.studentProfile?.[key] || '';
  // The resume the student chose for this application comes first, then their profile resume.
  const getApplicationResume = (app) => app?.resumeSnapshot?.url || app?.resume || '';
  const getProfileResume = (student) => student?.studentProfile?.resume || student?.studentProfile?.resumeLink || '';
  const getAnyResume = (app) => getApplicationResume(app) || getProfileResume(app?.student);

  useEffect(() => {
    fetchApplications();
  }, [filters.status, filters.job, filters.search, filters.myLeads, daysFilter, pagination.page]);

  useEffect(() => {
    fetchJobs();
    fetchPipelineStages();
  }, []);

  // Pill counts use the same filters as the list (everything except the status itself)
  useEffect(() => {
    fetchStatusCounts();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filters.job, filters.search, filters.myLeads, daysFilter]);

  useEffect(() => {
    setSearchInput(filters.search);
  }, [filters.search]);

  const fetchStatusCounts = async () => {
    try {
      setLoadingStatusCounts(true);
      // Same endpoint and filters as the list, so each pill's number matches what clicking it shows.
      const res = await applicationAPI.getApplications({
        summary: 'counts',
        forceRefresh: true,
        ...(filters.search && { search: filters.search }),
        ...(filters.job && { job: filters.job }),
        ...(daysFilter && { daysBucket: daysFilter }),
        ...(filters.myLeads && { myLeads: 'true' })
      });
      const byStatus = res.data?.byStatus || {};
      setStatusCounts({ ...byStatus, '': res.data?.counts?.total || 0 });
    } catch (e) {
      console.error('Error fetching status counts:', e);
      setStatusCounts({});
    } finally {
      setLoadingStatusCounts(false);
    }
  };

  const fetchPipelineStages = async () => {
    try {
      const response = await settingsAPI.getPipelineStages();
      const stages = response.data?.data || [];
      if (stages.length > 0) {
        setPipelineStages(stages);
      } else {
        // Fallback to defaults if no stages configured
        setPipelineStages([
          { id: 'applied', label: 'Applied' },
          { id: 'under_review', label: 'Under Review' },
          { id: 'shortlisted', label: 'Shortlisted' },
          { id: 'interviewing', label: 'Interviewing' },
          { id: 'hired', label: 'Hired' },
          { id: 'rejected', label: 'Rejected' },
        ]);
      }
    } catch (e) {
      console.error('Error fetching pipeline stages:', e);
    }
  };

  // Apply job filter from URL query ?job=<id> so links like "View applicants" open a filtered view
  useEffect(() => {
    const params = new URLSearchParams(location.search);
    const jobParam = params.get('job') || '';
    if (jobParam && jobParam !== filters.job) {
      setFilters(prev => ({ ...prev, job: jobParam }));
      setPagination(prev => ({ ...prev, page: 1 }));
    }
    // If job param is cleared in URL, remove filter
    if (!jobParam && filters.job) {
      setFilters(prev => ({ ...prev, job: '' }));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [location.search]);

  // Handle appId from URL for deep linking
  useEffect(() => {
    const params = new URLSearchParams(location.search);
    const appId = params.get('appId');
    if (appId) {
      openApplicationDetails(appId);
    }
  }, [location.search]);

  // Keep selected job title in sync when filters.job changes; fetch job if necessary
  useEffect(() => {
    if (!filters.job) {
      setSelectedJobTitle('');
      return;
    }

    const found = jobs.find(j => String(j._id) === String(filters.job));
    if (found) {
      setSelectedJobTitle(`${found.title} - ${found.company?.name || ''}`);
      // Also update URL if not present
      const params = new URLSearchParams(location.search);
      if (params.get('job') !== String(filters.job)) {
        params.set('job', filters.job);
        navigate({ search: params.toString() ? `?${params.toString()}` : '' }, { replace: true });
      }
      return;
    }

    // If job not in list yet, fetch it directly
    const fetchJobTitle = async () => {
      try {
        const res = await jobAPI.getJob(filters.job);
        setSelectedJobTitle(`${res.data.job.title} - ${res.data.job.company?.name || ''}`);
      } catch (err) {
        setSelectedJobTitle('');
      }
    };

    fetchJobTitle();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filters.job, jobs]);

  const clearJobFilter = () => {
    setFilters(prev => ({ ...prev, job: '' }));
    setPagination(prev => ({ ...prev, page: 1 }));
    const params = new URLSearchParams(location.search);
    params.delete('job');
    navigate({ search: params.toString() ? `?${params.toString()}` : '' }, { replace: true });
  };

  const applySearch = (event) => {
    event.preventDefault();
    setFilters(prev => ({ ...prev, search: searchInput.trim() }));
    setPagination(prev => ({ ...prev, page: 1 }));
  };

  const getDaysPassed = (createdAt) => {
    if (!createdAt) return 0;
    const diffMs = Date.now() - new Date(createdAt).getTime();
    if (Number.isNaN(diffMs)) return 0;
    return Math.max(0, Math.floor(diffMs / (1000 * 60 * 60 * 24)));
  };

  // Same boundaries as the backend daysBucket filter: green = created within the last 10 x 24h,
  // yellow = within 20 x 24h, red = older.
  const DAY_MS = 1000 * 60 * 60 * 24;
  const getDaysBucket = (createdAt) => {
    const ageMs = createdAt ? Date.now() - new Date(createdAt).getTime() : 0;
    if (!(ageMs > 10 * DAY_MS)) return 'green';
    if (ageMs <= 20 * DAY_MS) return 'yellow';
    return 'red';
  };

  const getDaysBadgeClasses = (createdAt) => {
    const bucket = getDaysBucket(createdAt);
    if (bucket === 'green') return 'bg-green-100 text-green-700 border-green-200';
    if (bucket === 'yellow') return 'bg-yellow-100 text-yellow-700 border-yellow-200';
    return 'bg-red-100 text-red-700 border-red-200';
  };

  const handleJobSelect = (jobId) => {
    setFilters(prev => ({ ...prev, job: jobId }));
    setPagination(prev => ({ ...prev, page: 1 }));
    const params = new URLSearchParams(location.search);
    if (jobId) params.set('job', jobId);
    else params.delete('job');
    navigate({ search: params.toString() ? `?${params.toString()}` : '' }, { replace: true });
  };

  const fetchJobs = async () => {
    try {
      const response = await jobAPI.getJobs({ limit: 100, summary: 'lite' });
      const fetched = response.data.jobs || [];
      setJobs(fetched);

      // If a job filter is active, try to resolve its title for the filter pill
      if (filters.job) {
        const found = fetched.find(j => String(j._id) === String(filters.job));
        if (found) setSelectedJobTitle(`${found.title} - ${found.company?.name || ''}`);
      }
    } catch (error) {
      console.error('Error fetching jobs:', error);
    }
  };

  const fetchApplications = async () => {
    try {
      setLoading(true);
      const params = {
        page: pagination.page,
        limit: 10,
        summary: 'lite',
        ...(filters.search && { search: filters.search }),
        ...(filters.status && { status: filters.status }),
        ...(filters.job && { job: filters.job }),
        ...(daysFilter && { daysBucket: daysFilter }),
        ...(filters.myLeads && { myLeads: 'true' })
      };
      const response = await applicationAPI.getApplications(params);
      setApplications(response.data.applications || []);
      // Backend returns pagination under response.data.pagination: { current, pages, total }
      const pag = response.data.pagination || {};
      setPagination({
        page: pag.current || 1,
        totalPages: pag.pages || 1,
        total: pag.total || 0
      });
    } catch (error) {
      toast.error('Error fetching applications');
    } finally {
      setLoading(false);
    }
  };

  const openApplicationDetails = async (appId) => {
    try {
      const response = await applicationAPI.getApplication(appId);
      setSelectedApplication(response.data);
      setShowDetailModal(true);
    } catch (error) {
      toast.error('Error loading application details');
      console.error('Error fetching application for details:', error);
    }
  };

  const handleStatusUpdate = async (status, withFeedback = false) => {
    if (!selectedApplication) return;

    const requiresFeedback = ['selected', 'rejected'].includes(status);
    if (requiresFeedback && !feedback.trim()) {
      toast.error('A coordinator note is required for selected and rejected decisions.');
      return;
    }

    try {
      await applicationAPI.updateStatus(selectedApplication._id, status, withFeedback ? feedback : undefined);
      toast.success(`Application ${status}`);
      setShowDetailModal(false);
      setShowFeedbackModal(false);
      setFeedback('');
      fetchApplications();
      fetchStatusCounts();
    } catch (error) {
      toast.error(error?.response?.data?.message || 'Error updating status');
    }
  };

  const [showBulkModal, setShowBulkModal] = useState(false);
  const [bulkStatus, setBulkStatus] = useState('');

  const handleBulkUpdate = async (action = 'set_status') => {
    if (selectedIds.length === 0) return;

    const selectedApps = applications.filter(a => selectedIds.includes(a._id));
    const uniqueJobIds = [...new Set(selectedApps.map(a => a.job?._id))];

    if (uniqueJobIds.length > 1) {
      toast.error('Please select applications from a single job for bulk actions');
      return;
    }

    const jobId = uniqueJobIds[0];
    const jobObj = jobs.find(j => String(j._id) === String(jobId));

    if (!canManageJob(jobObj)) {
      toast.error("Only the job's assigned coordinator or a manager may perform bulk actions for this job");
      return;
    }

    try {
      // Logic mirrored from handleTriageConfirm in Jobs.jsx
      if (action === 'set_status') {
        const payload = {
          applicationIds: selectedIds,
          action: 'set_status',
          status: bulkStatus,
          generalFeedback: feedback
        };

        // Handle interview rounds if target status is interviewing
        const isInterviewing = bulkStatus === 'interviewing' || bulkStatus === 'shortlisted' || (pipelineStages.find(s => s.id === bulkStatus)?.label?.toLowerCase().includes('interview'));
        if (isInterviewing && jobObj?.interviewRounds?.length > 0) {
          payload.targetRound = selectedRoundIndex;
          payload.roundName = jobObj.interviewRounds[selectedRoundIndex]?.name;
        }

        await jobAPI.bulkUpdate(jobId, payload);
      } else if (action === 'advance_round') {
        await jobAPI.bulkUpdate(jobId, {
          applicationIds: selectedIds,
          action: 'advance_round',
          advanceBy: 1,
          generalFeedback: feedback
        });
      }

      toast.success('Bulk update completed successfully');
      setSelectedIds([]);
      setShowBulkModal(false);
      setFeedback('');
      setBulkStatus('');
      setSelectedRoundIndex(0);
      fetchApplications();
      fetchStatusCounts();
    } catch (error) {
      console.error('Bulk update error', error);
      const msg = error?.response?.data?.message || error?.message || 'Bulk update failed';
      toast.error(msg);
    }
  };

  const openFeedbackModal = (status) => {
    setNewStatus(status);
    setShowDetailModal(false);
    setShowFeedbackModal(true);
  };

  const filteredApplications = applications.filter(app => {
    // Enforce server-side filters client-side as a safety net
    if (filters.job && String(app.job?._id || app.job) !== String(filters.job)) return false;
    if (filters.status && app.status !== filters.status) return false;
    if (daysFilter && getDaysBucket(app.createdAt) !== daysFilter) return false;

    if (!filters.search) return true;
    const searchLower = filters.search.toLowerCase();
    return (
      getStudentDisplayName(app.student).toLowerCase().includes(searchLower) ||
      app.student?.email?.toLowerCase().includes(searchLower) ||
      app.job?.title?.toLowerCase().includes(searchLower) ||
      app.job?.company?.name?.toLowerCase().includes(searchLower)
    );
  });

  // Group applications by company when requested
  const appsGroupedByCompany = filteredApplications.reduce((acc, app) => {
    const companyName = app.job?.company?.name || 'Unknown';
    acc[companyName] = acc[companyName] || [];
    acc[companyName].push(app);
    return acc;
  }, {});

  const renderApplicationsCards = (apps) => {
    return (
      <div className="md:hidden space-y-4">
        {apps.map((app) => (
          <div key={app._id} className="card p-4 space-y-4">
            <div className="flex items-start justify-between">
              <div className="flex items-center gap-3">
                <input
                  type="checkbox"
                  checked={selectedIds.includes(app._id)}
                  onChange={(e) => {
                    if (e.target.checked) setSelectedIds(prev => [...new Set([...prev, app._id])]);
                    else setSelectedIds(prev => prev.filter(id => id !== app._id));
                  }}
                  className="mt-1 sticky top-0"
                />
                <div>
                  <p className="font-bold text-gray-900">{getStudentDisplayName(app.student) || 'Student'}</p>
                  <p className="text-sm text-gray-500">{app.student?.email}</p>
                </div>
              </div>
              <StatusBadge status={app.status} application={app} />
            </div>

            <div className="grid grid-cols-2 gap-4 py-3 border-y border-gray-50">
              <div className="col-span-1">
                <p className="text-[10px] font-bold text-gray-400 uppercase tracking-widest">Job</p>
                <p className="text-sm font-medium text-gray-900 truncate">{app.job?.title}</p>
                <p className="text-xs text-gray-500 truncate">{app.job?.company?.name}</p>
              </div>
              <div className="col-span-1">
                <p className="text-[10px] font-bold text-gray-400 uppercase tracking-widest">Applied On</p>
                <p className="text-sm text-gray-600">{formatDisplayDate(app.createdAt)}</p>
              </div>
              <div className="col-span-1">
                <p className="text-[10px] font-bold text-gray-400 uppercase tracking-widest">Days Passed</p>
                <span className={`inline-flex items-center px-2.5 py-1 rounded-full text-xs font-bold border ${getDaysBadgeClasses(app.createdAt)}`}>
                  {getDaysPassed(app.createdAt)}d
                </span>
              </div>
              <div className="col-span-1">
                <p className="text-[10px] font-bold text-gray-400 uppercase tracking-widest">Current Round</p>
                <p className="text-sm text-gray-600">{app.currentRound !== undefined ? `Round ${app.currentRound + 1}` : '-'}</p>
              </div>
            </div>

            <div className="flex items-center gap-2">
              {app.job?._id && (
                <Link
                  to={`/jobs/${app.job._id}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="flex-1 flex items-center justify-center gap-2 px-4 py-2 text-sm font-medium text-indigo-600 bg-indigo-50 rounded-lg hover:bg-indigo-100 transition"
                >
                  <ExternalLink className="w-4 h-4" />
                  Job Page
                </Link>
              )}
              <button
                onClick={() => openApplicationDetails(app._id)}
                className="flex-1 flex items-center justify-center gap-2 px-4 py-2 text-sm font-medium text-primary-600 bg-primary-50 rounded-lg hover:bg-primary-100 transition"
              >
                <Eye className="w-4 h-4" />
                Details
              </button>
                {getAnyResume(app) && (
                <a
                  href={resolveResumeUrl(getAnyResume(app))}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="p-2 text-gray-600 hover:text-green-600 hover:bg-green-50 rounded-lg transition"
                >
                  <Download className="w-4 h-4" />
                </a>
              )}
            </div>
          </div>
        ))}
      </div>
    );
  };

  const renderApplicationsTable = (apps) => {
    const selectedApps = applications.filter(a => selectedIds.includes(a._id));
    const uniqueJobIds = [...new Set(selectedApps.map(a => a.job?._id))];

    return (
      <div className="space-y-4">
        {selectedIds.length > 0 && (
          <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 p-3 bg-primary-50 rounded-xl border border-primary-100">
            <div className="text-sm font-bold text-primary-900">{selectedIds.length} applicants selected</div>
            <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto">
              <button
                className="flex-1 sm:flex-none btn btn-primary text-xs py-2"
                onClick={() => setShowBulkModal(true)}
                disabled={selectedIds.length === 0 || uniqueJobIds.length > 1}
                title={uniqueJobIds.length > 1 ? 'Select applications from a single job to perform bulk actions' : 'Bulk change status'}
              >
                <MessageSquare className="w-3 h-3 mr-1" />
                Change Status
              </button>
              <button
                className="flex-1 sm:flex-none btn btn-outline bg-white text-xs py-2"
                onClick={() => { setShowBulkModal(true); setNewStatus('advance'); }}
                disabled={selectedIds.length === 0 || uniqueJobIds.length > 1}
                title={uniqueJobIds.length > 1 ? 'Select applications from a single job to perform bulk actions' : 'Advance round for selected'}
              >
                Advance Round
              </button>
              <button className="flex-1 sm:flex-none btn btn-secondary text-xs py-2" onClick={() => setSelectedIds([])}>Clear</button>
            </div>
          </div>
        )}

        <div className="hidden md:block overflow-x-auto">
          <table className="w-full">
            <thead className="bg-gray-50 border-b">
              <tr>
                <th className="px-4 py-3 text-left text-sm font-semibold text-gray-600">
                  <input
                    type="checkbox"
                    checked={selectedIds.length > 0 && selectedIds.length === apps.length}
                    onChange={(e) => {
                      if (e.target.checked) setSelectedIds(apps.map(a => a._id));
                      else setSelectedIds([]);
                    }}
                  />
                </th>
                <th className="px-4 py-3 text-left text-sm font-semibold text-gray-600">Student</th>
                <th className="px-4 py-3 text-left text-sm font-semibold text-gray-600">Job</th>
                <th className="px-4 py-3 text-left text-sm font-semibold text-gray-600">Applied On</th>
                <th className="px-4 py-3 text-left text-sm font-semibold text-gray-600">Days Passed</th>
                <th className="px-4 py-3 text-left text-sm font-semibold text-gray-600">Status</th>
                <th className="px-4 py-3 text-left text-sm font-semibold text-gray-600">Current Round</th>
                <th className="px-4 py-3 text-left text-sm font-semibold text-gray-600">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {apps.map((app) => (
                <tr key={app._id} className="hover:bg-gray-50">
                  <td className="px-4 py-3">
                    <input
                      type="checkbox"
                      checked={selectedIds.includes(app._id)}
                      onChange={(e) => {
                        if (e.target.checked) setSelectedIds(prev => [...new Set([...prev, app._id])]);
                        else setSelectedIds(prev => prev.filter(id => id !== app._id));
                      }}
                    />
                  </td>
                  <td className="px-4 py-3">
                    <div>
                      <p className="font-medium text-gray-900">{getStudentDisplayName(app.student) || 'Student'}</p>
                    </div>
                  </td>
                  <td className="px-4 py-3">
                    <div>
                      <p className="font-medium text-gray-900">{app.job?.title}</p>
                      <p className="text-sm text-gray-500">{app.job?.company?.name}</p>
                    </div>
                  </td>
                  <td className="px-4 py-3 text-sm text-gray-600">{formatDisplayDate(app.createdAt)}</td>
                  <td className="px-4 py-3">
                    <span className={`inline-flex items-center px-2.5 py-1 rounded-full text-xs font-bold border ${getDaysBadgeClasses(app.createdAt)}`}>
                      {getDaysPassed(app.createdAt)}d
                    </span>
                  </td>
                  <td className="px-4 py-3"><StatusBadge status={app.status} application={app} /></td>
                  <td className="px-4 py-3 text-sm text-gray-600">{app.currentRound !== undefined ? `Round ${app.currentRound + 1}` : '-'}</td>
                  <td className="px-4 py-3">
                    <div className="flex items-center gap-2">
                      {app.job?._id && (
                        <Link
                          to={`/jobs/${app.job._id}`}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="p-2 text-gray-600 hover:text-indigo-600 hover:bg-indigo-50 rounded-lg transition"
                          title="View Job Page"
                        >
                          <ExternalLink className="w-4 h-4" />
                        </Link>
                      )}
                      <button
                        onClick={() => openApplicationDetails(app._id)}
                        className="p-2 text-gray-600 hover:text-primary-600 hover:bg-primary-50 rounded-lg transition"
                        title="View Details"
                      >
                        <Eye className="w-4 h-4" />
                      </button>
                      {getAnyResume(app) && (
                        <a
                          href={resolveResumeUrl(getAnyResume(app))}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="p-2 text-gray-600 hover:text-green-600 hover:bg-green-50 rounded-lg transition"
                          title="Download Resume"
                        >
                          <Download className="w-4 h-4" />
                        </a>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {renderApplicationsCards(apps)}
      </div>
    );
  };

  const applicationsContent = loading ? (
    <div className="animate-pulse space-y-4">
      {/* Desktop table skeleton – hidden on mobile */}
      <div className="hidden md:block overflow-x-auto">
        <table className="w-full">
          <thead className="bg-gray-50 border-b">
            <tr>
              {['', 'Student', 'Job', 'Applied On', 'Days Passed', 'Status', 'Current Round', 'Actions'].map((h, i) => (
                <th key={i} className="px-4 py-3 text-left">
                  <div className="h-3 w-16 bg-gray-200 rounded-md" />
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y">
            {[...Array(8)].map((_, i) => (
              <tr key={i} className="hover:bg-gray-50">
                {/* Checkbox */}
                <td className="px-4 py-3">
                  <div className="w-4 h-4 bg-gray-200 rounded" />
                </td>
                {/* Student name + email */}
                <td className="px-4 py-3">
                  <div className="space-y-1.5">
                    <div className="h-4 w-32 bg-gray-200 rounded-md" />
                    <div className="h-3 w-44 bg-gray-200 rounded-md" />
                  </div>
                </td>
                {/* Job title + company */}
                <td className="px-4 py-3">
                  <div className="space-y-1.5">
                    <div className="h-4 w-36 bg-gray-200 rounded-md" />
                    <div className="h-3 w-24 bg-gray-200 rounded-md" />
                  </div>
                </td>
                {/* Applied on */}
                <td className="px-4 py-3">
                  <div className="h-4 w-20 bg-gray-200 rounded-md" />
                </td>
                {/* Status badge */}
                <td className="px-4 py-3">
                  <div className="h-6 w-20 bg-gray-200 rounded-full" />
                </td>
                {/* Round */}
                <td className="px-4 py-3">
                  <div className="h-4 w-16 bg-gray-200 rounded-md" />
                </td>
                {/* Actions */}
                <td className="px-4 py-3">
                  <div className="flex items-center gap-2">
                    <div className="w-8 h-8 bg-gray-200 rounded-lg" />
                    <div className="w-8 h-8 bg-gray-200 rounded-lg" />
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* Mobile card skeleton – shown only on mobile */}
      <div className="md:hidden space-y-4">
        {[...Array(5)].map((_, i) => (
          <div key={i} className="card p-4 space-y-4">
            {/* Top: name + status badge */}
            <div className="flex items-start justify-between">
              <div className="flex items-center gap-3">
                <div className="w-4 h-4 bg-gray-200 rounded mt-1" />
                <div className="space-y-1.5">
                  <div className="h-4 w-32 bg-gray-200 rounded-md" />
                  <div className="h-3 w-44 bg-gray-200 rounded-md" />
                </div>
              </div>
              <div className="h-6 w-20 bg-gray-200 rounded-full" />
            </div>
            {/* Grid: Job / Applied On / Round */}
            <div className="grid grid-cols-2 gap-4 py-3 border-y border-gray-50">
              <div className="space-y-1.5">
                <div className="h-2 w-8 bg-gray-200 rounded-md" />
                <div className="h-4 w-28 bg-gray-200 rounded-md" />
                <div className="h-3 w-20 bg-gray-200 rounded-md" />
              </div>
              <div className="space-y-1.5">
                <div className="h-2 w-14 bg-gray-200 rounded-md" />
                <div className="h-4 w-20 bg-gray-200 rounded-md" />
              </div>
              <div className="space-y-1.5">
                <div className="h-2 w-16 bg-gray-200 rounded-md" />
                <div className="h-4 w-16 bg-gray-200 rounded-md" />
              </div>
            </div>
            {/* Action buttons */}
            <div className="flex items-center gap-2">
              <div className="flex-1 h-9 bg-gray-200 rounded-lg" />
              <div className="w-9 h-9 bg-gray-200 rounded-lg" />
            </div>
          </div>
        ))}
      </div>
    </div>
  ) : filteredApplications.length === 0 ? (
    <EmptyState icon={Users} title="No applications found" description="No applications match your current filters" />
  ) : groupByCompany ? (
    <div className="space-y-4">
      {Object.entries(appsGroupedByCompany).map(([company, apps]) => (
        <div key={company} className="card">
          <div className="flex items-center justify-between mb-4">
            <div>
              <h3 className="font-semibold text-gray-900">{company}</h3>
              <p className="text-sm text-gray-500">{apps.length} applications</p>
            </div>
          </div>
          {renderApplicationsTable(apps)}
        </div>
      ))}
    </div>
  ) : (
    renderApplicationsTable(filteredApplications)
  );

  const getStatusIcon = (status) => {
    switch (status) {
      case 'pending': return <Clock className="w-4 h-4" />;
      case 'under_review': return <Eye className="w-4 h-4" />;
      case 'shortlisted': return <CheckCircle className="w-4 h-4" />;
      case 'rejected': return <XCircle className="w-4 h-4" />;
      case 'selected': return <CheckCircle className="w-4 h-4" />;
      default: return null;
    }
  };

  // Statuses applications actually carry (triage writes application_stage / hr_shortlisting /
  // interviewing / in_progress). Any other status found in the data is appended after these.
  const STATUS_LABELS = {
    applied: 'Applied',
    application_stage: 'Application Stage',
    hr_shortlisting: 'HR Shortlisting',
    shortlisted: 'Shortlisted',
    interviewing: 'Interviewing',
    in_progress: 'In Progress',
    selected: 'Selected',
    rejected: 'Rejected',
    withdrawn: 'Withdrawn',
    interested: 'Interested'
  };
  const getStatusLabel = (status) => STATUS_LABELS[status] || (status || '').replace(/_/g, ' ');
  const knownStatuses = Object.keys(STATUS_LABELS);
  const extraStatuses = Object.keys(statusCounts)
    .filter(s => s && !knownStatuses.includes(s) && statusCounts[s] > 0);
  if (filters.status && !knownStatuses.includes(filters.status) && !extraStatuses.includes(filters.status)) {
    extraStatuses.push(filters.status);
  }
  const listStatuses = [...knownStatuses, ...extraStatuses];

  const statusOptions = [
    { value: '', label: 'All Status' },
    ...listStatuses.map(s => ({ value: s, label: getStatusLabel(s) }))
  ];

  const selectStatusFilter = (status) => {
    setFilters(prev => ({ ...prev, status }));
    setPagination(prev => ({ ...prev, page: 1 }));
  };

  // Actions offered in the detail modal for each non-final status. Order: applied-like (0) →
  // HR shortlisting (1) → shortlisted (2) → interviewing / in progress (3).
  const STAGE_ORDER = {
    applied: 0, application_stage: 0, pending: 0, under_review: 0, interested: 0,
    hr_shortlisting: 1, shortlisted: 2, interviewing: 3, in_progress: 3
  };
  const FINAL_STATUSES = ['selected', 'rejected', 'withdrawn', 'filled', 'closed', 'placed', 'offered'];

  return (
    <div className="space-y-6 animate-fadeIn">
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-gray-900">Applications Management</h1>
          <p className="text-gray-600">Review student applications, manage hiring stages, and analyze bottlenecks</p>
        </div>
        <div className="flex items-center gap-3">
          <div className="flex bg-gray-100 p-1 rounded-lg border border-gray-200">
            <button
              onClick={() => setAppSubTab('list')}
              className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-all flex items-center gap-1.5 ${
                appSubTab === 'list'
                  ? 'bg-white text-primary-600 shadow-sm'
                  : 'text-gray-600 hover:text-gray-900'
              }`}
            >
              <Layers className="w-3.5 h-3.5" /> All Applications
            </button>
            <button
              onClick={() => setAppSubTab('bottlenecks')}
              className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-all flex items-center gap-1.5 ${
                appSubTab === 'bottlenecks'
                  ? 'bg-white text-primary-600 shadow-sm'
                  : 'text-gray-600 hover:text-gray-900'
              }`}
            >
              <ShieldAlert className="w-3.5 h-3.5 text-indigo-600" /> Bottleneck & Stagnation Analyzer
            </button>
          </div>
          <div className="flex items-center gap-2 text-sm text-gray-500">
            <Users className="w-4 h-4" />
            <span>{pagination.total} total</span>
          </div>
        </div>
      </div>

      {appSubTab === 'bottlenecks' ? (
        <PipelineBottleneckAnalyzer embedded={true} />
      ) : (
        <>

      {/* Status counts card */}
      <div className="card">
          <div className="flex items-center justify-between mb-2">
            <h3 className="text-sm font-semibold text-gray-700">Applications by Status</h3>
            <div className="flex items-center gap-2">
              {loadingStatusCounts && <LoadingSpinner size="sm" />}
              <button
                className="text-xs text-gray-500 hover:underline"
                onClick={() => { fetchStatusCounts(); fetchApplications(); }}
              >
                Refresh
              </button>
            </div>
          </div>
        <div className="grid grid-cols-2 md:grid-cols-6 gap-2">
          {(() => {
            const display = ['', ...listStatuses];
              return display.map(s => (
              <button
                key={s || 'all'}
                onClick={() => selectStatusFilter(s)}
                className={`flex items-center justify-between gap-3 p-2 rounded-lg text-sm ${filters.status === s ? 'bg-primary-50 border border-primary-100' : 'bg-gray-50 border border-gray-100'}`}
              >
                <span className="capitalize">{s === '' ? 'All' : getStatusLabel(s)}</span>
                <span className="font-medium text-gray-700">{loadingStatusCounts ? '—' : (statusCounts[s] || 0)}</span>
              </button>
            ));
          })()}
        </div>
      </div>

      {/* Filters */}
      <div className="card border-none shadow-sm bg-gray-50/50">
        <div className="grid grid-cols-1 md:grid-cols-12 gap-4">
          <form className="md:col-span-5 flex items-stretch gap-2" onSubmit={applySearch}>
            <div className="flex items-center justify-center w-11 shrink-0 bg-white border border-gray-200 rounded-xl text-gray-400">
              <Search className="w-4 h-4" />
            </div>
            <input
              type="text"
              placeholder="Search student, email, or job..."
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
              className="min-w-0 flex-1 bg-white border-gray-200 focus:border-primary-500 transition-all rounded-xl px-4"
            />
            <button
              type="submit"
              className="shrink-0 px-4 py-2 text-xs font-semibold text-white bg-primary-600 rounded-xl hover:bg-primary-700 transition"
            >
              Search
            </button>
          </form>

          <div className="md:col-span-3">
            <select
              value={filters.status}
              onChange={(e) => selectStatusFilter(e.target.value)}
              className="w-full bg-white border-gray-200 focus:border-primary-500 rounded-xl"
            >
              {statusOptions.map(opt => (
                <option key={opt.value} value={opt.value}>{opt.label}</option>
              ))}
            </select>
          </div>

          <div className="md:col-span-4">
            <select
              value={filters.job}
              onChange={(e) => handleJobSelect(e.target.value)}
              className="w-full bg-white border-gray-200 focus:border-primary-500 rounded-xl"
            >
              <option value="">All Job Postings</option>
              {jobs.map(job => (
                <option key={job._id} value={job._id}>
                  {job.title} ({job.company?.name})
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-6 mt-4 px-1">
          <label className="flex items-center gap-3 cursor-pointer group">
            <div className={`w-10 h-5 rounded-full relative transition-colors ${filters.myLeads ? 'bg-primary-600' : 'bg-gray-300'}`}>
              <input
                type="checkbox"
                className="sr-only"
                checked={filters.myLeads}
                onChange={(e) => setFilters({ ...filters, myLeads: e.target.checked })}
              />
              <div className={`absolute top-1 w-3 h-3 bg-white rounded-full transition-transform ${filters.myLeads ? 'translate-x-6' : 'translate-x-1'}`} />
            </div>
            <span className="text-sm font-medium text-gray-700 group-hover:text-primary-600 transition-colors">My Leads Only</span>
          </label>

          <label className="flex items-center gap-3 cursor-pointer group">
            <div className={`w-10 h-5 rounded-full relative transition-colors ${groupByCompany ? 'bg-indigo-600' : 'bg-gray-300'}`}>
              <input
                type="checkbox"
                className="sr-only"
                checked={groupByCompany}
                onChange={(e) => setGroupByCompany(e.target.checked)}
              />
              <div className={`absolute top-1 w-3 h-3 bg-white rounded-full transition-transform ${groupByCompany ? 'translate-x-6' : 'translate-x-1'}`} />
            </div>
            <span className="text-sm font-medium text-gray-700 group-hover:text-indigo-600 transition-colors">Group by Company</span>
          </label>

          <div className="flex items-center gap-2 flex-wrap">
            {[
              { value: '', label: 'All Ages', className: 'bg-gray-50 text-gray-600 border-gray-200 hover:bg-gray-100' },
              { value: 'green', label: '≤10d', className: 'bg-green-50 text-green-700 border-green-200 hover:bg-green-100' },
              { value: 'yellow', label: '10-20d', className: 'bg-yellow-50 text-yellow-700 border-yellow-200 hover:bg-yellow-100' },
              { value: 'red', label: '>20d', className: 'bg-red-50 text-red-700 border-red-200 hover:bg-red-100' }
            ].map((bucket) => (
              <button
                key={bucket.value || 'all-days'}
                type="button"
                onClick={() => { setDaysFilter(bucket.value); setPagination(prev => ({ ...prev, page: 1 })); }}
                className={`px-3 py-1.5 rounded-full text-xs font-bold border transition ${daysFilter === bucket.value ? 'bg-gray-900 text-white border-gray-900' : bucket.className}`}
              >
                {bucket.label}
              </button>
            ))}
          </div>

          {/* New Active Filters Count */}
          {(filters.status !== '' || filters.job !== '' || filters.myLeads || daysFilter) && (
            <button
              onClick={() => {
                setFilters({ search: '', status: '', job: '', myLeads: false });
                setGroupByCompany(false);
                setDaysFilter('');
              }}
              className="text-xs font-bold text-red-500 hover:text-red-700 uppercase tracking-wider ml-auto"
            >
              Clear All Filters
            </button>
          )}
        </div>
      </div>
      {/* Filter pill for active job filter */}
      {filters.job && selectedJobTitle && (
        <div className="mt-3 flex items-center gap-2">
          <div className="px-3 py-1 bg-blue-50 border border-blue-100 rounded-full text-sm flex items-center gap-3">
            <span className="text-sm text-blue-700">Filtered by: <strong className="ml-1">{selectedJobTitle}</strong></span>
            <button className="px-2 py-1 text-xs text-blue-600 bg-blue-100 rounded" onClick={clearJobFilter} aria-label="Clear job filter">Clear</button>
          </div>
        </div>
      )}
      {applicationsContent}

      {pagination.totalPages > 1 && (
        <Pagination
          current={pagination.page}
          total={pagination.totalPages}
          onPageChange={(page) => setPagination(prev => ({ ...prev, page }))}
        />
      )}

      {/* Application Detail Modal */}
      <Modal
        isOpen={showDetailModal}
        onClose={() => setShowDetailModal(false)}
        title="Application Details"
        size="lg"
      >
        {selectedApplication && (
          <div className="space-y-6">
            {/* Quick Actions Bar */}
            <div className="flex flex-wrap gap-2 p-1 bg-gray-50 rounded-xl border border-gray-100">
              {getApplicationResume(selectedApplication) && (
                <a
                  href={resolveResumeUrl(getApplicationResume(selectedApplication))}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="flex-1 flex items-center justify-center gap-2 px-3 py-2 bg-white text-primary-600 border border-primary-100 rounded-lg hover:bg-primary-50 transition shadow-sm text-xs font-bold uppercase tracking-tight"
                  title="Resume submitted with this application"
                >
                  <Download className="w-4 h-4" />
                  {selectedApplication.resumeSnapshot?.role ? `Resume (${selectedApplication.resumeSnapshot.role})` : 'Application Resume'}
                </a>
              )}
              {getProfileResume(selectedApplication.student) && getProfileResume(selectedApplication.student) !== getApplicationResume(selectedApplication) && (
                <a
                  href={resolveResumeUrl(getProfileResume(selectedApplication.student))}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="flex-1 flex items-center justify-center gap-2 px-3 py-2 bg-white text-gray-600 border border-gray-100 rounded-lg hover:bg-gray-50 transition shadow-sm text-xs font-bold uppercase tracking-tight"
                  title="Current resume on the student's profile"
                >
                  <Download className="w-4 h-4" />
                  Profile Resume
                </a>
              )}
              {[
                { label: 'LinkedIn', url: selectedApplication.student?.studentProfile?.linkedIn },
                { label: 'GitHub', url: selectedApplication.student?.studentProfile?.github },
                { label: 'Portfolio', url: selectedApplication.student?.studentProfile?.portfolio }
              ].filter(link => link.url).map((link) => (
                <a
                  key={link.label}
                  href={link.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="flex-1 flex items-center justify-center gap-2 px-3 py-2 bg-white text-indigo-600 border border-indigo-100 rounded-lg hover:bg-indigo-50 transition shadow-sm text-xs font-bold uppercase tracking-tight"
                >
                  <ExternalLink className="w-4 h-4" />
                  {link.label}
                </a>
              ))}
              <button
                onClick={() => {
                  navigator.clipboard.writeText(selectedApplication.student?.email);
                  toast.success('Email copied!');
                }}
                className="flex-1 flex items-center justify-center gap-2 px-3 py-2 bg-white text-gray-600 border border-gray-100 rounded-lg hover:bg-gray-50 transition shadow-sm text-xs font-bold uppercase tracking-tight"
              >
                <Mail className="w-4 h-4" />
                Email
              </button>
            </div>

            {/* Student Info */}
            <div className="bg-gray-50 rounded-lg p-4">
              <h3 className="font-semibold text-gray-900 mb-3">Student Information</h3>
              <div className="grid grid-cols-2 gap-4 text-sm">
                <div>
                  <p className="text-gray-500">Name</p>
                  <p className="font-medium">{getStudentDisplayName(selectedApplication.student) || 'Student'}</p>
                </div>
                <div>
                  <p className="text-gray-500">Email</p>
                  <p className="font-medium">{selectedApplication.student?.email}</p>
                </div>
                <div>
                  <p className="text-gray-500">School</p>
                  <p className="font-medium">{getStudentField(selectedApplication.student, 'currentSchool') || '-'}</p>
                </div>
                <div>
                  <p className="text-gray-500">Module</p>
                  <p className="font-medium">{getStudentField(selectedApplication.student, 'currentModule') || '-'}</p>
                </div>
              </div>
            </div>

            {/* Job Info */}
            <div className="bg-gray-50 rounded-lg p-4">
              <h3 className="font-semibold text-gray-900 mb-3">Job Information</h3>
              <div className="grid grid-cols-2 gap-4 text-sm">
                <div>
                  <p className="text-gray-500">Position</p>
                  <p className="font-medium">{selectedApplication.job?.title}</p>
                </div>
                <div>
                  <p className="text-gray-500">Company</p>
                  <p className="font-medium">{selectedApplication.job?.company?.name}</p>
                </div>
              </div>
            </div>

            {/* Application Status */}
            <div>
              <h3 className="font-semibold text-gray-900 mb-3">Current Status</h3>
              <div className="flex items-center gap-3">
                {getStatusIcon(selectedApplication.status)}
                <StatusBadge status={selectedApplication.status} application={selectedApplication} />
                <span className="text-sm text-gray-500">
                  Applied on {formatDisplayDate(selectedApplication.createdAt)}
                </span>
              </div>
            </div>

            {/* Cover Letter */}
            {selectedApplication.coverLetter && (
              <div>
                <h3 className="font-semibold text-gray-900 mb-2">Cover Letter</h3>
                <p className="text-sm text-gray-600 bg-gray-50 p-3 rounded-lg whitespace-pre-wrap">
                  {selectedApplication.coverLetter}
                </p>
              </div>
            )}

            {/* POC Recommendation */}
            {selectedApplication.specialRecommendation?.isRecommended && (
              <div className="bg-green-50 border border-green-200 rounded-lg p-4">
                <h3 className="font-semibold text-green-800 mb-2">POC Recommendation</h3>
                <p className="text-sm text-green-700">{selectedApplication.specialRecommendation.reason || 'Recommended by the Campus PoC'}</p>
                {selectedApplication.specialRecommendation.recommendedBy?.firstName && (
                  <p className="text-xs text-green-600 mt-1">
                    — {getStudentDisplayName(selectedApplication.specialRecommendation.recommendedBy)}
                  </p>
                )}
              </div>
            )}

            {/* Previous Feedback */}
            {(selectedApplication.feedback || selectedApplication.statusComment) && (
              <div className="bg-blue-50 border border-blue-200 rounded-lg p-4">
                <h3 className="font-semibold text-blue-800 mb-2">Previous Feedback</h3>
                <p className="text-sm text-blue-700">{selectedApplication.feedback || selectedApplication.statusComment}</p>
              </div>
            )}

            {/* Interview Rounds Progress */}
            {selectedApplication.roundResults?.length > 0 && (
              <div>
                <h3 className="font-semibold text-gray-900 mb-3">Interview Progress</h3>
                <div className="space-y-2">
                  {[...selectedApplication.roundResults]
                    .sort((a, b) => (a.round ?? 0) - (b.round ?? 0))
                    .map((round, index) => (
                    <div
                      key={index}
                      className={`flex items-center gap-3 p-3 rounded-lg ${round.status === 'passed' ? 'bg-green-50' :
                        round.status === 'failed' ? 'bg-red-50' :
                          round.status === 'scheduled' ? 'bg-yellow-50' : 'bg-gray-50'
                        }`}
                    >
                      <div className={`w-6 h-6 rounded-full flex items-center justify-center text-xs font-bold ${round.status === 'passed' ? 'bg-green-500 text-white' :
                        round.status === 'failed' ? 'bg-red-500 text-white' :
                          round.status === 'scheduled' ? 'bg-yellow-500 text-white' : 'bg-gray-300 text-gray-600'
                        }`}>
                        {(round.round ?? index) + 1}
                      </div>
                      <div className="flex-1">
                        <p className="font-medium text-sm">
                          {round.roundName || selectedApplication.job?.interviewRounds?.[round.round]?.name || `Round ${(round.round ?? index) + 1}`}
                        </p>
                        {round.scheduledDate && (
                          <p className="text-xs text-gray-500">Scheduled {formatDisplayDate(round.scheduledDate)}</p>
                        )}
                        {round.feedback && <p className="text-xs text-gray-600 mt-0.5">{round.feedback}</p>}
                      </div>
                      <span className="text-xs capitalize">{round.status || 'pending'}</span>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Action Buttons: every non-final status gets the moves that are still ahead of it */}
            {!FINAL_STATUSES.includes(selectedApplication.status) && (() => {
              const stage = STAGE_ORDER[selectedApplication.status] ?? 0;
              return (
              <div className="flex flex-wrap gap-3 pt-4 border-t">
                {stage < 1 && (
                  <button
                    onClick={() => handleStatusUpdate('hr_shortlisting')}
                    className="btn btn-secondary flex items-center gap-2"
                  >
                    <Eye className="w-4 h-4" />
                    Move to HR Shortlisting
                  </button>
                )}
                {stage < 2 && (
                  <button
                    onClick={() => openFeedbackModal('shortlisted')}
                    className="btn btn-primary flex items-center gap-2"
                  >
                    <CheckCircle className="w-4 h-4" />
                    Shortlist
                  </button>
                )}
                {stage < 3 && (
                  <button
                    onClick={() => handleStatusUpdate('interviewing')}
                    className="btn btn-primary"
                  >
                    Move to Interview
                  </button>
                )}
                {stage >= 2 && (
                  <button
                    onClick={() => openFeedbackModal('selected')}
                    className="btn bg-green-600 text-white hover:bg-green-700 flex items-center gap-2"
                  >
                    <CheckCircle className="w-4 h-4" />
                    Select
                  </button>
                )}
                <button
                  onClick={() => openFeedbackModal('rejected')}
                  className="btn bg-red-600 text-white hover:bg-red-700 flex items-center gap-2"
                >
                  <XCircle className="w-4 h-4" />
                  Reject
                </button>
              </div>
              );
            })()}
          </div>
        )}
      </Modal>

      {/* Feedback Modal */}
      <Modal
        isOpen={showFeedbackModal}
        onClose={() => {
          setShowFeedbackModal(false);
          setFeedback('');
        }}
        title={`${newStatus === 'rejected' ? 'Rejection' : 'Status Update'} Feedback`}
      >
        <div className="space-y-4">
          <p className="text-gray-600">
            Add feedback for the student regarding this decision. This note is required before you can confirm selection or rejection.
          </p>
          <textarea
            rows={4}
            value={feedback}
            onChange={(e) => setFeedback(e.target.value)}
            placeholder="Enter feedback for the student..."
            className="w-full"
          />
          <div className="flex justify-end gap-3">
            <button
              onClick={() => {
                setShowFeedbackModal(false);
                setFeedback('');
              }}
              className="btn btn-secondary"
            >
              Cancel
            </button>
            <button
              onClick={() => handleStatusUpdate(newStatus, true)}
              disabled={['selected', 'rejected'].includes(newStatus) && !feedback.trim()}
              className={`btn ${newStatus === 'rejected' ? 'bg-red-600 hover:bg-red-700' : 'btn-primary'} text-white`}
            >
              Confirm {newStatus === 'rejected' ? 'Rejection' : newStatus}
            </button>
          </div>
        </div>
      </Modal>

      {/* Bulk Action Modal - Prioritized Triage Logic */}
      <Modal
        isOpen={showBulkModal}
        onClose={() => {
          setShowBulkModal(false);
          setFeedback('');
          setBulkStatus('');
          setSelectedRoundIndex(0);
        }}
        title={`Bulk Multi-Stage Triage`}
        size="md"
      >
        <div className="space-y-5">
          <div className="bg-primary-50 p-4 rounded-xl border border-primary-100 flex items-start gap-3">
            <div className="w-10 h-10 bg-white rounded-lg flex items-center justify-center text-primary-600 shadow-sm shrink-0">
              <Clock className="w-6 h-6" />
            </div>
            <div>
              <p className="text-sm font-bold text-primary-900 leading-tight">Batch Movement for {selectedIds.length} Applicants</p>
              <p className="text-xs text-primary-700 mt-1">This will update status and rounds for all selected candidates from <strong>{selectedIds.length > 0 && applications.find(a => a._id === selectedIds[0])?.job?.title}</strong>.</p>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-4">
            <div>
              <label className="block text-xs font-bold text-gray-400 uppercase tracking-widest mb-2">Target Pipeline Stage</label>
              <select
                value={bulkStatus}
                onChange={(e) => setBulkStatus(e.target.value)}
                className="w-full text-sm font-medium border-2 border-gray-100 focus:border-primary-500 rounded-xl"
              >
                <option value="">-- Choose New Stage --</option>
                {pipelineStages.map(stage => (
                  <option key={stage.id} value={stage.id}>{stage.label}</option>
                ))}
              </select>
            </div>

            {/* Sub-selection for interview rounds if the selected stage is interviewing */}
            {(() => {
              const selectedApp = applications.find(a => a._id === selectedIds[0]);
              const jobObj = jobs.find(j => String(j._id) === String(selectedApp?.job?._id));
              const isInterviewing = bulkStatus === 'interviewing' || (pipelineStages.find(s => s.id === bulkStatus)?.label?.toLowerCase().includes('interview'));

              if (isInterviewing && jobObj?.interviewRounds?.length > 0) {
                return (
                  <div className="animate-fadeIn">
                    <label className="block text-xs font-bold text-gray-400 uppercase tracking-widest mb-2">Target Interview Round</label>
                    <select
                      value={selectedRoundIndex}
                      onChange={(e) => setSelectedRoundIndex(parseInt(e.target.value))}
                      className="w-full text-sm font-bold border-2 border-primary-200 focus:border-primary-500 rounded-xl bg-primary-50/30"
                    >
                      {jobObj.interviewRounds.map((round, idx) => (
                        <option key={idx} value={idx}>Round {idx + 1}: {round.name}</option>
                      ))}
                    </select>
                  </div>
                );
              }
              return null;
            })()}

            <div>
              <label className="block text-xs font-bold text-gray-400 uppercase tracking-widest mb-2">Internal Notes / Student Feedback</label>
              <textarea
                rows={4}
                value={feedback}
                onChange={(e) => setFeedback(e.target.value)}
                className="w-full text-sm border-2 border-gray-100 focus:border-primary-500 rounded-xl p-3"
                placeholder="A personalized note that will be sent to ALL selected students..."
              />
              <p className={`text-[10px] mt-1 font-medium ${bulkStatus === 'rejected' ? 'text-red-500' : 'text-gray-400'}`}>
                {['selected', 'rejected'].includes(bulkStatus) ? '* Feedback is mandatory for selection and rejection decisions.' : 'Note: This feedback will be visible in the candidate dashboard.'}
              </p>
            </div>
          </div>

          <div className="flex gap-3 pt-2">
            <button
              onClick={() => setShowBulkModal(false)}
              className="flex-1 btn btn-secondary text-gray-600 font-bold rounded-xl"
            >
              Cancel
            </button>
            <button
              onClick={() => handleBulkUpdate('set_status')}
              disabled={!bulkStatus || (['selected', 'rejected'].includes(bulkStatus) && !feedback.trim())}
              className="flex-[2] btn btn-primary font-bold rounded-xl shadow-lg shadow-primary-200 disabled:opacity-50"
            >
              Confirm Bulk Decision
            </button>
          </div>
        </div>
      </Modal>
        </>
      )}
    </div>
  );
};

export default Applications;
