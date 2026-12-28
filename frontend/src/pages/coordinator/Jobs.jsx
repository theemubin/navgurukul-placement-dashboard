import { useState, useEffect, useRef } from 'react';
import { jobReadinessAPI } from '../../services/api';
import { useAuth } from '../../context/AuthContext';
import { Link, useNavigate, useLocation, useSearchParams } from 'react-router-dom';
import { jobAPI, settingsAPI, applicationAPI, userAPI } from '../../services/api';
import { LoadingSpinner, StatusBadge, Pagination, EmptyState, ConfirmModal, StatsCard } from '../../components/common/UIComponents';
import { Briefcase, Plus, Search, Edit, Trash2, MapPin, Calendar, Users, GraduationCap, Clock, LayoutGrid, List, Download, Settings, X, CheckCircle, XCircle, Pause, ChevronDown, ChevronUp, AlertCircle, Share2, Sparkles, Link as LinkIcon, RefreshCw, IndianRupee, UserCheck, MessageSquare } from 'lucide-react';
import toast from 'react-hot-toast';
import JobsKanban from './JobsKanban';
import ApplicantTriageModal from './ApplicantTriageModal';
import { formatDisplayDate, formatDisplayTime } from '../../utils/dateFormat';
import { CANCELLED_STATUS, canChooseJobStatus, promptCancelReason } from '../../utils/jobStatus';
import { jobStageToApplicationStatus } from '../../utils/applicationStatusOptions';

