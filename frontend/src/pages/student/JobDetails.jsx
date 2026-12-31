import { useState, useEffect, useRef } from 'react';
import { useParams, useNavigate, Link } from 'react-router-dom';
import { useAuth } from '../../context/AuthContext';
import { jobAPI, applicationAPI, authAPI, questionAPI, jobReadinessAPI, statsAPI, publicAPI, settingsAPI, resolveResumeUrl } from '../../services/api';
import JobStatusBadge from '../../components/student/JobStatusBadge';
import StickyApplyBar from '../../components/student/StickyApplyBar';
import { LoadingSpinner, StatusBadge, Modal, LiveTimer } from '../../components/common/UIComponents';
import {
  ArrowLeft, Briefcase, MapPin, IndianRupee, Calendar, Clock,
  Users, Building, Globe, CheckCircle, AlertCircle, Heart, XCircle,
  TrendingUp, Award, GraduationCap, MessageCircle, Send, User, History, Check, Trash, Home, Eye, Bell, FileText, Megaphone
} from 'lucide-react';
import { format } from 'date-fns';
import toast from 'react-hot-toast';

import { formatDisplayDate, formatDisplayDateTime } from '../../utils/dateFormat';
import { jobClosedLabel } from '../../utils/jobStatus';
// Match Percentage Circle Component
const MatchCircle = ({ percentage }) => {
  const radius = 40;
  const circumference = 2 * Math.PI * radius;
  const strokeDashoffset = circumference - (percentage / 100) * circumference;

  const getColor = () => {
    if (percentage >= 80) return '#22c55e'; // green
    if (percentage >= 60) return '#3b82f6'; // blue
    if (percentage >= 40) return '#eab308'; // yellow
    return '#ef4444'; // red
  };

  return (
    <div className="relative inline-flex items-center justify-center">
      <svg className="transform -rotate-90 w-24 h-24">
        <circle
          cx="48"
          cy="48"
          r={radius}
          stroke="#e5e7eb"
          strokeWidth="8"
          fill="none"
        />
        <circle
          cx="48"
          cy="48"
          r={radius}
          stroke={getColor()}
          strokeWidth="8"
          fill="none"
          strokeDasharray={circumference}
          strokeDashoffset={strokeDashoffset}
          strokeLinecap="round"
          className="transition-all duration-500"
        />
      </svg>
      <span className={`absolute text-2xl font-bold`} style={{ color: getColor() }}>
        {percentage}%
      </span>
    </div>
  );
};

// Proficiency Level Display
const ProficiencyBadge = ({ level }) => {
  const labels = ['None', 'Beginner', 'Intermediate', 'Advanced', 'Expert'];
  const colors = [
    'bg-gray-100 text-gray-600',
    'bg-blue-100 text-blue-700',
    'bg-green-100 text-green-700',
    'bg-purple-100 text-purple-700',
    'bg-yellow-100 text-yellow-700'
  ];
  return (
    <span className={`text-xs px-2 py-0.5 rounded ${colors[level] || colors[0]}`}>
      {labels[level] || 'Unknown'}
    </span>
  );
};

const JobDetails = () => {
  const { id } = useParams();
  const navigate = useNavigate();
  const [job, setJob] = useState(null);
  const [pipelineStages, setPipelineStages] = useState([]);
  const applyActionRef = useRef(null);
  useEffect(() => {
    settingsAPI.getPipelineStages()
      .then((res) => setPipelineStages(res.data?.data || []))
      .catch(() => {});
  }, []);
  const [matchDetails, setMatchDetails] = useState(null);
  const [matchLoading, setMatchLoading] = useState(true);
  const [loading, setLoading] = useState(true);
  const [applying, setApplying] = useState(false);
  const [submittingInterest, setSubmittingInterest] = useState(false);
  const [hasApplied, setHasApplied] = useState(false);
  const [interestRequest, setInterestRequest] = useState(null);
  const [profileStatus, setProfileStatus] = useState('draft');
  const { user } = useAuth();
  
  // Eligible students modal state (for POC view)
  const [eligibleStudentsModal, setEligibleStudentsModal] = useState({ 
    open: false, 
    activeTab: 'eligible', 
    students: [], 
    appliedStudents: [], 
    loading: false, 
    total: 0, 
    applied: 0, 
    notApplied: 0 
  });
  const [notifying, setNotifying] = useState(false);

  // Debug helper to log decision variables (removed in production)
  const debugDecision = (msg, vars = {}) => {
    // eslint-disable-next-line no-console
    console.debug('[JobDetails Decision]', msg, vars);
  };
  const [coverLetter, setCoverLetter] = useState('');
  const [showApplyModal, setShowApplyModal] = useState(false);
  const [showInterestModal, setShowInterestModal] = useState(false);
  const [interestForm, setInterestForm] = useState({
    reason: '',
    improvementPlan: ''
  });
  const [readiness, setReadiness] = useState(null);
  const [customResponses, setCustomResponses] = useState({});
  const [questions, setQuestions] = useState([]);
  const [newQuestion, setNewQuestion] = useState('');
  const [askingQuestion, setAskingQuestion] = useState(false);
  const [resumes, setResumes] = useState([]);
  const [selectedResume, setSelectedResume] = useState(null);

  useEffect(() => {
    if (user?.role === 'student') {
      fetchJobWithMatch();
      checkIfApplied();
      fetchProfileStatus();
      fetchReadiness();
    } else {
      // For POC/Coordinator/Manager
      fetchJobOnly();
    }
  }, [id, user?.role]);

  useEffect(() => {
    if (job && user) {
      fetchQuestions();
    }
  }, [job, user]);

  const fetchQuestions = async () => {
    if (!job?.company?.name) return;
    try {
      const response = await questionAPI.getQuestions({ company: job.company.name });
      setQuestions(response.data);
    } catch (error) {
      console.error('Error fetching questions:', error);
    }
  };

  const handleAskQuestion = async () => {
    if (newQuestion.trim().length < 10) {
      toast.error('Question must be at least 10 characters');
      return;
    }
    setAskingQuestion(true);
    try {
      await questionAPI.askQuestion({ jobId: id, question: newQuestion });
      toast.success('Question submitted!');
      setNewQuestion('');
      fetchQuestions();
    } catch (error) {
      toast.error(error.response?.data?.message || 'Error submitting question');
    } finally {
      setAskingQuestion(false);
    }
  };

  const fetchProfileStatus = async () => {
    try {
      const response = await authAPI.getMe();
      const studentProfile = response.data?.studentProfile;
      setProfileStatus(studentProfile?.profileStatus || 'draft');
      const studentResumes = studentProfile?.resumes || [];
      setResumes(studentResumes);
      const primary = studentResumes.find(r => r.isPrimary);
      if (primary) {
        setSelectedResume(primary.resume);
      } else if (studentResumes.length > 0) {
        setSelectedResume(studentResumes[0].resume);
      } else {
        const legacyResume = studentProfile?.resume || '';
        if (legacyResume && !legacyResume.includes('duxtmfi5t')) {
          setSelectedResume(legacyResume);
        } else {
          setSelectedResume(null);
        }
      }
    } catch (error) {
      console.error('Error fetching profile status:', error);
    }
  };

  const fetchReadiness = async () => {
    try {
      const response = await jobReadinessAPI.getMyStatus();
      // API returns { readiness, config, defaults } — store the readiness object itself
      setReadiness(response.data?.readiness || response.data);
    } catch (error) {
      console.error('Error fetching readiness:', error);
    }
  };

  const fetchJobWithMatch = async () => {
    try {
      setMatchLoading(true);
      const matchResponse = await jobAPI.getJobWithMatch(id);
      setJob(matchResponse.data);
      setMatchDetails(matchResponse.data.matchDetails);
      setInterestRequest(matchResponse.data.interestRequest);
    } catch (error) {
      console.error('Error loading job match details:', error);
      // Fallback to regular job if match fetch fails (perhaps student has no profile)
      fetchJobOnly();
    } finally {
      setMatchLoading(false);
      setLoading(false);
    }
  };

  const fetchJobOnly = async () => {
    try {
      setLoading(true);
      const response = !user ? await publicAPI.getJob(id) : await jobAPI.getJob(id);
      setJob(response.data);
      setMatchDetails(null);
    } catch (error) {
      toast.error('Error loading job details');
      if (user) {
        navigate(user.role === 'student' ? '/student/jobs' : '/campus-poc');
      } else {
        navigate('/login');
      }
    } finally {
      setLoading(false);
    }
  };

  const checkIfApplied = async () => {
    try {
      const response = await applicationAPI.getApplications({ job: id, limit: 1 });
      const app = response.data.applications?.[0];
      // An interest application is shown through the interest request state, and a withdrawn one can be applied again
      setHasApplied(!!app && app.applicationType !== 'interest' && app.status !== 'withdrawn');
    } catch (error) {
      console.error('Error checking application status:', error);
    }
  };

  // Yes/No custom requirements of the job, shown in both the Apply and the Show Interest forms
  const hasMissingMandatory = () => (job?.customRequirements || []).some((req, index) => req.isMandatory && !customResponses[index]);
  const buildCustomResponses = () => job?.customRequirements?.map((req, index) => ({
    requirement: req.requirement,
    response: customResponses[index] || false,
    isMandatory: req.isMandatory
  })) || [];
  const renderCustomRequirements = () => {
    if (!job?.customRequirements?.length) return null;
    return (
      <div className="mb-4 p-4 bg-gray-50 rounded-lg">
        <h4 className="font-medium text-gray-800 mb-3">Please confirm the following:</h4>
        <div className="space-y-3">
          {job.customRequirements.map((req, index) => (
            <div key={index}
              className="flex items-start gap-3 group cursor-pointer"
              onClick={() => setCustomResponses(prev => ({
                ...prev,
                [index]: !prev[index]
              }))}
            >
              <div className={`mt-0.5 flex-shrink-0 w-5 h-5 rounded border flex items-center justify-center transition-colors duration-200 ease-in-out ${customResponses[index]
                ? 'bg-blue-600 border-blue-600'
                : 'bg-white border-gray-300 group-hover:border-blue-500'
                }`}>
                {customResponses[index] && (
                  <Check className="w-3.5 h-3.5 text-white" strokeWidth={3} />
                )}
              </div>

              <input
                type="checkbox"
                id={`req-${index}`}
                checked={customResponses[index] || false}
                onChange={() => { }} // Handled by parent div
                className="hidden"
              />
              <label
                htmlFor={`req-${index}`}
                className="text-sm text-gray-700 cursor-pointer select-none"
              >
                {req.requirement}
                {req.isMandatory && <span className="text-red-500 ml-1">*</span>}
              </label>
            </div>
          ))}
        </div>
        {job.customRequirements.some(r => r.isMandatory) && (
          <p className="text-xs text-gray-500 mt-2">* Required fields must be checked to apply</p>
        )}
      </div>
    );
  };

  const handleApply = async () => {
    // Check mandatory custom requirements
    if (hasMissingMandatory()) {
      toast.error('Please confirm all required fields');
      return;
    }

    setApplying(true);
    try {
      // Include custom responses in the application
      const applicationData = {
        coverLetter,
        customResponses: buildCustomResponses()
      };
      await applicationAPI.apply(id, applicationData.coverLetter, applicationData.customResponses, 'regular', selectedResume);
      toast.success('Application submitted successfully!');
      setHasApplied(true);
      setShowApplyModal(false);
      setCustomResponses({});
    } catch (error) {
      const msg = error.response?.data?.message || 'Error submitting application';

      // If backend blocks due to readiness (403), offer the student to submit interest instead.
      if (error.response?.status === 403 && /Job Ready|must be/i.test(msg)) {
        const wantInterest = window.confirm(`${msg}\n\nWould you like to express interest instead?`);
        if (wantInterest) {
          setShowInterestModal(true);
          setApplying(false);
          return;
        }
      }

      toast.error(msg);
    } finally {
      setApplying(false);
    }
  };

  const handleSubmitInterest = async () => {
    if (!selectedResume) {
      toast.error('Please upload or select a resume first');
      return;
    }
    if (interestForm.reason.length < 50) {
      toast.error('Please provide a detailed reason (at least 50 characters)');
      return;
    }
    if (hasMissingMandatory()) {
      toast.error('Please confirm all required fields');
      return;
    }

    // Automatically collect missing skills and eligibility criteria as acknowledged gaps
    const gaps = [];
    if (matchDetails) {
      matchDetails.breakdown?.skills?.details?.filter(s => !s.meets).forEach(skill => {
        gaps.push(`${skill.skillName} (Required: ${skill.requiredLevelLabel})`);
      });
      Object.entries(matchDetails.breakdown?.eligibility?.details || {})
        .filter(([_, d]) => d.required && !d.meets)
        .forEach(([_, detail]) => {
          gaps.push(detail.message || detail.requirement || 'Eligibility requirement unmet');
        });
    }

    setSubmittingInterest(true);
    try {
      const response = await jobAPI.submitInterest(id, {
        reason: interestForm.reason,
        acknowledgedGaps: gaps,
        improvementPlan: interestForm.improvementPlan,
        resume: selectedResume,
        customResponses: buildCustomResponses()
      });
      toast.success('Interest request submitted! Your Campus PoC will review it.');
      setInterestRequest({
        status: 'pending',
        createdAt: new Date(),
        attempts: response.data?.interestRequest?.previousAttempts?.length + 1 || 1
      });
      setShowInterestModal(false);
      setCustomResponses({});
    } catch (error) {
      // 409: another submit (double tap, other device) already created the request
      if (error.response?.status === 409 && error.response?.data?.interestRequest) {
        setInterestRequest(error.response.data.interestRequest);
        setShowInterestModal(false);
        toast.success(error.response.data.message);
        return;
      }
      toast.error(error.response?.data?.message || 'Error submitting interest request');
    } finally {
      setSubmittingInterest(false);
    }
  };

  const formatSalary = (salary) => {
    if (!salary?.min && !salary?.max) return 'Not disclosed';
    const format = (num) => '₹' + (num / 100000).toFixed(1) + ' LPA';
    if (salary.min && salary.max) return `${format(salary.min)} - ${format(salary.max)}`;
    if (salary.min) return `${format(salary.min)}+`;
    return `Up to ${format(salary.max)}`;
  };

  const fetchEligibleStudents = async (initialTab = 'eligible') => {
    setEligibleStudentsModal(prev => ({ 
      ...prev, 
      open: true, 
      loading: true, 
      activeTab: initialTab 
    }));
    try {
      const [eligibleRes, appsRes] = await Promise.all([
        statsAPI.getJobEligibleStudents(id),
        applicationAPI.getApplications({
          job: id,
          status: 'applied,application_stage,hr_shortlisting,interviewing,in_progress,shortlisted,selected,rejected,withdrawn,filled,placed',
          summary: 'triage',
          limit: 1000
        })
      ]);
      setEligibleStudentsModal({ 
        open: true, 
        activeTab: initialTab,
        students: eligibleRes.data.students || [], 
        appliedStudents: appsRes.data.applications || [],
        total: eligibleRes.data.total || 0,
        applied: eligibleRes.data.applied || 0,
        notApplied: eligibleRes.data.notApplied || 0,
        loading: false 
      });
    } catch (error) {
      console.error('Error fetching students data:', error);
      toast.error('Failed to load students data');
      setEligibleStudentsModal(prev => ({ ...prev, open: false, loading: false }));
    }
  };

  const handleNotifyEligible = async () => {
    setNotifying(true);
    try {
      const response = await statsAPI.notifyEligibleStudents(id);
      toast.success(response.data.message || 'Notifications sent successfully!');
    } catch (error) {
      console.error('Error sending notifications:', error);
      toast.error(error.response?.data?.message || 'Failed to send notifications');
    } finally {
      setNotifying(false);
    }
  };

  if (loading) {
    return (
      <div className="flex items-center justify-center h-64">
        <LoadingSpinner size="lg" />
      </div>
    );
  }

  const handleBack = () => {
    if (user) {
      navigate(user.role === 'student' ? '/student/jobs' : '/campus-poc');
    } else {
      navigate('/login');
    }
  };

  const loginRedirect = () => {
    sessionStorage.setItem('authRedirect', `/student/jobs/${id}`);
    navigate('/login');
  };

  if (!job) return null;

  // Same rule as the server's apply check: closed once the stored deadline has passed.
  const isDeadlinePassed = !!job.applicationDeadline && new Date(job.applicationDeadline) < new Date();

  const renderContent = () => (
    <div className="space-y-6 animate-fadeIn pb-20 md:pb-0">
      {/* Back Button */}
      <button
        onClick={handleBack}
        className="flex items-center gap-2 text-gray-600 hover:text-gray-900 font-bold text-xs"
      >
        <ArrowLeft className="w-4 h-4" />
        {user ? (user.role === 'student' ? 'Back to Jobs' : 'Back to Dashboard') : 'Back to Login'}
      </button>

      {/* Header */}
      <div className="card">
        <div className="flex flex-col md:flex-row md:items-start justify-between gap-4">
          <div className="flex items-start gap-4">
            <div className="w-16 h-16 bg-white border border-gray-100 shadow-sm rounded-lg flex items-center justify-center shrink-0 overflow-hidden">
              {job.company?.logo && !job.company.logo.includes('domain=&') ? (
                <>
                  <img 
                    src={job.company.logo} 
                    alt={job.company.name} 
                    className="w-10 h-10 object-contain" 
                    onError={(e) => {
                      e.target.style.display = 'none';
                      if (e.target.nextSibling) e.target.nextSibling.style.display = 'block';
                    }}
                  />
                  <div className="hidden">
                    <Briefcase className="w-8 h-8 text-gray-400" />
                  </div>
                </>
              ) : (
                <Briefcase className="w-8 h-8 text-gray-400" />
              )}
            </div>
            <div>
              <h1 className="text-2xl font-bold text-gray-900">{job.title}</h1>
              <p className="text-lg text-gray-600">{job.company?.name}</p>
              <div className="flex flex-wrap items-center gap-4 mt-3 text-gray-500">
                <span className="flex items-center gap-1">
                  <MapPin className="w-4 h-4" />
                  {job.location}
                </span>
                <span className="flex items-center gap-1">
                  <IndianRupee className="w-4 h-4" />
                  {formatSalary(job.salary)}
                </span>
                <span className="flex items-center gap-1">
                  <Users className="w-4 h-4" />
                  {job.maxPositions} positions
                </span>
              </div>
              {/* Job Coordinator */}
              {job.coordinator && (
                <p className="text-sm text-gray-500 mt-2 flex items-center gap-1">
                  <User className="w-4 h-4" />
                  Job Coordinator: <span className="font-medium">{job.coordinator.firstName} {job.coordinator.lastName}</span>
                </p>
              )}
            </div>
          </div>

          <div className="flex flex-col items-end gap-2">
            <JobStatusBadge status={job.status} stages={pipelineStages} />
            <StatusBadge status={job.jobType} />
            {job.eligibility?.femaleOnly && (
              <span className="bg-pink-100 text-pink-700 px-2 py-1 rounded text-xs font-medium">
                Female Only
              </span>
            )}
            {job.eligibility?.houses?.length > 0 && (
              <span className="bg-purple-100 text-purple-700 px-2 py-1 rounded text-xs font-medium flex items-center gap-1">
                <Home className="w-3 h-3" />
                {job.eligibility.houses.join(', ')} Only
              </span>
            )}
          </div>
        </div>

        {/* Expected Update Info */}
        {job.expectedUpdateDate && (
          <div className="mt-4 p-3 bg-blue-50 border border-blue-200 rounded-lg">
            <div className="flex items-center gap-2 text-blue-700">
              <Clock className="w-4 h-4" />
              <span className="font-medium">Expected Update: {formatDisplayDate(job.expectedUpdateDate)}</span>
            </div>
            {job.expectedUpdateNote && (
              <p className="text-sm text-blue-600 mt-1">{job.expectedUpdateNote}</p>
            )}
          </div>
        )}

        {/* POC Action Center or Apply Button */}
        <div className="mt-6 pt-6 border-t flex flex-col md:flex-row items-center justify-between gap-4">
          <div className="flex flex-col items-start gap-1">
            <div className="flex items-center gap-2 text-gray-500">
              <Calendar className="w-4 h-4" />
              <span className="text-sm font-medium">Deadline: {formatDisplayDate(job.applicationDeadline)}</span>
            </div>
            <div className="flex items-center gap-2">
              <Clock className="w-4 h-4 text-primary-600" />
              <LiveTimer deadline={job.applicationDeadline} />
            </div>
          </div>

          {!user ? (
            <button
              onClick={loginRedirect}
              className="btn btn-primary shadow-lg shadow-primary-200 px-6 py-2.5 flex items-center gap-2 font-bold text-xs"
            >
              Log In to Apply
            </button>
          ) : user.role === 'campus_poc' ? (
            <div className="flex items-center gap-3">
              <button
                onClick={() => fetchEligibleStudents('eligible')}
                className="btn btn-primary flex items-center gap-2 shadow-lg hover:translate-y-[-1px] transition-transform"
              >
                <Users className="w-4 h-4" />
                View Eligible Students
              </button>
              <div className="bg-gray-50 px-4 py-2 rounded-xl border flex gap-4 items-center">
                 <button 
                   onClick={() => fetchEligibleStudents('applied')}
                   className="text-center hover:bg-gray-200/60 active:scale-95 px-2.5 py-1 rounded-xl transition-all cursor-pointer focus:outline-none"
                   title="View Applied Students"
                 >
                    <p className="text-lg font-bold text-blue-600">{job.applicationCount || 0}</p>
                    <p className="text-xs text-gray-400 font-semibold">Applied</p>
                 </button>
                 <div className="w-px h-8 bg-gray-200" />
                 <button 
                   onClick={() => fetchEligibleStudents('selected')}
                   className="text-center hover:bg-gray-200/60 active:scale-95 px-2.5 py-1 rounded-xl transition-all cursor-pointer focus:outline-none"
                   title="View Selected Students"
                 >
                    <p className="text-lg font-bold text-green-600">{job.selectedCount || 0}</p>
                    <p className="text-xs text-gray-400 font-semibold">Selected</p>
                 </button>
              </div>
            </div>
          ) : (
            <>
              {hasApplied ? (
                <div className="flex items-center gap-2 text-green-600 bg-green-50 px-4 py-2 rounded-xl border border-green-100">
                  <CheckCircle className="w-5 h-5" />
                  <span className="font-bold">Already Applied</span>
                </div>
              ) : jobClosedLabel(job) ? (
                <div className={`flex items-center gap-2 px-4 py-2 rounded-xl border ${job.status === 'on_hold' ? 'text-amber-700 bg-amber-50 border-amber-100' : 'text-gray-600 bg-gray-50 border-gray-200'}`}>
                  <AlertCircle className="w-5 h-5" />
                  <span className="font-bold">{jobClosedLabel(job)}</span>
                  <span className="text-xs">{job.status === 'on_hold' ? 'Hiring is paused; you cannot apply right now.' : 'Not accepting applications.'}</span>
                </div>
              ) : isDeadlinePassed ? (
                <div className="flex items-center gap-2 text-red-500 bg-red-50 px-4 py-2 rounded-xl border border-red-100">
                  <AlertCircle className="w-5 h-5" />
                  <span className="font-bold">Applications Closed</span>
                </div>
              ) : profileStatus !== 'approved' ? (
                <div className="flex flex-col items-end gap-2">
                  <div className="flex items-center gap-2 text-amber-600 bg-amber-50 px-4 py-2 rounded-xl border border-amber-100">
                    <AlertCircle className="w-5 h-5" />
                    <span className="font-bold">Profile Approval Required</span>
                  </div>
                  <Link to="/student/profile" className="text-xs font-bold text-primary-600 hover:underline">
                    Complete your profile →
                  </Link>
                </div>
              ) : interestRequest?.status === 'pending' ? (
                <div className="flex items-center gap-2 text-amber-600 bg-amber-50 px-4 py-2 rounded-xl border border-amber-100">
                  <Clock className="w-5 h-5" />
                  <span className="font-bold">Interest request pending approval</span>
                </div>
              ) : (
                <div className="flex flex-col items-end gap-3">
                  {interestRequest?.status === 'rejected' && (
                    <div className="max-w-xl text-sm text-red-700 bg-red-50 px-4 py-2.5 rounded-xl border border-red-100">
                      <div className="flex items-center gap-2 font-bold">
                        <XCircle className="w-4 h-4" /> Your interest request was not approved
                      </div>
                      {interestRequest.rejectionReason && (
                        <p className="mt-1 text-xs"><span className="font-semibold">Reason:</span> {interestRequest.rejectionReason}</p>
                      )}
                      {interestRequest.canResubmit && (
                        <p className="mt-1 text-xs text-red-600">You can work on the gaps and submit again with an updated reason.</p>
                      )}
                    </div>
                  )}
                  {interestRequest?.status === 'withdrawn' && (
                    <div className="max-w-xl text-sm text-gray-600 bg-gray-50 px-4 py-2.5 rounded-xl border border-gray-200 font-medium">
                      You withdrew your interest request for this job. You can submit it again while applications are open.
                    </div>
                  )}
                <div className="flex gap-3" ref={applyActionRef}>
                  {(() => {
                    const studentPct = readiness?.readinessPercentage || 0;
                    const requirement = job.eligibility?.readinessRequirement || 'no';

                    // Readiness gate
                    let meetsReadiness = false;
                    if (requirement === 'yes') {
                      meetsReadiness = studentPct === 100;
                    } else if (requirement === 'in_progress') {
                      meetsReadiness = studentPct >= 30;
                    } else {
                      meetsReadiness = true;
                    }

                    // Allow applying even if overall match is low when the only unmet piece is custom requirements
                    let allowApplyEvenIfMatchLow = false;
                    if (matchDetails && !matchDetails.canApply) {
                      const skillsOk = (matchDetails.breakdown?.skills?.percentage || 0) === 100;
                      const eligibilityOk = (matchDetails.breakdown?.eligibility?.percentage || 0) === 100;
                      const requirementsNotOk = (matchDetails.breakdown?.requirements?.percentage || 100) < 100;

                      if (skillsOk && eligibilityOk && requirementsNotOk) {
                        allowApplyEvenIfMatchLow = true;
                      }
                    }

                    // Prefer showing Apply Now if the match engine explicitly allows it, even if readiness is not fully met.
                    const canApplyUi = meetsReadiness && ((matchDetails?.canApply === true) || allowApplyEvenIfMatchLow);

                    // If match details are still loading, avoid showing Show Interest prematurely
                    if (matchLoading) {
                      debugDecision('Match still loading, showing placeholder for apply area', { matchLoading });
                      return (
                        <div className="flex items-center gap-3">
                          <button className="btn btn-primary opacity-50" disabled>Loading…</button>
                        </div>
                      );
                    }

                    // Campus and female-only rules can't be waived, so neither Apply nor Show Interest is offered
                    const hardRule = ['campus', 'gender']
                      .map((key) => matchDetails?.breakdown?.eligibility?.details?.[key])
                      .find((detail) => detail?.required && detail.meets === false);
                    if (hardRule) {
                      return (
                        <div className="text-sm text-gray-700 bg-gray-50 border border-gray-200 px-4 py-3 rounded-xl max-w-xl">
                          {hardRule === matchDetails.breakdown.eligibility.details.gender
                            ? 'This job is only open to female students.'
                            : 'This job is only open to students from other campuses.'}
                        </div>
                      );
                    }

                    if (canApplyUi) {
                      return (
                        <div className="flex items-center gap-3">
                          <button
                            onClick={() => setShowApplyModal(true)}
                            className="btn btn-primary shadow-lg shadow-primary-200"
                          >
                            Apply Now
                          </button>
                          {allowApplyEvenIfMatchLow && (
                            <span className="text-xs text-amber-700 font-bold bg-amber-50 px-2 py-1 rounded-lg">Confirm job requirements when applying</span>
                          )}
                        </div>
                      );
                    } else {
                      const reqLabel = requirement === 'yes' ? 'Job Ready (100%)' : requirement === 'in_progress' ? 'In Progress (30%+)' : '';
                      return (
                        <div className="flex flex-col items-start gap-3 w-full">
                          {!meetsReadiness && (
                            <div className="text-xs text-orange-700 bg-orange-50 border border-orange-200 px-3 py-2.5 rounded-xl font-medium w-full max-w-xl">
                              ⚠️ Requires NG Job Readiness to be <strong>{reqLabel}</strong> (Your current readiness is <strong>{studentPct}%</strong>). You cannot apply directly, but you can show interest.
                            </div>
                          )}
                          <button
                            onClick={() => setShowInterestModal(true)}
                            disabled={applying}
                            className="btn bg-orange-500 hover:bg-orange-600 text-white flex items-center gap-2 shadow-lg shadow-orange-100"
                          >
                            <Heart className="w-4 h-4" />
                            {applying ? 'Submitting...' : (['rejected', 'withdrawn'].includes(interestRequest?.status) ? 'Show Interest Again' : 'Show Interest')}
                          </button>
                        </div>
                      );
                    }
                  })()}
                </div>
                </div>
              )}
            </>
          )}
        </div>
      </div>

      {/* Match Details Card - Show only for students */}
      {user?.role === 'student' && matchDetails && (
        <div className="card bg-gradient-to-r from-blue-50 to-indigo-50 border-blue-200">
          <div className="flex flex-col md:flex-row items-center gap-6">
            <div className="text-center">
              <MatchCircle percentage={matchDetails.overallPercentage} />
              <div className="flex justify-center items-center gap-1 mt-2">
                <p className="text-sm text-gray-600">Your Match Score</p>
                <div className="group relative flex items-center">
                  <span tabIndex={0} aria-label="How the match score is calculated" className="cursor-help text-gray-400 hover:text-gray-600">
                    <svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="12" r="10"></circle><path d="M9.09 9a3 3 0 0 1 5.83 1c0 2-3 3-3 3"></path><line x1="12" y1="17" x2="12.01" y2="17"></line></svg>
                  </span>
                  <div className="absolute bottom-full left-1/2 -translate-x-1/2 mb-2 w-72 p-3 bg-gray-800 text-white text-xs rounded-lg opacity-0 invisible group-hover:opacity-100 group-focus-within:opacity-100 group-hover:visible group-focus-within:visible transition-all z-50 shadow-xl pointer-events-none text-left">
                    <p className="font-bold mb-1 border-b border-gray-600 pb-1">Score Calculation</p>
                    <ul className="list-disc pl-3 space-y-1 mb-2">
                      <li>Skills: 40%</li>
                      <li>Eligibility: 40%</li>
                      <li>Requirements: 20%</li>
                    </ul>
                    <p className="text-yellow-300 font-medium">⚠️ 59% Cap Rule:</p>
                    <p className="text-gray-300 leading-tight">Your score stays at 59% or lower if you miss any mandatory eligibility rule, or a must-have skill marked "Required" is below the level the job asks for.</p>
                    <p className="text-gray-300 leading-tight mt-1">You need 60% to apply directly. Below that, you can still Show Interest and your Campus PoC decides.</p>
                    {matchDetails.capped && matchDetails.capReasons?.length > 0 && (
                      <div className="mt-2 border-t border-gray-600 pt-2">
                        <p className="font-bold text-yellow-300">Why this job is at {matchDetails.overallPercentage}%</p>
                        <ul className="list-disc pl-3 space-y-1 text-gray-200">
                          {matchDetails.capReasons.map((reason) => <li key={reason.type}>{reason.message}</li>)}
                        </ul>
                        {matchDetails.uncappedPercentage > matchDetails.overallPercentage && (
                          <p className="mt-1 text-gray-300">Without this rule your score would be {matchDetails.uncappedPercentage}%.</p>
                        )}
                      </div>
                    )}
                    <div className="absolute -bottom-1 left-1/2 -translate-x-1/2 w-2 h-2 bg-gray-800 rotate-45"></div>
                  </div>
                </div>
              </div>
            </div>

            <div className="flex-1 space-y-4">
              {/* Summary Messages */}
              <div className="space-y-1">
                {matchDetails.summary?.map((msg, i) => (
                  <p key={i} className="text-sm">{msg}</p>
                ))}

                {/* Missing mandatory custom requirements (surface them explicitly) */}
                {(() => {
                  const missing = (matchDetails?.breakdown?.requirements?.details || []).filter(d => !d.meets).map(d => d.requirement).filter(Boolean);
                  if (missing.length > 0) {
                    return (
                      <p className="text-sm text-yellow-800 mt-2">⚠️ You will need to confirm: {missing.join(', ')}</p>
                    );
                  }
                  return null;
                })()}
              </div>

              {/* Breakdown */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 sm:gap-4 text-center">
                <div className="p-3 bg-white rounded-xl border border-blue-100 shadow-sm">
                  {/* "0/0" read as a failure; say plainly when the job lists no skills or rules */}
                  <div className={matchDetails.breakdown?.skills?.required ? 'text-lg font-bold text-blue-600' : 'text-sm font-semibold text-gray-500 py-1'}>
                    {matchDetails.breakdown?.skills?.required
                      ? `${matchDetails.breakdown.skills.matched || 0}/${matchDetails.breakdown.skills.required}`
                      : 'No skills listed'}
                  </div>
                  <p className="text-xs font-bold text-gray-400 mt-1">Skills Match</p>
                </div>
                <div className="p-3 bg-white rounded-xl border border-green-100 shadow-sm">
                  <div className={matchDetails.breakdown?.eligibility?.total ? 'text-lg font-bold text-green-600' : 'text-sm font-semibold text-gray-500 py-1'}>
                    {matchDetails.breakdown?.eligibility?.total
                      ? `${matchDetails.breakdown.eligibility.passed || 0}/${matchDetails.breakdown.eligibility.total}`
                      : 'Open to all'}
                  </div>
                  <p className="text-xs font-bold text-gray-400 mt-1">Eligibility</p>
                </div>
                <div className="p-3 bg-white rounded-xl border border-purple-100 shadow-sm">
                  <div className="text-lg font-bold text-purple-600">
                    {matchDetails.canApply ? (
                      <CheckCircle className="w-6 h-6 mx-auto text-green-500" />
                    ) : (
                      <span className="text-xs text-orange-500 font-bold">Need Permission</span>
                    )}
                  </div>
                  <p className="text-xs font-bold text-gray-400 mt-1">Apply Status</p>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Main Content */}
        <div className="lg:col-span-2 space-y-6">
          {/* Description */}
          <div className="card">
            <h2 className="text-lg font-semibold mb-4">Job Description</h2>
            <p className="text-gray-600 whitespace-pre-line">{job.description}</p>
          </div>

          {/* Requirements */}
          {job.requirements?.length > 0 && (
            <div className="card">
              <h2 className="text-lg font-semibold mb-4">Requirements</h2>
              <ul className="space-y-2">
                {job.requirements.map((req, index) => (
                  <li key={index} className="flex items-start gap-2 text-gray-600">
                    <CheckCircle className="w-5 h-5 text-green-500 shrink-0 mt-0.5" />
                    {req}
                  </li>
                ))}
              </ul>
            </div>
          )}

          {/* Responsibilities */}
          {job.responsibilities?.length > 0 && (
            <div className="card">
              <h2 className="text-lg font-semibold mb-4">Responsibilities</h2>
              <ul className="space-y-2">
                {job.responsibilities.map((resp, index) => (
                  <li key={index} className="flex items-start gap-2 text-gray-600">
                    <span className="w-2 h-2 bg-primary-500 rounded-full mt-2 shrink-0" />
                    {resp}
                  </li>
                ))}
              </ul>
            </div>
          )}

          {/* Interview Rounds */}
          {job.interviewRounds?.length > 0 && (
            <div className="card">
              <h2 className="text-lg font-semibold mb-4">Interview Process</h2>
              <div className="space-y-3">
                {job.interviewRounds.map((round, index) => (
                  <div key={index} className="flex items-center gap-4 p-3 bg-gray-50 rounded-lg">
                    <div className="w-8 h-8 bg-primary-100 rounded-full flex items-center justify-center text-primary-600 font-semibold">
                      {index + 1}
                    </div>
                    <div>
                      <p className="font-medium">{round.name}</p>
                      <p className="text-sm text-gray-500 capitalize">{round.type?.replace('_', ' ')}</p>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Company Forum Section */}
          <div className="card">
            <div className="flex items-center justify-between mb-4">
              <h2 className="text-lg font-semibold flex items-center gap-2">
                <MessageCircle className="w-5 h-5" />
                Company Forum
              </h2>
              {questions.filter(q => !q.answer).length > 0 && (
                <span className="bg-red-100 text-red-700 px-2.5 py-0.5 rounded-full text-xs font-medium">
                  {questions.filter(q => !q.answer).length} unanswered
                </span>
              )}
            </div>

            <p className="text-sm text-gray-500 mb-4">
              Questions asked here are visible to all students applying for {job.company?.name}.
            </p>

            {/* Ask a Question */}
            {user ? (
              <div className="mb-6">
                <div className="flex gap-2">
                  <input
                    type="text"
                    value={newQuestion}
                    onChange={(e) => setNewQuestion(e.target.value)}
                    placeholder={`Ask a question about ${job.company?.name}...`}
                    className="flex-1"
                  />
                  <button
                    onClick={handleAskQuestion}
                    disabled={askingQuestion || newQuestion.length < 10}
                    className="btn btn-primary flex items-center gap-1"
                  >
                    <Send className="w-4 h-4" />
                    {askingQuestion ? 'Sending...' : 'Ask'}
                  </button>
                </div>
                <p className="text-xs text-gray-500 mt-1">Min 10 characters. Your identity will be kept anonymous to other students.</p>
              </div>
            ) : (
              <div className="mb-6 bg-gray-50 p-4 rounded-xl border border-gray-100 flex items-center justify-between">
                <p className="text-sm text-gray-500">Have a question about {job.company?.name}?</p>
                <button
                  onClick={loginRedirect}
                  className="btn btn-secondary text-xs"
                >
                  Log In to Ask
                </button>
              </div>
            )}

            {/* Questions List */}
            {questions.length > 0 ? (
              <div className="space-y-4">
                {questions.map((q, idx) => (
                  <div key={q._id || idx} className="border-l-4 border-primary-200 pl-4 py-1">
                    <div className="flex justify-between items-start">
                      <div>
                        <p className="font-medium text-gray-900">{q.question}</p>
                        <div className="flex gap-2 text-xs text-gray-400 mt-1">
                          <span>{formatDisplayDate(q.createdAt)}</span>
                          {q.jobTitle && q.jobTitle !== job.title && (
                            <span>• via {q.jobTitle}</span>
                          )}
                        </div>
                      </div>

                      {/* Coordinator Actions */}
                      {user && ['coordinator', 'manager', 'campus_poc'].includes(user.role) && (
                        <button
                          onClick={async () => {
                            if (window.confirm('Delete this question?')) {
                              try {
                                await questionAPI.deleteQuestion(q._id);
                                toast.success('Question deleted');
                                fetchQuestions();
                              } catch (e) { toast.error('Failed to delete'); }
                            }
                          }}
                          className="text-red-400 hover:text-red-600 p-1"
                          title="Delete Question"
                        >
                          <Trash className="w-4 h-4" />
                        </button>
                      )}
                    </div>

                    {q.answer ? (
                      <div className="mt-2 bg-gray-50 p-3 rounded relative group">
                        <p className="text-gray-700 text-sm">{q.answer}</p>
                        {q.answeredAt && (
                          <p className="text-xs text-gray-400 mt-1">
                            Answered {formatDisplayDate(q.answeredAt)}
                          </p>
                        )}

                        {/* Coordinator Edit Answer Button (Optional enhancement) */}
                      </div>
                    ) : (
                      <div className="mt-2">
                        {user && ['coordinator', 'manager', 'campus_poc'].includes(user.role) ? (
                          <div className="flex gap-2 mt-2">
                            <input
                              type="text"
                              placeholder="Write an answer..."
                              className="text-sm py-1 px-2 border rounded flex-1"
                              onKeyDown={async (e) => {
                                if (e.key === 'Enter') {
                                  try {
                                    await questionAPI.answerQuestion(q._id, e.target.value);
                                    toast.success('Answer submitted');
                                    fetchQuestions();
                                  } catch (err) { toast.error('Failed to submit answer'); }
                                }
                              }}
                            />
                            <button className="btn btn-xs btn-primary">Answer</button>
                          </div>
                        ) : (
                          <p className="text-sm text-gray-500 italic">Awaiting response...</p>
                        )}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            ) : (
              <p className="text-gray-500 text-sm text-center py-4 bg-gray-50 rounded">
                No questions asked yet for {job.company?.name}.
              </p>
            )}
          </div>

          {/* Job Journey/Timeline - Grouped & Bento Style */}
          {job.timeline && (
            <div className="card border-none bg-gray-50/50">
              <h2 className="text-xl font-bold mb-6 flex items-center gap-2">
                <div className="w-8 h-8 rounded-lg bg-primary-100 flex items-center justify-center">
                  <History className="w-5 h-5 text-primary-600" />
                </div>
                Job Journey
              </h2>

              <div className="space-y-4">
                {(() => {
                  const timeline = [...(job.timeline || [])];

                  // Add "Created" event if missing
                  if (!timeline.find(t => t.event === 'created')) {
                    timeline.push({
                      event: 'created',
                      description: 'Job Posted',
                      changedAt: job.createdAt,
                      changedBy: job.createdBy
                    });
                  }

                  return timeline.sort((a, b) => new Date(b.changedAt) - new Date(a.changedAt)).map((event, idx) => {
                    const isLast = idx === timeline.length - 1;
                    const desc = event.description || '';

                    let displayTitle = desc;
                    let displayIcon = <div className="w-2 h-2 bg-primary-400 rounded-full" />;
                    let meta = null;
                    let body = null;
                    let formatEventDate = formatDisplayDate;

                    if (event.event === 'announcement') {
                      displayTitle = 'Placement team announcement';
                      displayIcon = <Megaphone className="w-3 h-3 text-primary-600" />;
                      meta = `by ${event.metadata?.announcedBy || 'Placement Team'}`;
                      body = desc;
                      formatEventDate = formatDisplayDateTime;
                    } else if (desc.includes('Bulk update performed')) {
                      const actionMatch = desc.match(/action=([^,]+)/);
                      const updatedMatch = desc.match(/updated=(\d+)/);
                      const count = updatedMatch ? updatedMatch[1] : '0';
                      const action = actionMatch ? actionMatch[1] : '';

                      if (action === 'set_status') {
                        const status = event.metadata?.status;
                        const roundName = event.metadata?.roundName;
                        if (status) {
                          const label = (status === 'interviewing' || status === 'in_progress') && roundName ? roundName : getStatusLabel(status);
                          displayTitle = `${count} student${count !== '1' ? 's' : ''} moved to ${label}`;
                        } else {
                          displayTitle = `${count} application${count !== '1' ? 's' : ''} reviewed by team`;
                        }
                        displayIcon = <Users className="w-3 h-3 text-primary-600" />;
                      }
                    } else if (event.event === 'created' || desc.toLowerCase().includes('posted')) {
                      displayTitle = 'Job Opportunity Created';
                      displayIcon = <CheckCircle className="w-3 h-3 text-green-500" />;
                      const creator = event.changedBy || job.createdBy;
                      if (creator?.firstName) {
                        meta = `by ${creator.firstName} ${creator.lastName}`;
                      }
                    }

                    return (
                      <div key={idx} className="relative pl-8 pb-4">
                        {!isLast && <div className="absolute left-[11px] top-4 bottom-0 w-0.5 bg-gray-200" />}
                        <div className="absolute left-0 top-1 w-6 h-6 rounded-full border-2 border-white bg-white shadow-sm flex items-center justify-center z-10">
                          {displayIcon}
                        </div>
                        <div className={`p-3 rounded-xl border shadow-sm transition-all hover:shadow-md ${
                          event.event === 'announcement' ? 'bg-primary-50/60 border-primary-100' : 'bg-white border-gray-100'
                        }`}>
                          <p className="text-sm font-bold text-gray-800">{displayTitle}</p>
                          {body && (
                            <p className="mt-1.5 whitespace-pre-line break-words text-sm leading-relaxed text-gray-700">{body}</p>
                          )}
                          <div className="flex items-center gap-2 mt-1">
                            <p className="text-xs font-medium text-gray-400">
                              {formatEventDate(event.changedAt)}
                            </p>
                            {meta && (
                              <>
                                <span className="text-gray-300">•</span>
                                <p className="text-[10px] text-gray-500 font-medium">{meta}</p>
                              </>
                            )}
                          </div>
                        </div>
                      </div>
                    );
                  });
                })()}
              </div>
            </div>
          )}
        </div>

        {/* Sidebar */}
        <div className="space-y-6">
          {/* Required Skills (hidden when the job lists none, instead of an empty card) */}
          {job.requiredSkills?.length > 0 && <div className="card">
            <h2 className="text-lg font-semibold mb-4">Required Skills</h2>
            <div className="space-y-3">
              {job.requiredSkills?.map((s) => {
                // Find matching skill detail from match data
                const skillDetail = matchDetails?.breakdown?.skills?.details?.find(
                  d => d.skillId === (s.skill?._id?.toString() || s.skill?.toString())
                );

                const proficiencyLevels = ['None', 'Beginner', 'Intermediate', 'Advanced', 'Expert'];
                const requiredLevel = s.proficiencyLevel || 1;
                const studentLevel = skillDetail?.studentLevel || 0;
                const meets = skillDetail?.meets || false;

                return (
                  <div
                    key={s.skill?._id}
                    className={`p-3 rounded-lg border-2 ${meets
                      ? 'border-green-200 bg-green-50'
                      : 'border-orange-200 bg-orange-50'
                      }`}
                  >
                    <div className="flex items-center justify-between mb-2">
                      <span className="font-medium text-gray-900">{s.skill?.name || 'Unknown Skill'}</span>
                      {meets ? (
                        <CheckCircle className="w-5 h-5 text-green-600" />
                      ) : (
                        <AlertCircle className="w-5 h-5 text-orange-600" />
                      )}
                    </div>

                    <div className="grid grid-cols-2 gap-4 text-sm">
                      <div>
                        <p className="text-xs text-gray-600 mb-1">Required Level</p>
                        <ProficiencyBadge level={requiredLevel} />
                      </div>
                      <div>
                        <p className="text-xs text-gray-600 mb-1">Your Level</p>
                        <ProficiencyBadge level={studentLevel} />
                      </div>
                    </div>

                    {!meets && (
                      <p className="text-xs text-orange-700 mt-2">
                        ⚠️ You need to improve from {proficiencyLevels[studentLevel]} to {proficiencyLevels[requiredLevel]}
                      </p>
                    )}
                  </div>
                );
              })}
            </div>
          </div>}

          {/* Eligibility */}
          <div className="card">
            <h2 className="text-lg font-semibold mb-4">Eligibility Criteria</h2>
            {(() => {
              // Every rule the match score checks (backend/services/matchService.js
              // calculateEligibilityMatch), so students see the same rules they are judged on.
              const e = job.eligibility || {};
              const rows = []; // { key, label, value } or { key, label, chips, chipClass }
              const chipRow = (key, label, items, chipClass) => {
                const list = (items || []).filter((item) => item && String(item.name || item).trim());
                if (list.length) rows.push({ key, label, chips: list.map((item) => item.name || item), chipClass });
              };
              if (e.tenthGrade?.required) {
                rows.push({ key: 'tenth', label: '10th Grade', value: e.tenthGrade.minPercentage ? `${e.tenthGrade.minPercentage}% or above` : 'Required' });
              }
              if (e.twelfthGrade?.required) {
                rows.push({ key: 'twelfth', label: '12th Grade', value: e.twelfthGrade.minPercentage ? `${e.twelfthGrade.minPercentage}% or above` : 'Required' });
              }
              if (e.higherEducation?.required) {
                const degrees = (e.higherEducation.acceptedDegrees || []).filter((d) => String(d || '').trim());
                const anyDegree = !degrees.length || degrees.some((d) => d.trim().toLowerCase() === 'any graduate');
                if (anyDegree) rows.push({ key: 'higherEd', label: 'Higher Education', value: 'Any graduate degree' });
                else chipRow('higherEd', 'Higher Education (accepted degrees)', degrees, 'bg-indigo-100 text-indigo-800');
              }
              chipRow('schools', 'Schools', e.schools, 'bg-blue-100 text-blue-800');
              chipRow('campuses', 'Campuses', e.campuses, 'bg-green-100 text-green-800');
              if (e.minModule) rows.push({ key: 'module', label: 'Minimum Module', value: e.minModule });
              if (e.minCgpa) rows.push({ key: 'cgpa', label: 'Minimum CGPA', value: e.minCgpa });
              if (e.femaleOnly) rows.push({ key: 'gender', label: 'Gender Requirement', value: 'Female Only', valueClass: 'text-pink-600' });
              const attendance = e.minGharAttendance || e.minAttendance;
              if (attendance) rows.push({ key: 'attendance', label: 'Min Attendance', value: `${attendance}%` });
              if (e.minMonthsAtNavgurukul) rows.push({ key: 'months', label: 'Min Time at NG', value: `${e.minMonthsAtNavgurukul} months` });
              chipRow('houses', 'Houses', e.houses, 'bg-amber-100 text-amber-800');
              if (e.homestate) rows.push({ key: 'homestate', label: 'Home State', value: e.homestate });
              if (e.hometown) rows.push({ key: 'hometown', label: 'Hometown (district)', value: e.hometown });
              chipRow('gharStatus', 'Student Status', e.requiredGharStatuses, 'bg-gray-100 text-gray-800');
              if (e.minReadTheoryLevel) rows.push({ key: 'readTheory', label: 'Min ReadTheory Level', value: e.minReadTheoryLevel });
              if (e.minAtCoderRating) rows.push({ key: 'atCoder', label: 'Min AtCoder Rating', value: e.minAtCoderRating });
              chipRow(
                'council',
                'Council Post (approved)',
                (e.councilPosts || []).filter((cp) => cp?.post).map((cp) => (Number(cp.minMonths) > 0 ? `${cp.post} (${cp.minMonths}+ months)` : cp.post)),
                'bg-purple-100 text-purple-800'
              );
              if (e.englishWriting) rows.push({ key: 'writing', label: 'English Writing', value: `${e.englishWriting} or higher` });
              if (e.englishSpeaking) rows.push({ key: 'speaking', label: 'English Speaking', value: `${e.englishSpeaking} or higher` });
              const readiness = e.readinessRequirement && e.readinessRequirement !== 'no' ? e.readinessRequirement : null;

              return (
                <div className="space-y-3 text-sm">
                  {rows.map((row) => (row.chips ? (
                    <div key={row.key}>
                      <span className="text-gray-500 block mb-1">{row.label}</span>
                      <div className="flex flex-wrap gap-1">
                        {row.chips.map((chip, i) => (
                          <span key={i} className={`${row.chipClass} px-2 py-1 rounded text-xs`}>
                            {chip}
                          </span>
                        ))}
                      </div>
                    </div>
                  ) : (
                    <div key={row.key} className="flex justify-between gap-3">
                      <span className="text-gray-500">{row.label}</span>
                      <span className={`font-medium text-right ${row.valueClass || ''}`}>{row.value}</span>
                    </div>
                  )))}
                  {readiness && (
                    <div className="flex justify-between items-center mt-2 pt-2 border-t border-gray-100">
                      <span className="text-gray-500">NG Job Readiness</span>
                      <span className={`px-2 py-0.5 rounded text-xs font-semibold ${
                        readiness === 'yes' ? 'bg-indigo-100 text-indigo-800' : 'bg-blue-100 text-blue-800'
                      }`}>
                        {readiness === 'yes' ? 'Job Ready (100%)' : 'In Progress (30%+)'}
                      </span>
                    </div>
                  )}
                  {rows.length === 0 && !readiness && (
                    <p className="text-green-600 font-medium">Open for all students</p>
                  )}
                </div>
              );
            })()}
          </div>

          {/* Company Info */}
          <div className="card">
            <h2 className="text-lg font-semibold mb-4">About Company</h2>
            <div className="flex items-center gap-3 mb-3">
              <div className="w-12 h-12 bg-gray-100 rounded-lg flex items-center justify-center">
                <Building className="w-6 h-6 text-gray-400" />
              </div>
              <div>
                <p className="font-medium">{job.company?.name}</p>
                {job.company?.website && (
                  <a
                    href={job.company.website}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="text-sm text-primary-600 hover:underline flex items-center gap-1"
                  >
                    <Globe className="w-3 h-3" />
                    Website
                  </a>
                )}
              </div>
            </div>
            {job.company?.description && (
              <p className="text-sm text-gray-600">{job.company.description}</p>
            )}
          </div>
        </div>
      </div>

      {/* Apply Modal */}
      {/* Phones: keep Apply / Show Interest reachable while reading the job */}
      {user?.role === 'student' && <StickyApplyBar targetRef={applyActionRef} />}

      {showApplyModal && (
        <div className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-50 overflow-y-auto">
          <div className="bg-white rounded-lg p-6 max-w-lg w-full mx-4 my-8 animate-fadeIn max-h-[90vh] overflow-y-auto">
            <h3 className="text-lg font-semibold mb-4">Apply for {job.title}</h3>
            <p className="text-gray-600 mb-4">
              Your profile and resume will be shared with the recruiter.
            </p>

            {/* Custom Requirements - Yes/No Questions */}
            {renderCustomRequirements()}

            {/* Resume Selection */}
            <div className="mb-4">
              <label className="block text-sm font-bold text-gray-700 mb-2">
                Select Resume for Application
              </label>
              {resumes.length > 0 ? (
                <div className="space-y-2 max-h-40 overflow-y-auto p-2 border border-gray-200 rounded-lg bg-gray-50">
                  {resumes.map((r) => (
                    <label
                      key={r._id}
                      className={`flex items-start gap-3 p-2.5 rounded-lg border cursor-pointer transition-all ${
                        selectedResume === r.resume
                          ? 'border-primary-500 bg-primary-50/50'
                          : 'border-gray-200 bg-white hover:bg-gray-50'
                      }`}
                    >
                      <input
                        type="radio"
                        name="application-resume"
                        value={r.resume}
                        checked={selectedResume === r.resume}
                        onChange={() => setSelectedResume(r.resume)}
                        className="w-4 h-4 mt-1 text-primary-600 focus:ring-primary-500 cursor-pointer flex-shrink-0"
                      />
                      <div className="flex-1 min-w-0">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <p className="text-xs font-bold text-gray-900 truncate max-w-[200px]">
                            {r.fileName || 'Resume'}
                          </p>
                          {r.isPrimary && (
                            <span className="bg-primary-100 text-primary-800 text-xs font-semibold px-1.5 py-0.5 rounded border border-primary-200">
                              Primary
                            </span>
                          )}
                          <a
                            href={resolveResumeUrl(r.resume)}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="text-[10px] text-primary-600 hover:underline font-semibold ml-auto"
                            onClick={(e) => e.stopPropagation()}
                          >
                            View
                          </a>
                        </div>
                        <p className="text-[10px] text-gray-400 font-medium">
                          Uploaded on {formatDisplayDate(r.uploadedAt)}
                        </p>
                      </div>
                    </label>
                  ))}
                </div>
              ) : selectedResume ? (
                <div className="p-3 border border-gray-200 rounded-lg bg-gray-50 flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <FileText className="w-4 h-4 text-gray-400" />
                    <div>
                      <p className="text-xs font-bold text-gray-900">Current Resume</p>
                      <p className="text-[10px] text-gray-400 font-medium">Legacy Profile Resume</p>
                    </div>
                  </div>
                  <a
                    href={resolveResumeUrl(selectedResume)}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="text-xs text-primary-600 hover:underline font-bold"
                  >
                    View
                  </a>
                </div>
              ) : (
                <div className="p-3 text-center border border-dashed border-gray-300 rounded-lg bg-gray-50">
                  <p className="text-xs text-red-500 font-semibold animate-pulse">
                    No resumes found in your profile. You must upload a resume before applying.
                  </p>
                  <Link
                    to="/student/profile"
                    className="text-xs text-primary-600 hover:underline font-bold mt-1 inline-block"
                  >
                    Go to Profile to upload a resume
                  </Link>
                </div>
              )}
            </div>

            <div className="mb-4">
              <label className="block text-sm font-medium text-gray-700 mb-1">
                Cover Letter (Optional)
              </label>
              <textarea
                rows={4}
                value={coverLetter}
                onChange={(e) => setCoverLetter(e.target.value)}
                placeholder="Tell us why you're a good fit for this role..."
              />
            </div>
            <div className="flex justify-end gap-3">
              <button
                onClick={() => setShowApplyModal(false)}
                className="btn btn-secondary"
                disabled={applying}
              >
                Cancel
              </button>
              <button
                onClick={handleApply}
                className="btn btn-primary"
                disabled={applying || !selectedResume || hasMissingMandatory()}
              >
                {applying ? 'Submitting...' : 'Submit Application'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Interest Request Modal */}
      {showInterestModal && (
        <div className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-50 overflow-y-auto">
          <div className="bg-white rounded-lg p-6 max-w-2xl w-full mx-4 my-8 animate-fadeIn">
            <div className="flex items-center gap-3 mb-4">
              <div className="w-10 h-10 bg-orange-100 rounded-full flex items-center justify-center">
                <Heart className="w-5 h-5 text-orange-600" />
              </div>
              <div>
                <h3 className="text-lg font-semibold">Show Interest in {job.title}</h3>
                <p className="text-sm text-gray-500">Your match score is below 60%. Request Campus PoC approval to apply.</p>
              </div>
            </div>

            {/* Match Gap Summary */}
            {matchDetails && (
              <div className="mb-4 p-4 bg-yellow-50 border border-yellow-200 rounded-lg">
                <h4 className="font-medium text-yellow-800 mb-2">What you're missing:</h4>
                <ul className="space-y-1 text-sm text-yellow-700">
                  {matchDetails.breakdown?.skills?.details?.filter(s => !s.meets).map((skill, i) => (
                    <li key={i} className="flex items-center gap-2">
                      <XCircle className="w-4 h-4" />
                      {skill.skillName}: Need {skill.requiredLevelLabel}, you have {skill.studentLevelLabel}
                    </li>
                  ))}
                  {Object.entries(matchDetails.breakdown?.eligibility?.details || {})
                    .filter(([_, d]) => d.required && !d.meets)
                    .map(([key, detail]) => (
                      <li key={key} className="flex items-center gap-2">
                        <XCircle className="w-4 h-4" />
                        {detail.message}
                      </li>
                    ))
                  }
                </ul>
              </div>
            )}

            {/* Resume Selection */}
            <div className="mb-4">
              <label className="block text-sm font-bold text-gray-700 mb-2">
                Select Resume for Interest Request
              </label>
              {resumes.length > 0 ? (
                <div className="space-y-2 max-h-40 overflow-y-auto p-2 border border-gray-200 rounded-lg bg-gray-50">
                  {resumes.map((r) => (
                    <label
                      key={r._id}
                      className={`flex items-start gap-3 p-2.5 rounded-lg border cursor-pointer transition-all ${
                        selectedResume === r.resume
                          ? 'border-primary-500 bg-primary-50/50'
                          : 'border-gray-200 bg-white hover:bg-gray-50'
                      }`}
                    >
                      <input
                        type="radio"
                        name="interest-resume"
                        value={r.resume}
                        checked={selectedResume === r.resume}
                        onChange={() => setSelectedResume(r.resume)}
                        className="w-4 h-4 mt-1 text-primary-600 focus:ring-primary-500 cursor-pointer flex-shrink-0"
                      />
                      <div className="flex-1 min-w-0">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <p className="text-xs font-bold text-gray-900 truncate max-w-[200px]">
                            {r.fileName || 'Resume'}
                          </p>
                          {r.isPrimary && (
                            <span className="bg-primary-100 text-primary-800 text-xs font-semibold px-1.5 py-0.5 rounded border border-primary-200">
                              Primary
                            </span>
                          )}
                          <a
                            href={resolveResumeUrl(r.resume)}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="text-[10px] text-primary-600 hover:underline font-semibold ml-auto"
                            onClick={(e) => e.stopPropagation()}
                          >
                            View
                          </a>
                        </div>
                        <p className="text-[10px] text-gray-400 font-medium">
                          Uploaded on {formatDisplayDate(r.uploadedAt)}
                        </p>
                      </div>
                    </label>
                  ))}
                </div>
              ) : selectedResume ? (
                <div className="p-3 border border-gray-200 rounded-lg bg-gray-50 flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <FileText className="w-4 h-4 text-gray-400" />
                    <div>
                      <p className="text-xs font-bold text-gray-900">Current Resume</p>
                      <p className="text-[10px] text-gray-400 font-medium">Legacy Profile Resume</p>
                    </div>
                  </div>
                  <a
                    href={resolveResumeUrl(selectedResume)}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="text-xs text-primary-600 hover:underline font-bold"
                  >
                    View
                  </a>
                </div>
              ) : (
                <div className="p-3 text-center border border-dashed border-gray-300 rounded-lg bg-gray-50">
                  <p className="text-xs text-red-500 font-semibold animate-pulse">
                    No resumes found in your profile. You must upload a resume before showing interest.
                  </p>
                  <Link
                    to="/student/profile"
                    className="text-xs text-primary-600 hover:underline font-bold mt-1 inline-block"
                  >
                    Go to Profile to upload a resume
                  </Link>
                </div>
              )}
            </div>

            {renderCustomRequirements()}

            <div className="space-y-4">
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">
                  Why do you want to apply for this role? *
                  <span className="text-gray-400 font-normal"> (min 50 characters)</span>
                </label>
                <textarea
                  rows={4}
                  value={interestForm.reason}
                  onChange={(e) => setInterestForm({ ...interestForm, reason: e.target.value })}
                  placeholder="Explain why you're interested in this role despite not meeting all requirements. What unique skills or experiences do you bring?"
                  className={interestForm.reason.length > 0 && interestForm.reason.length < 50 ? 'border-red-300' : ''}
                />
                <p className="text-xs text-gray-500 mt-1">
                  {interestForm.reason.length}/50 characters minimum
                </p>
              </div>

              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">
                  How do you plan to address the gaps? (Optional)
                </label>
                <textarea
                  rows={3}
                  value={interestForm.improvementPlan}
                  onChange={(e) => setInterestForm({ ...interestForm, improvementPlan: e.target.value })}
                  placeholder="E.g., Currently learning React through a course, will complete DSA practice within 2 weeks..."
                />
              </div>
            </div>

            <div className="flex justify-end gap-3 mt-6">
              <button
                onClick={() => setShowInterestModal(false)}
                className="btn btn-secondary"
                disabled={submittingInterest}
              >
                Cancel
              </button>
              <button
                onClick={handleSubmitInterest}
                className="btn bg-orange-500 hover:bg-orange-600 text-white flex items-center gap-2"
                disabled={submittingInterest || interestForm.reason.length < 50 || !selectedResume || hasMissingMandatory()}
              >
                {submittingInterest ? (
                  <>
                    <LoadingSpinner size="sm" />
                    Submitting...
                  </>
                ) : (
                  <>
                    <Heart className="w-4 h-4" />
                    Submit Interest Request
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
      )}
      {/* Modal for Eligible Students (POC View) */}
      <Modal
        isOpen={eligibleStudentsModal.open}
        onClose={() => setEligibleStudentsModal(prev => ({ ...prev, open: false }))}
        title={`Job Candidates for ${job.title}`}
        size="2xl"
        headerActions={
          eligibleStudentsModal.activeTab === 'eligible' && (
            <button
              onClick={handleNotifyEligible}
              disabled={notifying || eligibleStudentsModal.loading || eligibleStudentsModal.notApplied === 0}
              className={`flex items-center gap-2 px-4 py-2 rounded-xl text-sm font-bold transition-all shadow-sm ${
                notifying 
                  ? 'bg-gray-100 text-gray-400' 
                  : 'bg-primary-600 text-white hover:bg-primary-700 active:scale-95'
              }`}
            >
              <Bell className={`w-4 h-4 ${notifying ? 'animate-bounce' : ''}`} />
              {notifying ? 'Sending...' : 'Notify All Eligible'}
            </button>
          )
        }
      >
        <div className="space-y-4">
          {/* Tab Selector */}
          <div className="flex border-b border-gray-100 mb-6 gap-2">
            <button
              onClick={() => setEligibleStudentsModal(prev => ({ ...prev, activeTab: 'eligible' }))}
              className={`pb-3 px-4 font-bold text-sm border-b-2 transition-all relative ${
                eligibleStudentsModal.activeTab === 'eligible'
                  ? 'border-primary-600 text-primary-600'
                  : 'border-transparent text-gray-400 hover:text-gray-600'
              }`}
            >
              <span>Eligible (Not Applied)</span>
              <span className={`ml-1.5 px-1.5 py-0.5 rounded-full text-xs font-bold ${
                eligibleStudentsModal.activeTab === 'eligible' ? 'bg-primary-100 text-primary-800' : 'bg-gray-100 text-gray-500'
              }`}>
                {eligibleStudentsModal.students.filter(s => !s.hasApplied).length}
              </span>
            </button>
            <button
              onClick={() => setEligibleStudentsModal(prev => ({ ...prev, activeTab: 'applied' }))}
              className={`pb-3 px-4 font-bold text-sm border-b-2 transition-all relative ${
                eligibleStudentsModal.activeTab === 'applied'
                  ? 'border-primary-600 text-primary-600'
                  : 'border-transparent text-gray-400 hover:text-gray-600'
              }`}
            >
              <span>Applied</span>
              <span className={`ml-1.5 px-1.5 py-0.5 rounded-full text-xs font-bold ${
                eligibleStudentsModal.activeTab === 'applied' ? 'bg-blue-100 text-blue-800' : 'bg-gray-100 text-gray-500'
              }`}>
                {eligibleStudentsModal.appliedStudents.length}
              </span>
            </button>
            <button
              onClick={() => setEligibleStudentsModal(prev => ({ ...prev, activeTab: 'selected' }))}
              className={`pb-3 px-4 font-bold text-sm border-b-2 transition-all relative ${
                eligibleStudentsModal.activeTab === 'selected'
                  ? 'border-primary-600 text-primary-600'
                  : 'border-transparent text-gray-400 hover:text-gray-600'
              }`}
            >
              <span>Selected</span>
              <span className={`ml-1.5 px-1.5 py-0.5 rounded-full text-xs font-bold ${
                eligibleStudentsModal.activeTab === 'selected' ? 'bg-green-100 text-green-800' : 'bg-gray-100 text-gray-500'
              }`}>
                {eligibleStudentsModal.appliedStudents.filter(app => app.status === 'selected').length}
              </span>
            </button>
          </div>

          <div className="flex gap-6 mb-4 px-1">
            <div className="text-center">
              <p className="text-2xl font-bold text-indigo-600">{eligibleStudentsModal.total ?? 0}</p>
              <p className="text-xs text-gray-400 font-semibold">Total Eligible</p>
            </div>
            <div className="text-center">
              <p className="text-2xl font-bold text-green-600">{eligibleStudentsModal.applied ?? 0}</p>
              <p className="text-xs text-gray-400 font-semibold">Applied</p>
            </div>
            <div className="text-center">
              <p className="text-2xl font-bold text-orange-600">{eligibleStudentsModal.notApplied ?? 0}</p>
              <p className="text-xs text-gray-400 font-semibold">Not Applied</p>
            </div>
          </div>
          
          {eligibleStudentsModal.loading ? (
            <div className="flex justify-center p-8">
              <LoadingSpinner />
            </div>
          ) : (
            <>
              {eligibleStudentsModal.activeTab === 'eligible' && (
                <>
                  {eligibleStudentsModal.students.filter(s => !s.hasApplied).length > 0 ? (
                    <div className="overflow-hidden rounded-xl border border-gray-100 shadow-sm bg-white">
                      <table className="w-full table-fixed text-left">
                        <thead className="bg-gray-50 text-gray-500 text-xs font-semibold border-b">
                          <tr>
                            <th className="px-3 py-3 w-[40%]">Student</th>
                            <th className="px-3 py-3 w-[34%]">Skills</th>
                            <th className="px-3 py-3 text-center w-[16%]">Eligibility</th>
                            <th className="px-3 py-3 text-right w-[10%]">Action</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-gray-50">
                          {eligibleStudentsModal.students.filter(s => !s.hasApplied).map((student) => (
                            <tr key={student._id} className="hover:bg-gray-50 transition-colors group">
                              <td className="px-3 py-3 align-top">
                                <div className="flex items-center gap-2 min-w-0">
                                  <div className="w-7 h-7 rounded-full bg-primary-50 text-primary-700 flex items-center justify-center font-bold text-[10px] shrink-0">
                                    {student.firstName?.[0]}{student.lastName?.[0]}
                                  </div>
                                  <div className="min-w-0">
                                    <p className="font-bold text-gray-900 text-xs leading-tight truncate">{student.firstName} {student.lastName}</p>
                                    <p className="text-[10px] text-gray-500 font-medium truncate">{student.email}</p>
                                  </div>
                                </div>
                              </td>
                              <td className="px-3 py-3 align-top">
                                <div className="flex flex-wrap gap-1 max-w-full">
                                  {student.studentProfile?.technicalSkills?.slice(0, 2).map((s, i) => (
                                     <span key={i} className="px-1.5 py-0.5 bg-gray-100 rounded text-[9px] font-bold text-gray-600 truncate max-w-full">{s.skillName}</span>
                                  ))}
                                  {student.studentProfile?.technicalSkills?.length > 2 && <span className="text-[10px] text-gray-400">+{student.studentProfile.technicalSkills.length - 2}</span>}
                                </div>
                              </td>
                              <td className="px-3 py-3 text-center align-top">
                                <div className={`inline-flex items-center px-1.5 py-0.5 rounded-lg text-[9px] font-black whitespace-nowrap ${
                                  student.skillMatch === 100 ? 'bg-green-50 text-green-700' :
                                  student.skillMatch >= 50 ? 'bg-yellow-50 text-yellow-700' :
                                  'bg-orange-50 text-orange-700'
                                }`}>
                                  {student.skillMatch ?? 100}% MATCH
                                </div>
                              </td>
                              <td className="px-3 py-3 text-right align-top">
                                <Link 
                                  to={`/campus-poc/students/${student._id}`}
                                  className="p-1 text-gray-400 hover:text-primary-600 transition-colors inline-block"
                                >
                                  <Eye className="w-3.5 h-3.5" />
                                </Link>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  ) : (
                    <div className="text-center py-12 text-gray-500">
                       <AlertCircle className="w-12 h-12 mx-auto mb-3 opacity-20" />
                       <p className="font-bold">No eligible students found on your campus.</p>
                       <p className="text-sm">Either no students match the criteria or all have already applied.</p>
                    </div>
                  )}
                </>
              )}

              {eligibleStudentsModal.activeTab === 'applied' && (
                <>
                  {eligibleStudentsModal.appliedStudents.length > 0 ? (
                    <div className="overflow-hidden rounded-xl border border-gray-100 shadow-sm bg-white">
                      <table className="w-full table-fixed text-left">
                        <thead className="bg-gray-50 text-gray-500 text-xs font-semibold border-b">
                          <tr>
                            <th className="px-3 py-3 w-[34%]">Student</th>
                            <th className="px-3 py-3 w-[18%]">Applied</th>
                            <th className="px-3 py-3 text-center w-[20%]">Status</th>
                            <th className="px-3 py-3 text-right w-[14%]">Resume</th>
                            <th className="px-3 py-3 text-right w-[14%]">Action</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-gray-50">
                          {eligibleStudentsModal.appliedStudents.map((app) => {
                            const student = app.student || {};
                            return (
                              <tr key={app._id} className="hover:bg-gray-50 transition-colors group">
                                <td className="px-3 py-3 align-top">
                                  <div className="flex items-center gap-2 min-w-0">
                                    <div className="w-7 h-7 rounded-full bg-blue-50 text-blue-700 flex items-center justify-center font-bold text-[10px] shrink-0">
                                      {student.firstName?.[0]}{student.lastName?.[0]}
                                    </div>
                                    <div className="min-w-0">
                                      <p className="font-bold text-gray-900 text-xs leading-tight truncate">{student.firstName} {student.lastName}</p>
                                      <p className="text-[10px] text-gray-500 font-medium truncate">{student.email}</p>
                                    </div>
                                  </div>
                                </td>
                                  <td className="px-3 py-3 text-xs text-gray-600 whitespace-nowrap align-top">
                                  {formatDisplayDate(app.createdAt)}
                                </td>
                                  <td className="px-3 py-3 text-center align-top">
                                  <StatusBadge status={app.status} />
                                </td>
                                  <td className="px-3 py-3 text-right align-top">
                                  {app.resume ? (
                                    <a
                                      href={app.resume.startsWith('http') ? app.resume : `${import.meta.env.VITE_API_URL?.replace('/api', '')}${app.resume}`}
                                      target="_blank"
                                      rel="noopener noreferrer"
                                        className="p-1 text-primary-600 hover:text-primary-800 transition-colors inline-block"
                                      title="View Resume"
                                    >
                                        <FileText className="w-3.5 h-3.5" />
                                    </a>
                                  ) : (
                                    <span className="text-xs text-gray-400 font-bold">No Resume</span>
                                  )}
                                </td>
                                  <td className="px-3 py-3 text-right align-top">
                                  <Link 
                                    to={`/campus-poc/students/${student._id}`}
                                      className="p-1 text-gray-400 hover:text-primary-600 transition-colors inline-block"
                                    title="View Profile"
                                  >
                                      <Eye className="w-3.5 h-3.5" />
                                  </Link>
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  ) : (
                    <div className="text-center py-12 text-gray-500">
                       <AlertCircle className="w-12 h-12 mx-auto mb-3 opacity-20" />
                       <p className="font-bold">No applications yet.</p>
                       <p className="text-sm">No students have applied for this job yet.</p>
                    </div>
                  )}
                </>
              )}

              {eligibleStudentsModal.activeTab === 'selected' && (
                <>
                  {eligibleStudentsModal.appliedStudents.filter(app => app.status === 'selected').length > 0 ? (
                    <div className="overflow-hidden rounded-xl border border-gray-100 shadow-sm bg-white">
                      <table className="w-full table-fixed text-left">
                        <thead className="bg-gray-50 text-gray-500 text-xs font-semibold border-b">
                          <tr>
                            <th className="px-3 py-3 w-[34%]">Student</th>
                            <th className="px-3 py-3 w-[18%]">Applied</th>
                            <th className="px-3 py-3 text-center w-[20%]">Status</th>
                            <th className="px-3 py-3 text-right w-[14%]">Resume</th>
                            <th className="px-3 py-3 text-right w-[14%]">Action</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-gray-50">
                          {eligibleStudentsModal.appliedStudents.filter(app => app.status === 'selected').map((app) => {
                            const student = app.student || {};
                            return (
                              <tr key={app._id} className="hover:bg-gray-50 transition-colors group">
                                <td className="px-3 py-3 align-top">
                                  <div className="flex items-center gap-2 min-w-0">
                                    <div className="w-7 h-7 rounded-full bg-green-50 text-green-700 flex items-center justify-center font-bold text-[10px] shrink-0">
                                      {student.firstName?.[0]}{student.lastName?.[0]}
                                    </div>
                                    <div className="min-w-0">
                                      <p className="font-bold text-gray-900 text-xs leading-tight truncate">{student.firstName} {student.lastName}</p>
                                      <p className="text-[10px] text-gray-500 font-medium truncate">{student.email}</p>
                                    </div>
                                  </div>
                                </td>
                                  <td className="px-3 py-3 text-xs text-gray-600 whitespace-nowrap align-top">
                                  {formatDisplayDate(app.createdAt)}
                                </td>
                                  <td className="px-3 py-3 text-center align-top">
                                  <StatusBadge status={app.status} />
                                </td>
                                  <td className="px-3 py-3 text-right align-top">
                                  {app.resume ? (
                                    <a
                                      href={app.resume.startsWith('http') ? app.resume : `${import.meta.env.VITE_API_URL?.replace('/api', '')}${app.resume}`}
                                      target="_blank"
                                      rel="noopener noreferrer"
                                        className="p-1 text-primary-600 hover:text-primary-800 transition-colors inline-block"
                                      title="View Resume"
                                    >
                                        <FileText className="w-3.5 h-3.5" />
                                    </a>
                                  ) : (
                                    <span className="text-xs text-gray-400 font-bold">No Resume</span>
                                  )}
                                </td>
                                  <td className="px-3 py-3 text-right align-top">
                                  <Link 
                                    to={`/campus-poc/students/${student._id}`}
                                      className="p-1 text-gray-400 hover:text-primary-600 transition-colors inline-block"
                                    title="View Profile"
                                  >
                                      <Eye className="w-3.5 h-3.5" />
                                  </Link>
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  ) : (
                    <div className="text-center py-12 text-gray-500">
                       <AlertCircle className="w-12 h-12 mx-auto mb-3 opacity-20" />
                       <p className="font-bold">No students selected yet.</p>
                       <p className="text-sm">No student's application has been marked as selected yet.</p>
                    </div>
                  )}
                </>
              )}
            </>
          )}
        </div>
      </Modal>
    </div>
  );

  if (!user) {
    return (
      <div className="min-h-screen bg-gray-50 flex flex-col">
        <header className="bg-white border-b border-gray-100 py-4 px-6 mb-8 flex items-center justify-between shadow-sm">
          <div className="flex items-center gap-3 animate-in fade-in slide-in-from-left duration-700">
            <img 
              src="/ng-logo-horizontal.avif" 
              alt="NavGurukul Logo" 
              className="h-8 w-auto object-contain"
              onError={(e) => {
                e.target.style.display = 'none';
              }}
            />
            <span className="text-gray-300 font-medium font-sans">|</span>
            <span className="font-bold text-gray-800 text-sm tracking-wide font-sans">Placement Portal</span>
          </div>
          <button
            onClick={loginRedirect}
            className="btn btn-primary text-xs shadow-lg shadow-primary-100 hover:translate-y-[-1px] transition-all px-4 py-2 font-bold "
          >
            Sign In
          </button>
        </header>
        <div className="max-w-4xl mx-auto w-full px-4 pb-12 flex-1">
          {renderContent()}
        </div>
      </div>
    );
  }

  return renderContent();
};

export default JobDetails;