const CoordinatorJobs = () => {
  const [searchParams, setSearchParams] = useSearchParams();
  const location = useLocation();
  const navigate = useNavigate();
  const { user } = useAuth();

  const getInitialPage = () => {
    const fromUrl = searchParams.get('page');
    if (fromUrl && !isNaN(parseInt(fromUrl, 10))) {
      return parseInt(fromUrl, 10);
    }
    const fromSession = sessionStorage.getItem('coordinatorJobsPage');
    if (fromSession && !isNaN(parseInt(fromSession, 10))) {
      return parseInt(fromSession, 10);
    }
    return 1;
  };

  const [jobs, setJobs] = useState([]);
  const [loading, setLoading] = useState(true);
  const [searchInput, setSearchInput] = useState('');
  const [summaryFilter, setSummaryFilter] = useState('all');
  const [jobSummary, setJobSummary] = useState({ totalJobs: 0, activeJobs: 0, totalPositions: 0, noUpdate7Days: 0, noUpdate14Days: 0, pipelineApplications: 0, selectedPlaced: 0, deadlineClosedHrPending: 0 });
  const [summaryLoading, setSummaryLoading] = useState(true);
  const [summaryRefreshing, setSummaryRefreshing] = useState(false);
  const [summaryLastUpdated, setSummaryLastUpdated] = useState(null);
  const fetchSeqRef = useRef(0);

  const [pagination, setPagination] = useState({ current: getInitialPage(), pages: 1, total: 0 });
  const [filters, setFilters] = useState({ search: '', status: '', jobType: '', roleCategory: '', sortBy: 'newest', postedBy: '' });
  const [coordinators, setCoordinators] = useState([]);
  const [deleteModal, setDeleteModal] = useState({ show: false, jobId: null });
  const [viewMode, setViewMode] = useState(() => {
    return localStorage.getItem('jobsViewMode') || 'list';
  });
  const [pipelineStages, setPipelineStages] = useState([]);
  const [roleCategories, setRoleCategories] = useState([]);
  const [jobReadinessSummaries, setJobReadinessSummaries] = useState({});
  const [exportModal, setExportModal] = useState({ show: false, jobId: null, jobTitle: '' });
  const [exportData, setExportData] = useState({ fields: [], allSelected: true });
  const [availableFields, setAvailableFields] = useState([]);
  const [exporting, setExporting] = useState(false);
  const [exportFormat, setExportFormat] = useState('csv');
  const [exportLayout, setExportLayout] = useState('resume'); // 'resume' or 'table'
  const [presets, setPresets] = useState([]);
  const [presetName, setPresetName] = useState('');
  const [selectedPresetId, setSelectedPresetId] = useState(null);
  const [fieldSearch, setFieldSearch] = useState('');
  const [expandedCategories, setExpandedCategories] = useState(['Student Info', 'Campus Info']);

  // Applicant modal state & loading
  const [showApplicantModal, setShowApplicantModal] = useState(false);
  const [modalJob, setModalJob] = useState(null);
  const [modalApplicants, setModalApplicants] = useState([]);
  const [modalApplicantsLoading, setModalApplicantsLoading] = useState(false);
  const [triageLoadingJobId, setTriageLoadingJobId] = useState(null);
  const [messageModal, setMessageModal] = useState({ show: false, job: null, recipients: [], loading: false });
  const [coordinatorMessage, setCoordinatorMessage] = useState('');

  // Sync pagination with sessionStorage and URL
  const updatePage = (newPage) => {
    sessionStorage.setItem('coordinatorJobsPage', newPage.toString());
    setSearchParams(prev => {
      const next = new URLSearchParams(prev);
      next.set('page', newPage.toString());
      return next;
    }, { replace: true });
    setPagination(prev => ({ ...prev, current: newPage }));
  };

  // Format Salary Helper
  const formatSalary = (salary) => {
    if (!salary) return null;
    if (typeof salary === 'string') return salary;
    if (salary.min && salary.max) {
      const minL = (salary.min / 100000).toFixed(1).replace('.0', '');
      const maxL = (salary.max / 100000).toFixed(1).replace('.0', '');
      return `₹${minL}L - ₹${maxL}L PA`;
    }
    if (salary.min) return `₹${(salary.min / 100000).toFixed(1).replace('.0', '')}L+ PA`;
    if (salary.max) return `Up to ₹${(salary.max / 100000).toFixed(1).replace('.0', '')}L PA`;
    return null;
  };

  // Handle jobId from URL for deep linking (open triage)
  useEffect(() => {
    const params = new URLSearchParams(location.search);
    const jobId = params.get('jobId');
    if (jobId) {
      const fetchAndOpen = async () => {
        try {
          const res = await jobAPI.getJob(jobId);
          openManageApplicants(res.data.job);
        } catch (err) {
          console.error('Error fetching job for deep link:', err);
        }
      };
      fetchAndOpen();
    }
  }, [location.search]);

  const fetchApplicantsForJob = async (jobId) => {
    setModalApplicantsLoading(true);
    try {
      // All pages: a job can have more than 100 applicants in triage
      const res = await applicationAPI.getAllApplications({
        job: jobId,
        status: 'applied,application_stage,hr_shortlisting,interviewing,in_progress,shortlisted',
        summary: 'triage',
        limit: 100
      });
      setModalApplicants(res.data.applications || []);
    } catch (err) {
      console.error('Error fetching applicants', err);
      toast.error('Error fetching applicants for job');
    } finally {
      setModalApplicantsLoading(false);
      setTriageLoadingJobId(null);
    }
  };

  const openManageApplicants = async (job) => {
    setModalJob(job);
    setModalNewStatus(null);
    setTriageLoadingJobId(job._id);
    setShowApplicantModal(true);
    setModalApplicants([]);
    setSectionComments({ selected: '', notMoving: '', noAction: '' });
    setCollapsedSections({ selected: false, notMoving: false, noAction: false });
    setSectionStatus({ selected: 'selected', notMoving: 'rejected', noAction: 'no_change' });
    await fetchApplicantsForJob(job._id);
  };

  // -- Modal helpers and state for managing applicants
  const [sectionComments, setSectionComments] = useState({ selected: '', notMoving: '', noAction: '' });
  const [collapsedSections, setCollapsedSections] = useState({ selected: false, notMoving: false, noAction: false });
  const [sectionStatus, setSectionStatus] = useState({ selected: 'selected', notMoving: 'rejected', noAction: 'no_change' });
  const [showPreviewModal, setShowPreviewModal] = useState(false);
  const [previewData, setPreviewData] = useState(null);
  const [applyingModalChanges, setApplyingModalChanges] = useState(false);

  const toggleSectionCollapse = (key) => setCollapsedSections(prev => ({ ...prev, [key]: !prev[key] }));

  const selectAllInSection = (sectionKey) => {
    setModalApplicants(prev => prev.map(a => ({ ...a, _target: sectionKey })));
  };

  const copySectionComment = (sectionKey) => {
    const comment = sectionComments[sectionKey] || '';
    setModalApplicants(prev => prev.map(a => {
      const inSection = a._target === sectionKey || (sectionKey === 'selected' && a.status === 'selected') || (sectionKey === 'notMoving' && ['rejected', 'withdrawn'].includes(a.status)) || (sectionKey === 'noAction' && !['selected', 'rejected', 'withdrawn'].includes(a.status));
      if (inSection) return { ...a, _comment: comment };
      return a;
    }));
  };

  const copyRowCommentToCategory = (sectionKey, comment) => {
    if (!comment) return;
    setSectionComments(prev => ({ ...prev, [sectionKey]: prev[sectionKey] ? `${prev[sectionKey]}\n${comment}` : comment }));
  };

  const updateApplicantComment = (appId, value) => {
    setModalApplicants(prev => prev.map(a => a._id === appId ? { ...a, _comment: value } : a));
  };

  const handleModalSetTarget = (appId, target) => {
    setModalApplicants(prev => prev.map(a => a._id === appId ? { ...a, _target: target } : a));
  };

  const openPreview = () => {
    if (!modalJob) return;
    const groups = { selected: [], notMoving: [], feedbackOnly: [] };
    const perAppFeedbacks = {};

    modalApplicants.forEach(a => {
      const target = a._target || 'noAction';
      if (target === 'selected') groups.selected.push(a);
      else if (target === 'notMoving') groups.notMoving.push(a);
      else groups.feedbackOnly.push(a);

      if (a._comment) perAppFeedbacks[a._id] = a._comment;
    });

    setPreviewData({
      counts: { selected: groups.selected.length, notMoving: groups.notMoving.length, feedbackOnly: groups.feedbackOnly.length },
      sectionComments,
      perAppFeedbacks,
      sampleStudents: {
        selected: groups.selected.slice(0, 3),
        notMoving: groups.notMoving.slice(0, 3),
        feedbackOnly: groups.feedbackOnly.slice(0, 3)
      }
    });

    setShowPreviewModal(true);
  };

  const handleModalApplyConfirmed = async () => {
    if (!modalJob) return;
    setApplyingModalChanges(true);

    try {
      const perAppFeedbackMap = {};
      const groupsByStatus = {};

      modalApplicants.forEach(a => {
        const target = a._target || 'noAction';
        let statusValue = undefined;
        if (target === 'selected') statusValue = sectionStatus.selected === 'no_change' ? undefined : sectionStatus.selected;
        else if (target === 'notMoving') statusValue = sectionStatus.notMoving === 'no_change' ? undefined : sectionStatus.notMoving;
        // noAction stays undefined (feedback only)

        const groupKey = statusValue || 'feedback_only';
        groupsByStatus[groupKey] = groupsByStatus[groupKey] || [];
        groupsByStatus[groupKey].push(a._id);

        if (a._comment) perAppFeedbackMap[a._id] = a._comment;
      });

      // Execute grouped updates
      for (const [groupKey, ids] of Object.entries(groupsByStatus)) {
        if (ids.length === 0) continue;

        const subset = ids.reduce((acc, id) => { if (perAppFeedbackMap[id]) acc[id] = perAppFeedbackMap[id]; return acc; }, {});

        if (groupKey === 'feedback_only') {
          // feedback-only group: send general feedback from noAction section
          if (ids.length > 0 && (sectionComments.noAction || Object.keys(subset).length > 0)) {
            const payload = { applicationIds: ids, action: 'set_status', generalFeedback: sectionComments.noAction };
            if (Object.keys(subset).length > 0) payload.perApplicationFeedbacks = subset;
            await jobAPI.bulkUpdate(modalJob._id, payload);
          }
        } else {
          const defaultFeedback = (groupKey === sectionStatus.selected ? sectionComments.selected : (groupKey === sectionStatus.notMoving ? sectionComments.notMoving : ''));
          const payload = { applicationIds: ids, action: 'set_status', status: groupKey, generalFeedback: defaultFeedback };
          if (Object.keys(subset).length > 0) payload.perApplicationFeedbacks = subset;
          await jobAPI.bulkUpdate(modalJob._id, payload);
        }
      }

      // After bulk updates, check if the job became 'filled' due to placements
      const latestJobRes = await jobAPI.getJob(modalJob._id);
      const latestJob = latestJobRes.data?.job || latestJobRes.data;

      // If backend didn't already mark job filled and caller intended a new status, apply it
      if (modalNewStatus && latestJob?.status !== 'filled') {
        await jobAPI.updateJobStatus(modalJob._id, modalNewStatus);
        toast.success('Job status updated');
      }

      toast.success('Applicants updated');
      setShowPreviewModal(false);
      setShowApplicantModal(false);
      setModalApplicants([]);
      setModalNewStatus(null);
      await fetchJobs();
    } catch (error) {
      console.error('Modal apply error', error);
      const msg = error?.response?.data?.message || error?.message || 'Failed to apply changes';
      toast.error(msg);
    } finally {
      setApplyingModalChanges(false);
    }
  };

  const handleTriageConfirm = async (triageApplicants, metadata = {}) => {
    if (!modalJob) return;
    setApplyingModalChanges(true);

    try {
      // 0. Update Job Metadata (Discord Thread ID) if provided
      if (metadata.discordThreadId && metadata.discordThreadId !== modalJob.discordThreadId) {
        await jobAPI.updateJob(modalJob._id, { discordThreadId: metadata.discordThreadId });
      }

      // Group by action/status
      const grouped = {
        promote: triageApplicants.filter(a => a.bucket === 'promote'),
        exit: triageApplicants.filter(a => a.bucket === 'exit'),
        hold: triageApplicants.filter(a => a.bucket === 'hold' && a.comment.trim()) // Only process hold if there's feedback
      };

      const requiresNote = (status) => ['selected', 'rejected'].includes(status);
      const getResolvedNote = (app, fallback) => (app.comment || fallback || '').trim();

      // Promoted applicants get the application status matching the job's (new) stage;
      // a job moving to Filled means they were selected.
      const promoteStatus = jobStageToApplicationStatus(modalNewStatus || modalJob.status);
      if (grouped.promote.length > 0) {
        if (!promoteStatus) {
          toast.error(`Applicants can't be promoted while the job is in "${modalNewStatus || modalJob.status}". Move the job to Application Stage, HR Shortlisting, Interviewing or Filled.`);
          setApplyingModalChanges(false);
          return;
        }
        const targetStatus = promoteStatus;
        if (requiresNote(targetStatus)) {
          const missingNote = grouped.promote.find(a => !getResolvedNote(a, metadata?.promoteComment || ''));
          if (missingNote) {
            toast.error('A coordinator note is required for every selected application.');
            setApplyingModalChanges(false);
            return;
          }
        }
      }

      if (grouped.exit.length > 0) {
        const missingNote = grouped.exit.find(a => !getResolvedNote(a, metadata?.exitComment || ''));
        if (missingNote) {
          toast.error('A coordinator note is required for every rejected application.');
          setApplyingModalChanges(false);
          return;
        }
      }

      // 1. Handle Promoted (Advance to target status or update current round)
      if (grouped.promote.length > 0) {
        const promoteComment = metadata?.promoteComment || '';
        const payload = {
          applicationIds: grouped.promote.map(a => a._id),
          action: 'set_status',
          status: promoteStatus, // from the job's new stage, or its current one if not advancing
          perApplicationFeedbacks: grouped.promote.reduce((acc, a) => {
            const note = getResolvedNote(a, promoteComment);
            if (note) acc[a._id] = note;
            return acc;
          }, {})
        };

        // If promoting to interviewing stage, include round info
        if ((payload.status === 'interviewing' || payload.status?.includes('interview')) && metadata.roundIndex !== undefined) {
          payload.targetRound = metadata.roundIndex;
          payload.roundName = metadata.roundName;
        }

        await jobAPI.bulkUpdate(modalJob._id, payload);
      }

      // 2. Handle Exited (Reject)
      if (grouped.exit.length > 0) {
        const exitComment = metadata?.exitComment || '';
        const payload = {
          applicationIds: grouped.exit.map(a => a._id),
          action: 'set_status',
          status: 'rejected',
          perApplicationFeedbacks: grouped.exit.reduce((acc, a) => {
            const note = getResolvedNote(a, exitComment);
            acc[a._id] = note;
            return acc;
          }, {})
        };
        await jobAPI.bulkUpdate(modalJob._id, payload);
      }

      // 3. Handle Hold (Feedback only)
      if (grouped.hold.length > 0) {
        const payload = {
          applicationIds: grouped.hold.map(a => a._id),
          action: 'set_status', // Use set_status without 'status' to just add feedback
          perApplicationFeedbacks: grouped.hold.reduce((acc, a) => {
            acc[a._id] = a.comment;
            return acc;
          }, {})
        };
        await jobAPI.bulkUpdate(modalJob._id, payload);
      }

      // After bulk updates, check if the job became 'filled'
      const latestJobRes = await jobAPI.getJob(modalJob._id);
      const latestJob = latestJobRes.data?.job || latestJobRes.data;

      // If job is advancing and not already filled, update it
      if (modalNewStatus && latestJob?.status !== 'filled') {
        await jobAPI.updateJobStatus(modalJob._id, modalNewStatus);
        toast.success('Job status updated');
      }

      toast.success('Batch processing completed successfully!');
      setShowApplicantModal(false);
      setModalApplicants([]);
      setModalNewStatus(null);
      await fetchJobs();
    } catch (error) {
      console.error('Triage apply error', error);
      toast.error(error?.response?.data?.message || 'Failed to apply changes');
    } finally {
      setApplyingModalChanges(false);
    }
  };

  useEffect(() => {
    fetchPipelineStages();
    fetchRoleCategories();
    fetchCoordinators();
    fetchJobReadinessSummaries();
    fetchExportFields();
  }, []);

  // Fetch export fields
  const fetchExportFields = async () => {
    try {
      const response = await applicationAPI.getExportFields();
      setAvailableFields(response.data);
      // Default to all fields selected
      setExportData({
        fields: response.data.map(f => f.key),
        allSelected: true
      });
    } catch (error) {
      console.error('Error fetching export fields:', error);
    }
  };
  // Fetch job readiness summary for all jobs (School of Programming or if criteria exist)
  const fetchJobReadinessSummaries = async () => {
    try {
      // For demo, fetch config for School of Programming (or all jobs if needed)
      const res = await jobReadinessAPI.getConfig();
      if (Array.isArray(res.data)) {
        const summaries = {};
        res.data.forEach(cfg => {
          if (cfg.school === 'School of Programming' && cfg.criteria && cfg.criteria.length > 0) {
            summaries[cfg.school] = cfg.criteria.length;
          }
        });
        setJobReadinessSummaries(summaries);
      }
    } catch (err) {
      setJobReadinessSummaries({});
    }
  };

  useEffect(() => {
    if (viewMode === 'list') {
      fetchJobs();
    }
  }, [pagination.current, filters, viewMode, summaryFilter]);


  useEffect(() => {
    fetchJobSummary();
  }, []);

  // Save view mode preference
  useEffect(() => {
    localStorage.setItem('jobsViewMode', viewMode);
  }, [viewMode]);

  useEffect(() => {
    setSearchInput(filters.search);
  }, [filters.search]);

  const fetchPipelineStages = async () => {
    try {
      const response = await settingsAPI.getPipelineStages();
      setPipelineStages(response.data.data || []);
    } catch (error) {
      console.error('Error fetching pipeline stages:', error);
    }
  };

  const fetchRoleCategories = async () => {
    try {
      const response = await settingsAPI.getSettings();
      setRoleCategories(response.data.data.roleCategories || []);
    } catch (error) {
      console.error('Error fetching role categories:', error);
    }
  };

  const fetchCoordinators = async () => {
    try {
      const response = await userAPI.getCoordinators();
      setCoordinators(response.data.coordinators || []);
    } catch (error) {
      console.error('Error fetching coordinators:', error);
    }
  };

  const fetchJobs = async () => {
    const requestId = ++fetchSeqRef.current;
    setLoading(true);
    try {
      const response = await jobAPI.getJobs({
        page: pagination.current,
        limit: 10,
        summary: 'lite',
        search: filters.search || undefined,
        status: filters.status || undefined,
        jobType: filters.jobType || undefined,
        roleCategory: filters.roleCategory || undefined,
        sortBy: filters.sortBy || undefined,
        postedBy: filters.postedBy || undefined,
        summaryFilter: summaryFilter !== 'all' ? summaryFilter : undefined
      });

      if (requestId !== fetchSeqRef.current) return;
      setJobs(response.data.jobs);
      setPagination(response.data.pagination);
    } catch (error) {
      console.error('Error fetching jobs:', error);
    } finally {
      if (requestId === fetchSeqRef.current) {
        setLoading(false);
      }
    }
  };

  const fetchJobSummary = async (refresh = false) => {
    if (refresh) {
      setSummaryRefreshing(true);
    } else {
      setSummaryLoading(true);
    }
    try {
      const response = await jobAPI.getCoordinatorJobStats({
        refresh: refresh ? 'true' : undefined
      });
      setJobSummary(response.data || { totalJobs: 0, activeJobs: 0, totalPositions: 0, noUpdate7Days: 0, noUpdate14Days: 0, pipelineApplications: 0, selectedPlaced: 0, deadlineClosedHrPending: 0 });
      setSummaryLastUpdated(new Date());
    } catch (error) {
      console.error('Error fetching job summary:', error);
    } finally {
      setSummaryLoading(false);
      setSummaryRefreshing(false);
    }
  };

  const handleSummaryFilterChange = (filterKey) => {
    if (summaryFilter !== filterKey) {
      updatePage(1);
      setSummaryFilter(filterKey);
      setViewMode('list');
    }
  };

  const applySearch = () => {
    const nextSearch = searchInput.trim();
    if (filters.search !== nextSearch) {
      updatePage(1);
      setFilters(prev => ({ ...prev, search: nextSearch }));
    }
  };

  const handleSearchKeyDown = (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      applySearch();
    }
  };

  const handleDelete = async () => {
    if (!deleteModal.jobId) return;

    try {
      await jobAPI.deleteJob(deleteModal.jobId);
      toast.success('Job deleted successfully');
      setDeleteModal({ show: false, jobId: null });
      fetchJobs();
    } catch (error) {
      toast.error('Error deleting job');
    }
  };

  const [modalNewStatus, setModalNewStatus] = useState(null);

  const handleCopyLink = (jobId) => {
    const baseUrl = window.location.origin;
    const shareUrl = `${baseUrl}/student/jobs/${jobId}`;
    navigator.clipboard.writeText(shareUrl);
    toast.success('Shareable student link copied to clipboard!');
  };

  const handleBroadcast = async (jobId) => {
    try {
      await jobAPI.broadcastJob(jobId);
      toast.success('Job broadcasted to Discord!');
    } catch (err) {
      toast.error('Failed to broadcast job');
      console.error(err);
    }
  };

  // Jobs with a message still on its way, and drafts kept after a failed send (keyed by job id).
  const [sendingJobIds, setSendingJobIds] = useState([]);
  const failedMessageDrafts = useRef({});

  const openMessageModal = async (job) => {
    setMessageModal({ show: true, job, recipients: [], loading: true });
    setCoordinatorMessage(failedMessageDrafts.current[job._id] || '');
    try {
      const response = await jobAPI.getMessageRecipients(job._id);
      setMessageModal((current) => (current.show && current.job?._id === job._id
        ? { show: true, job, recipients: response.data.recipients || [], loading: false }
        : current));
    } catch (error) {
      console.error('Failed to load job message recipients:', error);
      toast.error(error.response?.data?.message || 'Failed to load message recipients');
      setMessageModal({ show: false, job: null, recipients: [], loading: false });
    }
  };

  const closeMessageModal = () => {
    setMessageModal({ show: false, job: null, recipients: [], loading: false });
    setCoordinatorMessage('');
  };

  // The pop-up closes as soon as Send is clicked. One toast follows the message:
  // "Sending..." -> "Still sending..." (if slow) -> success or the exact error.
  const handleSendMessage = async () => {
    const message = coordinatorMessage.trim();
    if (!message) {
      toast.error('Enter a message before sending.');
      return;
    }
    const job = messageModal.job;
    const count = messageModal.recipients.length;
    const label = `"${job.title}"`;
    const toastId = `job-message-${job._id}-${Date.now()}`;

    closeMessageModal();
    setSendingJobIds((ids) => [...ids, job._id]);
    toast.loading(`Sending message for ${label} to ${count} student${count === 1 ? '' : 's'}...`, { id: toastId });
    const slowTimer = setTimeout(() => {
      toast.loading(`Still sending message for ${label}. This can take up to a minute; you can keep working.`, { id: toastId });
    }, 8000);

    try {
      const response = await jobAPI.sendMessage(job._id, message);
      delete failedMessageDrafts.current[job._id];
      const { discordFailed, discordTimedOut, announcementSaved, announcementRecipientCount = 0 } = response.data;
      const threadError = response.data.discord?.threadDelivery?.error;
      const dashboards = `${announcementRecipientCount} student dashboard${announcementRecipientCount === 1 ? '' : 's'}`;
      if (discordFailed) {
        toast.success(
          `Message for ${label} posted to ${dashboards}. ${discordTimedOut ? 'Discord is slow and may post it a little later.' : 'Discord was unavailable, so it was not posted there.'} Do not resend.`,
          { id: toastId, duration: 9000 }
        );
      } else if (announcementSaved === false) {
        toast.error(`Message for ${label} was sent to Discord, but could not be posted to student dashboards. Do not resend.`, { id: toastId, duration: 9000 });
      } else {
        toast.success(
          `Message for ${label} sent: Discord${threadError ? ' (job thread unavailable)' : ''} and ${dashboards}.`,
          { id: toastId, duration: 6000 }
        );
      }
    } catch (error) {
      console.error('Failed to send job message:', error);
      let reason;
      if (error.code === 'ECONNABORTED') {
        reason = 'The server took too long to answer. It may still have gone through: check the job timeline before sending again.';
      } else if (!error.response) {
        reason = 'Could not reach the server. Check your internet connection and try again.';
      } else {
        reason = error.response.data?.message || `The server returned an error (${error.response.status}).`;
      }
      failedMessageDrafts.current[job._id] = message;
      if (!/[.!?]$/.test(reason)) reason += '.';
      toast.error(`Message for ${label} was not sent. ${reason} Your text is kept if you reopen Send Message.`, { id: toastId, duration: 10000 });
    } finally {
      clearTimeout(slowTimer);
      setSendingJobIds((ids) => ids.filter((id) => id !== job._id));
    }
  };

  const handleStatusChange = async (jobId, newStatus) => {
    // statuses that should trigger applicant review modal
    const reviewStatuses = ['hr_shortlisting', 'interviewing', 'application_stage', 'filled'];

    if (reviewStatuses.includes(newStatus)) {
      // Open modal and set up for review flow instead of directly updating the job
      const job = jobs.find(j => j._id === jobId);
      setModalJob(job);
      setModalNewStatus(newStatus);
      setShowApplicantModal(true);
      await fetchApplicantsForJob(jobId);
      // Only show applicants who are still 'in process' (not rejected/withdrawn/placed)
      setModalApplicants(prev => (prev || []).filter(a => !['rejected', 'withdrawn', 'selected', 'placed', 'filled'].includes(a.status)).map(a => ({ ...a, _target: a._target || undefined, _comment: a._comment || '' })));
      setSectionComments({ selected: '', notMoving: '', noAction: '' });
      setCollapsedSections({ selected: false, notMoving: false, noAction: false });
      setSectionStatus({ selected: 'selected', notMoving: 'rejected', noAction: 'no_change' });
      return;
    }

    try {
      const notes = newStatus === CANCELLED_STATUS ? promptCancelReason() : undefined;
      if (newStatus === CANCELLED_STATUS && !notes) {
        toast.error('A reason is required to cancel a job.');
        return;
      }
      await jobAPI.updateJobStatus(jobId, newStatus, notes?.trim());
      toast.success('Job status updated');
      await fetchJobs();
    } catch (error) {
      toast.error(error?.response?.data?.message || 'Error updating status');
    }
  };

  const openExportModal = (jobId, jobTitle) => {
    setExportModal({ show: true, jobId, jobTitle });
    setExportFormat('pdf');
    setExportLayout('resume');
    setSelectedPresetId(null);
    fetchPresets();
  };

  // Preset helpers
  const fetchPresets = async () => {
    try {
      const res = await userAPI.getExportPresets();
      setPresets(res.data.presets || []);
    } catch (err) {
      console.error('Error fetching presets:', err);
    }
  };

  const applyPreset = (preset) => {
    setExportData({ fields: preset.fields, allSelected: false });
    setExportFormat(preset.format || 'pdf');
    setExportLayout(preset.layout || 'resume');
    setSelectedPresetId(preset._id);
  };

  const savePreset = async () => {
    if (!presetName) {
      const name = window.prompt('Preset name (short)');
      if (!name) return;
      setPresetName(name);
    }

    try {
      const payload = { name: presetName || window.prompt('Preset name') || 'My Preset', fields: exportData.fields, format: exportFormat, layout: exportLayout };
      const res = await userAPI.createExportPreset(payload);
      setPresets(res.data.presets || []);
      setPresetName('');
      toast.success('Preset saved');
    } catch (err) {
      console.error('Error saving preset:', err);
      toast.error(err?.response?.data?.message || 'Error saving preset');
    }
  };

  const deletePreset = async (presetId) => {
    if (!window.confirm('Delete this preset?')) return;
    try {
      const res = await userAPI.deleteExportPreset(presetId);
      setPresets(res.data.presets || []);
      if (selectedPresetId === presetId) setSelectedPresetId(null);
      toast.success('Preset deleted');
    } catch (err) {
      console.error('Error deleting preset:', err);
      toast.error('Error deleting preset');
    }
  };


  const closeExportModal = () => {
    setExportModal({ show: false, jobId: null, jobTitle: '' });
  };

  const handleFieldToggle = (fieldKey) => {
    setExportData(prev => {
      const newFields = prev.fields.includes(fieldKey)
        ? prev.fields.filter(f => f !== fieldKey)
        : [...prev.fields, fieldKey];

      return {
        fields: newFields,
        allSelected: newFields.length === availableFields.length
      };
    });
  };

  const handleSelectAll = () => {
    if (exportData.allSelected) {
      setExportData({ fields: [], allSelected: false });
    } else {
      setExportData({
        fields: availableFields.map(f => f.key),
        allSelected: true
      });
    }
  };

  const handleExport = async () => {
    if (exportData.fields.length === 0) {
      toast.error('Please select at least one field to export');
      return;
    }

    setExporting(true);
    try {
      const response = await jobAPI.exportJobApplications(exportModal.jobId, {
        fields: exportData.fields,
        format: exportFormat,
        layout: exportLayout
      });

      // Create download link
      const url = window.URL.createObjectURL(new Blob([response.data]));
      const link = document.createElement('a');
      link.href = url;

      const fileExtension = exportFormat === 'pdf' ? 'pdf' : 'csv';
      const fileName = `${exportModal.jobTitle.replace(/[^a-z0-9]/gi, '_').toLowerCase()}_applications.${fileExtension}`;

      link.setAttribute('download', fileName);
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.URL.revokeObjectURL(url);

      toast.success(`Export completed successfully as ${exportFormat.toUpperCase()}!`);
      closeExportModal();
    } catch (error) {
      console.error('Export error:', error);
      toast.error('Error exporting data');
    } finally {
      setExporting(false);
    }
  };

  return (
    <div className="space-y-6 animate-fadeIn">
      {/* Header */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-gray-900">Job Management</h1>
          <p className="text-gray-600">Create and manage job postings</p>
        </div>
        <div className="flex items-center gap-3">
          {/* View Toggle */}
          <div className="flex items-center bg-gray-100 rounded-lg p-1">
            <button
              onClick={() => setViewMode('list')}
              className={`flex items-center gap-1.5 px-3 py-1.5 rounded-md text-sm font-medium transition-colors ${viewMode === 'list'
                ? 'bg-white shadow-sm text-gray-900'
                : 'text-gray-600 hover:text-gray-900'
                }`}
            >
              <List className="w-4 h-4" />
              List
            </button>
            <button
              onClick={() => setViewMode('kanban')}
              className={`flex items-center gap-1.5 px-3 py-1.5 rounded-md text-sm font-medium transition-colors ${viewMode === 'kanban'
                ? 'bg-white shadow-sm text-gray-900'
                : 'text-gray-600 hover:text-gray-900'
                }`}
            >
              <LayoutGrid className="w-4 h-4" />
              Kanban
            </button>
          </div>
          <Link to="/coordinator/jobs/new" className="btn btn-primary flex items-center gap-2">
            <Plus className="w-4 h-4" />
            Create Job
          </Link>
        </div>
      </div>

      {/* Summary Stats */}
      <div className="flex items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold text-gray-900">Summary Stats</h2>
          <p className="text-xs text-gray-500">
            {summaryLastUpdated ? `Last refreshed ${formatDisplayTime(summaryLastUpdated)}` : 'Loaded once on page open'}
          </p>
        </div>
        <button
          type="button"
          onClick={() => fetchJobSummary(true)}
          className="inline-flex items-center gap-2 px-3 py-2 rounded-lg border border-gray-200 bg-white text-sm font-medium text-gray-700 hover:bg-gray-50"
          disabled={summaryRefreshing}
        >
          <RefreshCw className={`w-4 h-4 ${summaryRefreshing ? 'animate-spin' : ''}`} />
          {summaryRefreshing ? 'Refreshing' : 'Refresh'}
        </button>
      </div>
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-8 gap-3">
            <StatsCard
              title="Total Jobs"
              value={summaryLoading ? '...' : jobSummary.totalJobs}
              icon={Briefcase}
              color="blue"
              helpText="All jobs visible to coordinators."
              active={summaryFilter === 'all'}
              onClick={() => handleSummaryFilterChange('all')}
              compact
            />
            <StatsCard
              title="Active Jobs"
              value={summaryLoading ? '...' : jobSummary.activeJobs}
              icon={CheckCircle}
              color="green"
              helpText="Jobs that are still open and in progress."
              active={summaryFilter === 'active'}
              onClick={() => handleSummaryFilterChange('active')}
              compact
            />
            <StatsCard
              title="Total Positions"
              value={summaryLoading ? '...' : jobSummary.totalPositions}
              icon={Users}
              color="indigo"
              helpText="Sum of positions across all active jobs."
              active={summaryFilter === 'totalPositions'}
              onClick={() => handleSummaryFilterChange('totalPositions')}
              compact
            />
            <StatsCard
              title="In Pipeline"
              value={summaryLoading ? '...' : jobSummary.pipelineApplications}
              icon={Users}
              color="indigo"
              helpText="Students from applied to interview stages."
              active={summaryFilter === 'pipeline'}
              onClick={() => handleSummaryFilterChange('pipeline')}
              compact
            />
            <StatsCard
              title="Deadline Closed, HR Pending"
              value={summaryLoading ? '...' : jobSummary.deadlineClosedHrPending}
              icon={Pause}
              color="red"
              helpText="Deadline passed and HR shortlisting has not started."
              active={summaryFilter === 'deadlineClosedHrPending'}
              onClick={() => handleSummaryFilterChange('deadlineClosedHrPending')}
              compact
            />
            <StatsCard
              title="No Update > 7 Days"
              value={summaryLoading ? '...' : jobSummary.noUpdate7Days}
              icon={Clock}
              color="amber"
              helpText="Jobs that have not changed for more than 7 days."
              active={summaryFilter === 'noUpdate7Days'}
              onClick={() => handleSummaryFilterChange('noUpdate7Days')}
              compact
            />
            <StatsCard
              title="No Update > 14 Days"
              value={summaryLoading ? '...' : jobSummary.noUpdate14Days}
              icon={AlertCircle}
              color="red"
              helpText="Jobs that have not changed for more than 14 days."
              active={summaryFilter === 'noUpdate14Days'}
              onClick={() => handleSummaryFilterChange('noUpdate14Days')}
              compact
            />
            <StatsCard
              title="Selected / Placed"
              value={summaryLoading ? '...' : jobSummary.selectedPlaced}
              icon={GraduationCap}
              color="purple"
              helpText="Jobs where at least one student has been selected or placed."
              active={summaryFilter === 'selectedPlaced'}
              onClick={() => handleSummaryFilterChange('selectedPlaced')}
              compact
            />
      </div>

      {viewMode === 'kanban' ? (
        <JobsKanban onExportJob={openExportModal} onSendMessage={openMessageModal} />
      ) : (
        <>
      {/* Filters */}
      <div className="card border-none shadow-sm bg-gray-50/50">
        <div className="grid grid-cols-1 md:grid-cols-12 gap-3">
          <div className="md:col-span-2">
            <div className="flex gap-2">
              <div className="flex flex-1 min-w-0 items-stretch overflow-hidden rounded-xl border border-gray-200 bg-white shadow-sm focus-within:border-primary-500 group">
                <span className="pointer-events-none flex items-center pl-3 pr-2 text-gray-400 group-focus-within:text-primary-600 transition-colors">
                  <Search className="w-4 h-4" />
                </span>
                <input
                  type="text"
                  placeholder="Search jobs..."
                  value={searchInput}
                  onChange={(e) => setSearchInput(e.target.value)}
                  onKeyDown={handleSearchKeyDown}
                  className="w-full min-w-0 border-0 bg-transparent py-2.5 pr-3 pl-0 focus:outline-none focus:ring-0 text-sm"
                />
              </div>
              <button
                type="button"
                onClick={applySearch}
                className="shrink-0 px-3 py-2 rounded-xl bg-primary-600 text-white text-xs font-semibold hover:bg-primary-700 transition-colors"
              >
                Search
              </button>
            </div>
          </div>

          <div className="md:col-span-2">
            <select
              value={filters.jobType}
              onChange={(e) => {
                updatePage(1);
                setFilters(prev => ({ ...prev, jobType: e.target.value }));
              }}
              className="w-full bg-white border-gray-200 focus:border-primary-500 rounded-xl shadow-sm text-xs py-2.5"
            >
              <option value="">All Types</option>
              <option value="full_time">Full Time</option>
              <option value="part_time">Part Time</option>
              <option value="internship">Internship</option>
              <option value="contract">Contract</option>
            </select>
          </div>

          <div className="md:col-span-2">
            <select
              value={filters.roleCategory}
              onChange={(e) => {
                updatePage(1);
                setFilters(prev => ({ ...prev, roleCategory: e.target.value }));
              }}
              className="w-full bg-white border-gray-200 focus:border-primary-500 rounded-xl shadow-sm text-xs py-2.5"
            >
              <option value="">All Categories</option>
              {roleCategories.map(cat => (
                <option key={cat} value={cat}>{cat}</option>
              ))}
            </select>
          </div>

          <div className="md:col-span-2">
            <select
              value={filters.status}
              onChange={(e) => {
                updatePage(1);
                setFilters(prev => ({ ...prev, status: e.target.value }));
              }}
              className="w-full bg-white border-gray-200 focus:border-primary-500 rounded-xl shadow-sm text-xs py-2.5"
            >
              <option value="">All Status</option>
              {pipelineStages.map(stage => (
                <option key={stage.id} value={stage.id}>{stage.label}</option>
              ))}
            </select>
          </div>

          <div className="md:col-span-2">
            <select
              value={filters.sortBy}
              onChange={(e) => {
                updatePage(1);
                setFilters(prev => ({ ...prev, sortBy: e.target.value }));
              }}
              className="w-full bg-white border-gray-200 focus:border-primary-500 rounded-xl shadow-sm text-xs py-2.5"
            >
              <option value="newest">Newest First</option>
              <option value="deadline_asc">Deadline (Soonest)</option>
              <option value="deadline_desc">Deadline (Latest)</option>
              <option value="placements">Most Placements</option>
            </select>
          </div>

          <div className="md:col-span-2">
            <select
              value={filters.postedBy}
              onChange={(e) => {
                updatePage(1);
                setFilters(prev => ({ ...prev, postedBy: e.target.value }));
              }}
              className="w-full bg-white border-gray-200 focus:border-primary-500 rounded-xl shadow-sm text-xs py-2.5"
            >
              <option value="">All Posted By</option>
              {coordinators.map(c => (
                <option key={c._id} value={c._id}>
                  {`${c.firstName || ''} ${c.lastName || ''}`.trim() || c.email}
                </option>
              ))}
            </select>
          </div>
        </div>

        {(filters.search || filters.jobType || filters.roleCategory || filters.status || filters.sortBy !== 'newest' || filters.postedBy) && (
          <div className="flex justify-end mt-3">
            <button
              onClick={() => {
                setSearchInput('');
                updatePage(1);
                setFilters({ search: '', status: '', jobType: '', roleCategory: '', sortBy: 'newest', postedBy: '' });
              }}
              className="text-[10px] font-black text-red-500 hover:text-red-700 uppercase tracking-widest flex items-center gap-1 bg-white px-3 py-1 rounded-full border border-red-50 shadow-sm transition-all"
            >
              <X className="w-3 h-3" />
              Reset Filters
            </button>
          </div>
        )}
      </div>

          {/* Jobs List */}
          {loading ? (
            <div className="grid grid-cols-1 gap-4 animate-pulse">
              {[...Array(6)].map((_, i) => (
                <div key={i} className="job-card">
                  <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-6">
                    {/* Left – logo + title + meta */}
                    <div className="flex-1 min-w-0">
                      <div className="flex items-start gap-4">
                        {/* Company logo */}
                        <div className="w-12 h-12 rounded-xl bg-gray-200 shrink-0" />
                        <div className="min-w-0 flex-1 space-y-3">
                          {/* Title + badges row */}
                          <div className="flex items-center gap-2">
                            <div className="h-5 w-48 bg-gray-200 rounded-md" />
                            <div className="h-5 w-20 bg-gray-200 rounded-full" />
                          </div>
                          {/* Company name */}
                          <div className="h-4 w-32 bg-gray-200 rounded-md" />
                          {/* Meta: location · positions · deadline */}
                          <div className="flex flex-wrap items-center gap-4">
                            <div className="h-4 w-24 bg-gray-200 rounded-md" />
                            <div className="h-4 w-20 bg-gray-200 rounded-md" />
                            <div className="h-4 w-28 bg-gray-200 rounded-md" />
                          </div>
                        </div>
                      </div>
                    </div>

                    {/* Right – action buttons + status selector */}
                    <div className="flex flex-wrap items-center gap-2 lg:border-l lg:pl-6 border-gray-100">
                      <div className="flex flex-col gap-2 w-full lg:w-[220px]">
                        {/* Applicants count button */}
                        <div className="h-10 w-full bg-gray-200 rounded-xl" />
                        {/* Manage Triage button */}
                        <div className="h-10 w-full bg-gray-200 rounded-xl" />
                      </div>
                      <div className="flex items-center gap-2 w-full lg:w-auto">
                        {/* Status select */}
                        <div className="h-9 w-48 bg-gray-200 rounded-xl" />
                        {/* Icon buttons */}
                        <div className="h-9 w-9 bg-gray-200 rounded-xl" />
                        <div className="h-9 w-9 bg-gray-200 rounded-xl" />
                        <div className="h-9 w-9 bg-gray-200 rounded-xl" />
                        <div className="h-9 w-9 bg-gray-200 rounded-xl" />
                        <div className="h-9 w-9 bg-gray-200 rounded-xl" />
                      </div>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          ) : jobs.length > 0 ? (
            <div className="space-y-4">
              <div className="grid grid-cols-1 gap-4">
                {jobs.map((job) => {
                  const coordinatorName = job.coordinator 
                    ? `${job.coordinator.firstName || ''} ${job.coordinator.lastName || ''}`.trim()
                    : (job.createdBy ? `${job.createdBy.firstName || ''} ${job.createdBy.lastName || ''}`.trim() : null);

                  return (
                  <div key={job._id} className="job-card group">
                    <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-6">
                      <div className="flex-1 min-w-0">
                        <div className="flex items-start gap-4">
                          <div className="job-card-icon">
                            {job.company?.logo && !job.company.logo.includes('domain=&') ? (
                              <>
                                <img 
                                  src={job.company.logo} 
                                  alt={job.company.name} 
                                  className="w-8 h-8 object-contain" 
                                  onError={(e) => {
                                    e.target.style.display = 'none';
                                    if (e.target.nextSibling) e.target.nextSibling.style.display = 'block';
                                  }}
                                />
                                <div className="hidden">
                                  <Briefcase className={`w-6 h-6 ${job.jobType === 'internship' ? 'text-purple-500' : 'text-primary-500'}`} />
                                </div>
                              </>
                            ) : (
                              <Briefcase className={`w-6 h-6 ${job.jobType === 'internship' ? 'text-purple-500' : 'text-primary-500'}`} />
                            )}
                          </div>
                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-center gap-2 mb-1">
                              <h3 className="text-lg font-bold text-gray-900 truncate hover:text-primary-600 transition-colors">
                                {job.title}
                              </h3>
                              <div className="flex flex-wrap gap-1.5">
                                {job.jobType === 'internship' && (
                                  <span className="badge bg-purple-50 text-purple-600 border border-purple-100">Internship</span>
                                )}
                                {job.roleCategory && (
                                  <span className="badge bg-blue-50 text-blue-600 border border-blue-100">{job.roleCategory}</span>
                                )}
                                {job.eligibility?.openForAll && (
                                  <span className="badge bg-green-50 text-green-600 border border-green-100">Open for All</span>
                                )}
                              </div>
                            </div>

                            <p className="text-gray-500 font-medium flex items-center gap-1 mb-3">
                              {job.company?.name}
                            </p>

                            <div className="flex flex-wrap items-center gap-3 text-xs text-gray-500">
                              <div className="flex items-center gap-1.5">
                                <MapPin className="w-3.5 h-3.5 text-gray-400" />
                                {job.location || 'Remote'}
                              </div>
                              <div className="flex items-center gap-1.5">
                                <Users className="w-3.5 h-3.5 text-gray-400" />
                                {job.maxPositions} positions
                              </div>
                              <div className={`flex items-center gap-1.5 font-medium ${new Date(job.applicationDeadline) < new Date() ? 'text-red-500' : 'text-primary-600'
                                }`}>
                                <Calendar className="w-3.5 h-3.5" />
                                {formatDisplayDate(job.applicationDeadline)}
                              </div>

                              {/* Salary Badge */}
                              {formatSalary(job.salary) && (
                                <div className="flex items-center gap-1 font-semibold text-emerald-700 bg-emerald-50 px-2 py-0.5 rounded-md border border-emerald-100">
                                  <IndianRupee className="w-3 h-3 text-emerald-600" />
                                  <span>{formatSalary(job.salary)}</span>
                                </div>
                              )}

                              {/* Coordinator Name Badge */}
                              {coordinatorName && (
                                <div className="flex items-center gap-1 text-indigo-700 bg-indigo-50 px-2 py-0.5 rounded-md border border-indigo-100 font-medium">
                                  <UserCheck className="w-3 h-3 text-indigo-600" />
                                  <span>Coordinator: <strong>{coordinatorName}</strong></span>
                                </div>
                              )}
                            </div>
                          </div>
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-2 lg:border-l lg:pl-6 border-gray-100">
                        <div className="flex flex-col gap-2 w-full lg:w-[220px]">
                          <Link
                            to={`/coordinator/applications?job=${job._id}`}
                            className="flex items-center justify-between px-4 py-2.5 bg-gray-50 hover:bg-primary-50 hover:text-primary-700 rounded-xl transition-all group/link border border-gray-100"
                          >
                            <span className="text-xs font-bold uppercase tracking-tight">Applicants</span>
                            <span className="bg-white border rounded-full px-2 py-0.5 text-[10px] font-black shadow-sm group-hover/link:border-primary-200">
                              {job.totalApplications || 0}
                            </span>
                          </Link>
                          <button
                            onClick={() => openManageApplicants(job)}
                            disabled={triageLoadingJobId === job._id}
                            className="flex items-center justify-center gap-2 px-4 py-2.5 bg-primary-600 hover:bg-primary-700 text-white rounded-xl shadow-lg shadow-primary-100 hover:shadow-primary-200 transition-all font-bold text-xs uppercase tracking-widest disabled:opacity-75"
                          >
                            {triageLoadingJobId === job._id ? (
                              <>
                                <div className="w-3.5 h-3.5 border-2 border-white border-t-transparent rounded-full animate-spin" />
                                Loading...
                              </>
                            ) : (
                              <>
                                <Users className="w-3.5 h-3.5" />
                                Manage Triage
                              </>
                            )}
                          </button>
                        </div>

                        <div className="grid grid-cols-3 sm:flex sm:flex-wrap items-center gap-2 w-full lg:w-auto">
                          <select
                            value={job.status}
                            onChange={(e) => handleStatusChange(job._id, e.target.value)}
                            className="col-span-3 sm:w-48 text-[11px] font-black border-2 border-gray-100 rounded-xl px-3 py-2 focus:border-primary-500 transition-colors uppercase bg-white cursor-pointer shadow-sm hover:border-gray-200"
                          >
                            {pipelineStages.filter(stage => canChooseJobStatus(job, stage.id)).map(stage => (
                              <option key={stage.id} value={stage.id}>{stage.label}</option>
                            ))}
                          </select>

                          <button
                            onClick={() => handleCopyLink(job._id)}
                            className="flex items-center justify-center p-2.5 bg-white border border-gray-200 text-gray-400 hover:text-blue-600 hover:border-blue-200 rounded-xl transition-all shadow-sm group"
                            title="Copy Student Link"
                          >
                            <LinkIcon className="w-4 h-4 group-hover:scale-110 transition-transform" />
                          </button>

                          <button
                            onClick={() => handleBroadcast(job._id)}
                            className="flex items-center justify-center p-2.5 bg-white border border-gray-200 text-gray-400 hover:text-purple-600 hover:border-purple-200 rounded-xl transition-all shadow-sm group"
                            title="Broadcast to Discord"
                          >
                            <Sparkles className="w-4 h-4 group-hover:scale-110 transition-transform" />
                          </button>

                          <button
                            onClick={() => openMessageModal(job)}
                            className="flex items-center justify-center gap-1.5 px-3 py-2.5 bg-white border border-gray-200 text-gray-500 hover:text-blue-600 hover:border-blue-200 rounded-xl transition-all shadow-sm text-[11px] font-bold"
                            title="Send message to job participants"
                          >
                            <MessageSquare className="w-4 h-4" />
                            Send Message
                          </button>

                          <button
                            onClick={() => openExportModal(job._id, job.title)}
                            className="flex items-center justify-center p-2.5 bg-white border border-gray-200 text-gray-400 hover:text-green-600 hover:border-green-200 rounded-xl transition-all shadow-sm group"
                            title="Export Data"
                          >
                            <Download className="w-4 h-4 group-hover:scale-110 transition-transform" />
                          </button>

                          <Link
                            to={`/coordinator/jobs/${job._id}/edit`}
                            state={{ fromPage: pagination.current }}
                            className="flex items-center justify-center p-2.5 bg-white border border-gray-200 text-gray-400 hover:text-primary-600 hover:border-primary-200 rounded-xl transition-all shadow-sm group"
                            title="Edit Job"
                          >
                            <Edit className="w-4 h-4 group-hover:scale-110 transition-transform" />
                          </Link>

                          <button
                            onClick={() => setDeleteModal({ show: true, jobId: job._id })}
                            className="flex items-center justify-center p-2.5 bg-white border border-gray-200 text-gray-400 hover:text-red-600 hover:border-red-200 rounded-xl transition-all shadow-sm group"
                            title="Delete Job"
                          >
                            <Trash2 className="w-4 h-4 group-hover:scale-110 transition-transform" />
                          </button>
                        </div>
                      </div>
                    </div>

                    <div className="mt-5 pt-4 border-t border-gray-50 flex flex-wrap items-center justify-between gap-4">
                      <div className="flex flex-wrap items-center gap-3">
                        <div className="job-stat-pill">
                          <span className="text-gray-400">Placements:</span>
                          <span className="text-green-600 font-bold">{job.placementsCount || 0}</span>
                        </div>
                        <div className="job-stat-pill">
                          <span className="text-gray-400">Applications:</span>
                          <span className="text-primary-600 font-bold">{job.totalApplications || 0}</span>
                        </div>
                        {job.school === 'School of Programming' && (
                          <div className="relative group cursor-help">
                            <div className="job-stat-pill bg-yellow-50 text-yellow-700 border-yellow-100">
                              <GraduationCap className="w-3.5 h-3.5" />
                              Readiness Required
                            </div>
                            <div className="absolute bottom-full left-0 mb-2 w-64 bg-gray-900 text-white text-[10px] p-3 rounded-xl opacity-0 group-hover:opacity-100 transition-opacity z-20 pointer-events-none shadow-2xl">
                              Job Readiness required for this job. Only students who have completed at least 1 criterion will be considered "In Progress".
                            </div>
                          </div>
                        )}
                      </div>
                      <StatusBadge status={job.status} />
                    </div>
                  </div>
                );
                })}
              </div>

              <Pagination
                current={pagination.current}
                total={pagination.pages}
                onPageChange={(page) => updatePage(page)}
              />
            </div>
          ) : (
            <EmptyState
              icon={Briefcase}
              title="No jobs found"
              description="Create your first job posting to get started"
              action={
                <Link to="/coordinator/jobs/new" className="btn btn-primary">
                  Create Job
                </Link>
              }
            />
          )}
        </>
      )}

      {messageModal.show && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
          <div className="absolute inset-0 bg-black/40" onClick={closeMessageModal} />
          <div className="relative z-10 w-full max-w-2xl rounded-2xl bg-white p-6 shadow-2xl">
            <div className="mb-4 flex items-start justify-between gap-4">
              <div>
                <h2 className="text-lg font-bold text-gray-900">Send Message</h2>
                <p className="text-sm text-gray-500">
                  Send an update for <span className="font-medium text-gray-700">{messageModal.job?.title}</span> to its current process participants. It will also appear on their dashboards and on their Campus PoCs’ dashboards.
                </p>
              </div>
              <button onClick={closeMessageModal} className="rounded-lg p-1 text-gray-400 hover:bg-gray-100 hover:text-gray-600" aria-label="Close message dialog">
                <X className="h-5 w-5" />
              </button>
            </div>

            <label htmlFor="coordinator-job-message" className="mb-1 block text-sm font-semibold text-gray-700">
              Message
            </label>
            <textarea
              id="coordinator-job-message"
              value={coordinatorMessage}
              onChange={(event) => setCoordinatorMessage(event.target.value)}
              maxLength={1500}
              rows={5}
              placeholder="Share an update with the applicants..."
              className="w-full resize-y rounded-xl border border-gray-300 px-3 py-2 text-sm focus:border-primary-500 focus:outline-none focus:ring-1 focus:ring-primary-500"
            />
            <p className="mt-1 text-right text-xs text-gray-400">{coordinatorMessage.length}/1500</p>

            <div className="mt-4 rounded-xl border border-gray-200 bg-gray-50 p-4">
              <div className="mb-2 flex items-center justify-between">
                <h3 className="text-sm font-semibold text-gray-800">Recipients in the job process</h3>
                {!messageModal.loading && <span className="text-xs text-gray-500">{messageModal.recipients.length} students</span>}
              </div>
              {messageModal.loading ? (
                <div className="flex items-center gap-2 text-sm text-gray-500"><LoadingSpinner /> Loading recipients...</div>
              ) : messageModal.recipients.length > 0 ? (
                <div className="max-h-40 space-y-1 overflow-y-auto pr-1">
                  {messageModal.recipients.map((recipient) => (
                    <div key={recipient.applicationId} className="flex items-center justify-between gap-3 rounded-lg bg-white px-3 py-2 text-sm">
                      <span className="font-medium text-gray-800">{recipient.name}</span>
                      <span className="text-xs text-gray-500">{recipient.campus} · {recipient.status.replace(/_/g, ' ')}</span>
                    </div>
                  ))}
                </div>
              ) : (
                <p className="text-sm text-gray-500">No active process participants are available for this job.</p>
              )}
            </div>

            <div className="mt-6 flex justify-end gap-3">
              <button onClick={closeMessageModal} className="btn btn-secondary">Cancel</button>
              <button
                onClick={handleSendMessage}
                disabled={messageModal.loading || sendingJobIds.includes(messageModal.job?._id)}
                title={sendingJobIds.includes(messageModal.job?._id) ? 'The previous message for this job is still sending' : undefined}
                className="btn btn-primary"
              >
                {sendingJobIds.includes(messageModal.job?._id) ? 'Previous message sending...' : 'Send Message'}
              </button>
            </div>
          </div>
        </div>
      )}

      <ApplicantTriageModal
        isOpen={showApplicantModal}
        isLoading={modalApplicantsLoading}
        onClose={() => {
          setShowApplicantModal(false);
          setModalApplicants([]);
          setModalNewStatus(null);
          setTriageLoadingJobId(null);
        }}
        job={modalJob}
        applicants={modalApplicants}
        targetStatus={modalNewStatus}
        pipelineStages={pipelineStages}
        onConfirm={handleTriageConfirm}
        isApplying={applyingModalChanges}
      />

      {/* Preview Modal */}
      {showPreviewModal && previewData && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
          <div className="absolute inset-0 bg-black opacity-30" onClick={() => setShowPreviewModal(false)} />
          <div className="bg-white rounded-lg max-w-xl w-full p-6 z-10 max-h-[80vh] overflow-y-auto">
            <div className="flex items-center justify-between mb-4">
              <h3 className="text-lg font-semibold">Preview Changes</h3>
              <div className="flex items-center gap-2">
                <button className="btn btn-secondary" onClick={() => setShowPreviewModal(false)}>Back</button>
                <button className="btn btn-primary" onClick={handleModalApplyConfirmed} disabled={applyingModalChanges}>{applyingModalChanges ? 'Applying...' : 'Confirm & Apply'}</button>
              </div>
            </div>

            <div className="space-y-4">
              <div className="p-3 border rounded">
                <div className="flex items-center justify-between">
                  <div>
                    <div className="text-sm text-gray-600">Selected</div>
                    <div className="font-medium text-lg">{previewData.counts.selected}</div>
                  </div>
                  <div className="text-sm text-gray-500">Message: <span className="font-medium">{previewData.sectionComments.selected || '(none)'}</span></div>
                </div>
              </div>

              <div className="p-3 border rounded">
                <div className="flex items-center justify-between">
                  <div>
                    <div className="text-sm text-gray-600">Not moving ahead</div>
                    <div className="font-medium text-lg">{previewData.counts.notMoving}</div>
                  </div>
                  <div className="text-sm text-gray-500">Message: <span className="font-medium">{previewData.sectionComments.notMoving || '(none)'}</span></div>
                </div>
              </div>

              <div className="p-3 border rounded">
                <div className="flex items-center justify-between">
                  <div>
                    <div className="text-sm text-gray-600">No action / Feedback only</div>
                    <div className="font-medium text-lg">{previewData.counts.feedbackOnly}</div>
                  </div>
                  <div className="text-sm text-gray-500">Message: <span className="font-medium">{previewData.sectionComments.noAction || '(none)'}</span></div>
                </div>
              </div>

              <div className="p-3 border rounded">
                <div className="text-sm text-gray-600 mb-2">Sample individual comments (first 3 per group)</div>
                <div className="space-y-2 text-sm text-gray-700">
                  <div>
                    <div className="font-medium">Selected:</div>
                    {previewData.sampleStudents.selected.map(s => <div key={s._id}>- {s.student?.firstName} {s.student?.lastName}: "{s._comment || previewData.sectionComments.selected || '-'}"</div>)}
                  </div>
                  <div>
                    <div className="font-medium">Not moving ahead:</div>
                    {previewData.sampleStudents.notMoving.map(s => <div key={s._id}>- {s.student?.firstName} {s.student?.lastName}: "{s._comment || previewData.sectionComments.notMoving || '-'}"</div>)}
                  </div>
                  <div>
                    <div className="font-medium">Feedback only:</div>
                    {previewData.sampleStudents.feedbackOnly.map(s => <div key={s._id}>- {s.student?.firstName} {s.student?.lastName}: "{s._comment || previewData.sectionComments.noAction || '-'}"</div>)}
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Delete Confirmation */}
      <ConfirmModal
        isOpen={deleteModal.show}
        title="Delete Job"
        message="Are you sure you want to delete this job? All associated applications will also be affected."
        confirmText="Delete"
        onConfirm={handleDelete}
        onCancel={() => setDeleteModal({ show: false, jobId: null })}
        danger
      />

      {/* Export Modal - Premium Redesign */}
      {exportModal.show && (
        <div className="fixed inset-0 bg-gray-900/60 backdrop-blur-sm flex items-center justify-center p-4 z-50 animate-fadeIn text-left">
          <div className="bg-white rounded-[2rem] max-w-6xl w-full max-h-[90vh] overflow-hidden shadow-2xl flex flex-col border border-white/20">
            {/* Header */}
            <div className="px-8 py-6 border-b border-gray-100 bg-white">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-4">
                  <div className="w-12 h-12 bg-primary-50 rounded-2xl flex items-center justify-center text-primary-600 shadow-inner">
                    <Download className="w-6 h-6" />
                  </div>
                  <div>
                    <h3 className="text-xl font-black text-gray-900 tracking-tight">Export Applications</h3>
                    <div className="mt-1 space-y-1">
                      <p className="text-sm text-gray-500 font-medium">
                        Configure your report for <span className="text-primary-600">{exportModal.jobTitle}</span>
                      </p>
                      <div className="flex items-center gap-1.5 text-[10px] text-amber-600 bg-amber-50 px-2 py-0.5 rounded-md border border-amber-100 font-bold uppercase tracking-wider w-fit">
                        <AlertCircle className="w-3 h-3" />
                        Logic: Name, School & Links are pinned first. Rest follow Selection Order.
                      </div>
                    </div>
                  </div>
                </div>
                <button
                  onClick={closeExportModal}
                  className="w-10 h-10 flex items-center justify-center hover:bg-gray-50 rounded-xl transition-all text-gray-400 hover:text-gray-900"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
            </div>

            {/* Content Body */}
            <div className="flex flex-col lg:flex-row flex-1 overflow-hidden">
              {/* Left Sidebar - Configuration */}
              <div className="w-full lg:w-80 bg-gray-50/50 border-r border-gray-100 p-6 overflow-y-auto space-y-6">
                <div>
                  <h4 className="text-[10px] font-black text-gray-400 uppercase tracking-[0.2em] mb-4 text-left">Export Format</h4>
                  <div className="grid grid-cols-2 lg:grid-cols-1 gap-3">
                    {['csv', 'pdf'].map(format => (
                      <label key={format} className={`relative flex items-center gap-3 p-4 rounded-2xl cursor-pointer transition-all border-2 ${exportFormat === format ? 'bg-white border-primary-500 shadow-md ring-4 ring-primary-50' : 'bg-white/50 border-transparent hover:border-gray-200'
                        }`}>
                        <input
                          type="radio"
                          name="exportFormat"
                          value={format}
                          checked={exportFormat === format}
                          onChange={(e) => setExportFormat(e.target.value)}
                          className="w-4 h-4 text-primary-600 focus:ring-primary-500 border-gray-300"
                        />
                        <div className="text-left">
                          <p className="font-bold text-sm uppercase">{format === 'csv' ? 'Excel / CSV' : 'PDF Report'}</p>
                          <p className="text-[10px] text-gray-500 leading-tight">
                            {format === 'csv' ? 'Best for data analysis' : 'Ready for printing'}
                          </p>
                        </div>
                      </label>
                    ))}
                  </div>
                </div>

                {/* PDF Specific Layout */}
                {exportFormat === 'pdf' && (
                  <div className="animate-fadeIn">
                    <h4 className="text-[10px] font-black text-gray-400 uppercase tracking-[0.2em] mb-4 text-left">PDF Layout Style</h4>
                    <div className="space-y-3">
                      {[
                        { id: 'resume', label: 'Resume Grid', desc: 'Visual cards, 2 per page' },
                        { id: 'table', label: 'Compact Table', desc: 'Detailed list, dense layout' }
                      ].map(layout => (
                        <label key={layout.id} className={`flex items-center gap-3 p-3 rounded-xl cursor-pointer transition-all border ${exportLayout === layout.id ? 'bg-primary-50 border-primary-200 text-primary-700' : 'bg-white border-gray-100'
                          }`}>
                          <input
                            type="radio"
                            name="exportLayout"
                            value={layout.id}
                            checked={exportLayout === layout.id}
                            onChange={(e) => setExportLayout(e.target.value)}
                            className="hidden"
                          />
                          <div className={`w-4 h-4 rounded-full border-2 flex items-center justify-center ${exportLayout === layout.id ? 'border-primary-600' : 'border-gray-300'}`}>
                            {exportLayout === layout.id && <div className="w-2 h-2 bg-primary-600 rounded-full" />}
                          </div>
                          <div className="text-left">
                            <p className="font-bold text-xs">{layout.label}</p>
                            <p className="text-[9px] opacity-70">{layout.desc}</p>
                          </div>
                        </label>
                      ))}
                    </div>
                  </div>
                )}

                {/* Presets & Management */}
                <div>
                  <h4 className="text-[10px] font-black text-gray-400 uppercase tracking-[0.2em] mb-4 text-left">Saved Presets</h4>
                  <div className="bg-white p-3 rounded-2xl border border-gray-100 shadow-sm space-y-3">
                    <select
                      value={selectedPresetId || ''}
                      onChange={(e) => {
                        const p = presets.find(pp => pp._id === e.target.value);
                        if (p) applyPreset(p);
                        setSelectedPresetId(e.target.value || null);
                      }}
                      className="w-full text-xs font-bold bg-gray-50 border-none rounded-xl focus:ring-2 focus:ring-primary-100"
                    >
                      <option value="">-- Quick Load --</option>
                      {presets.map(p => (
                        <option key={p._id} value={p._id}>{p.name}</option>
                      ))}
                    </select>
                    <div className="flex gap-2">
                      <button onClick={savePreset} className="flex-1 py-2 text-[10px] font-black bg-indigo-50 text-indigo-700 rounded-xl hover:bg-indigo-100 transition-colors uppercase">Save Selection</button>
                      {selectedPresetId && (
                        <button onClick={() => deletePreset(selectedPresetId)} className="p-2 text-red-500 bg-red-50 rounded-xl hover:bg-red-100 transition-colors">
                          <Trash2 className="w-4 h-4" />
                        </button>
                      )}
                    </div>
                  </div>
                </div>

                {/* Smart Selection Buttons */}
                <div className="space-y-2">
                  <h4 className="text-[10px] font-black text-gray-400 uppercase tracking-[0.2em] mb-3 text-left">Smart Select</h4>
                  <button
                    onClick={() => {
                      const esFields = ['studentName', 'email', 'phone', 'campus', 'currentSchool', 'currentModule', 'attendance', 'status', 'appliedDate', 'profileStatus'];
                      setExportData({ fields: esFields.filter(f => availableFields.some(af => af.key === f)), allSelected: false });
                    }}
                    className="w-full text-left px-4 py-2 text-[10px] font-bold bg-white border border-gray-100 text-gray-600 rounded-xl hover:bg-primary-50 hover:text-primary-600 hover:border-primary-100 transition-all flex items-center justify-between"
                  >
                    <span>Essential Data</span>
                    <span className="bg-primary-100 text-primary-700 px-1.5 py-0.5 rounded text-[8px]">Recommended</span>
                  </button>
                  <button
                    onClick={() => {
                      const profFields = availableFields.filter(f => ['Student Info', 'Campus Info', 'Navgurukul Education', 'Skills', 'Soft Skills'].includes(f.category)).map(f => f.key);
                      setExportData({ fields: profFields, allSelected: false });
                    }}
                    className="w-full text-left px-4 py-2 text-[10px] font-bold bg-white border border-gray-100 text-gray-600 rounded-xl hover:bg-green-50 hover:text-green-600 hover:border-green-100 transition-all"
                  >
                    Detailed Profiles
                  </button>
                </div>
              </div>

              {/* Main Area - Field Grid */}
              <div className="flex-1 flex flex-col bg-white">
                <div className="p-6 border-b border-gray-50 flex flex-col md:flex-row md:items-center justify-between gap-4">
                  <div className="relative flex-1 max-w-md">
                    <Search className="absolute left-4 top-1/2 -translate-y-1/2 w-4 h-4 text-gray-400" />
                    <input
                      type="text"
                      placeholder="Search available fields..."
                      value={fieldSearch}
                      onChange={(e) => setFieldSearch(e.target.value)}
                      className="w-full pl-11 pr-4 py-2 text-sm bg-gray-50 border-none rounded-2xl focus:ring-4 focus:ring-primary-50 focus:bg-white transition-all font-medium"
                    />
                  </div>
                  <div className="flex items-center gap-3">
                    <button onClick={handleSelectAll} className="text-xs font-bold text-primary-600 hover:text-primary-700 px-3 py-2 bg-primary-50 rounded-xl transition-colors">
                      {exportData.allSelected ? 'Deselect Everything' : 'Select All Fields'}
                    </button>
                  </div>
                </div>

                <div className="flex-1 overflow-y-auto p-8 custom-scrollbar">
                  <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-8">
                    {[
                      'Student Info', 'Campus Info', 'Navgurukul Education', 'Job Info', 'Application', 'Academic Background', 'Personal Info', 'Skills', 'Soft Skills', 'Language Skills', 'Learning & Development', 'Career Preferences', 'Profile Links', 'Profile Status', 'Job Readiness'
                    ].map(category => {
                      const categoryFields = availableFields.filter(f =>
                        f.category === category && (fieldSearch === '' || f.label.toLowerCase().includes(fieldSearch.toLowerCase()))
                      );

                      if (categoryFields.length === 0) return null;

                      const allCatSelected = categoryFields.every(f => exportData.fields.includes(f.key));

                      return (
                        <div key={category} className="bg-gray-50/50 rounded-[2rem] p-6 border border-gray-100/50 transition-all hover:bg-white hover:shadow-xl group/cat flex flex-col h-fit">
                          <div className="flex items-center justify-between mb-4">
                            <h5 className="text-[11px] font-black text-gray-900 uppercase tracking-widest text-left">{category}</h5>
                            <div className="flex items-center gap-2">
                              <button
                                onClick={() => {
                                  const catKeys = categoryFields.map(f => f.key);
                                  setExportData(prev => ({
                                    ...prev,
                                    fields: allCatSelected ? prev.fields.filter(k => !catKeys.includes(k)) : [...new Set([...prev.fields, ...catKeys])]
                                  }));
                                }}
                                className={`text-[9px] font-bold px-2 py-1 rounded-lg transition-colors ${allCatSelected ? 'bg-red-50 text-red-600' : 'bg-primary-50 text-primary-600 opacity-0 group-hover/cat:opacity-100'
                                  }`}
                              >
                                {allCatSelected ? 'Deselect Category' : 'Select Category'}
                              </button>
                            </div>
                          </div>

                          <div className="space-y-1.5 overflow-hidden">
                            {categoryFields.map(field => (
                              <label key={field.key} className={`group flex items-center gap-3 p-2 rounded-xl cursor-pointer transition-all border ${exportData.fields.includes(field.key) ? 'bg-white border-primary-100 shadow-sm' : 'border-transparent hover:bg-white hover:border-gray-100'
                                }`}>
                                <div className={`w-5 h-5 rounded-lg border-2 flex items-center justify-center transition-all flex-shrink-0 ${exportData.fields.includes(field.key) ? 'bg-primary-500 border-primary-500' : 'bg-white border-gray-200 group-hover:border-primary-300'
                                  }`}>
                                  {exportData.fields.includes(field.key) && <CheckCircle className="w-3 h-3 text-white" />}
                                </div>
                                <input
                                  type="checkbox"
                                  className="hidden"
                                  checked={exportData.fields.includes(field.key)}
                                  onChange={() => handleFieldToggle(field.key)}
                                />
                                <span className={`text-xs font-semibold text-left truncate ${exportData.fields.includes(field.key) ? 'text-gray-900' : 'text-gray-500 group-hover:text-gray-700'}`}>
                                  {field.label}
                                </span>
                              </label>
                            ))}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              </div>
            </div>

            {/* Premium Footer */}
            <div className="px-8 py-6 border-t border-gray-100 bg-white shadow-[0_-10px_40px_-15px_rgba(0,0,0,0.05)]">
              <div className="flex flex-col sm:flex-row items-center justify-between gap-6">
                <div className="flex items-center gap-4">
                  <div className="flex -space-x-2">
                    <div className="w-10 h-10 rounded-full bg-primary-100 border-2 border-white flex items-center justify-center text-primary-600 font-black text-xs">
                      {exportData.fields.length}
                    </div>
                  </div>
                  <div className="text-left">
                    <p className="text-sm font-black text-gray-900 leading-none">Selected Data Points</p>
                    <p className="text-[10px] text-gray-500 mt-1 uppercase tracking-widest font-bold">
                      Export as {exportFormat.toUpperCase()} • {exportFormat === 'pdf' ? exportLayout.replace('_', ' ') : 'Standard Sheet'}
                    </p>
                  </div>
                </div>

                <div className="flex items-center gap-3 w-full sm:w-auto">
                  <button
                    onClick={closeExportModal}
                    className="flex-1 sm:flex-none px-8 py-3 text-sm font-bold text-gray-400 hover:text-gray-900 transition-colors"
                  >
                    Discard
                  </button>
                  <button
                    onClick={handleExport}
                    disabled={exportData.fields.length === 0 || exporting}
                    className="flex-1 sm:flex-none px-10 py-3 bg-primary-600 text-white rounded-2xl font-black text-sm uppercase tracking-widest shadow-xl shadow-primary-200 hover:bg-primary-700 hover:-translate-y-1 active:translate-y-0 disabled:opacity-50 disabled:translate-y-0 transition-all flex items-center justify-center gap-3"
                  >
                    {exporting ? (
                      <>
                        <div className="w-4 h-4 border-2 border-white/30 border-t-white rounded-full animate-spin" />
                        Processing...
                      </>
                    ) : (
                      <>
                        <Download className="w-4 h-4" />
                        Export as {exportFormat.toUpperCase()}
                      </>
                    )}
                  </button>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default CoordinatorJobs;
