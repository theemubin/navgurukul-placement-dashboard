import { useState, useEffect } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { applicationAPI } from '../../services/api';
import { Alert, Pagination, ConfirmModal } from '../../components/common/UIComponents';
import { FileText, XCircle, Building, CheckCircle, Clock, MessageCircle } from 'lucide-react';
import toast from 'react-hot-toast';
import PortalApplicationsKanban from './PortalApplicationsKanban';
import StudentSelfApplications from './SelfApplications';
import { formatDisplayDate } from '../../utils/dateFormat';
import { getApplicationStatusInfo, isPocDecision } from '../../utils/applicationStatus';

const VALID_FILTERS = ['all', 'applied', 'interested', 'shortlisted', 'in_progress', 'selected', 'rejected', 'withdrawn'];
const VIEWS = ['dashboard', 'personal'];

const StudentApplications = () => {
  const [applications, setApplications] = useState([]);
  const [loading, setLoading] = useState(true);
  const [pagination, setPagination] = useState({ current: 1, pages: 1, total: 0 });
  const [selectedApp, setSelectedApp] = useState(null);
  const [showDetails, setShowDetails] = useState(false);
  const [showWithdrawModal, setShowWithdrawModal] = useState(false);
  const [withdrawingId, setWithdrawingId] = useState(null);
  const [activeView, setActiveView] = useState('dashboard');
  const [loadErrors, setLoadErrors] = useState({ applications: '', counts: '' });
  const [activeFilter, setActiveFilter] = useState('all');
  const [counts, setCounts] = useState({
    total: 0,
    applied: 0,
    interested: 0,
    shortlisted: 0,
    in_progress: 0,
    selected: 0,
    rejected: 0,
    withdrawn: 0
  });
  const location = useLocation();
  const navigate = useNavigate();

  const searchParams = new URLSearchParams(location.search);
  const selfAppId = searchParams.get('selfAppId');

  useEffect(() => {
    const params = new URLSearchParams(location.search);
    const viewParam = params.get('view');
    const isPersonal = viewParam === 'personal';
    setActiveView(isPersonal ? 'personal' : 'dashboard');

    // appId refers to a portal application; never look it up from the personal board.
    const appId = params.get('appId');
    if (appId && !isPersonal) {
      viewDetails(appId);
    }

    if (!isPersonal) {
      const filterParam = params.get('filter');
      setActiveFilter(VALID_FILTERS.includes(filterParam) ? filterParam : 'all');
    }
  }, [location.search]);

  const changeView = (view) => {
    setActiveView(view);
    const search = view === 'personal'
      ? '?view=personal'
      : activeFilter !== 'all'
        ? `?filter=${activeFilter}`
        : '';
    navigate(`${location.pathname}${search}`, { replace: true });
  };

  const changeFilter = (filter) => {
    setActiveFilter(filter);
    setPagination((prev) => ({ ...prev, current: 1 }));
    navigate(`${location.pathname}${filter !== 'all' ? `?filter=${filter}` : ''}`, { replace: true });
  };

  const handleTabKeyDown = (event) => {
    if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
    event.preventDefault();
    const currentIndex = VIEWS.indexOf(activeView);
    const nextIndex = event.key === 'Home'
      ? 0
      : event.key === 'End'
        ? VIEWS.length - 1
        : (currentIndex + (event.key === 'ArrowRight' ? 1 : -1) + VIEWS.length) % VIEWS.length;
    changeView(VIEWS[nextIndex]);
    document.getElementById(`applications-tab-${VIEWS[nextIndex]}`)?.focus();
  };

  // The portal list and counts are only needed on the Dashboard Jobs tab.
  useEffect(() => {
    if (activeView !== 'dashboard') return;
    fetchApplications();
  }, [pagination.current, activeFilter, activeView]);

  useEffect(() => {
    if (activeView !== 'dashboard') return;
    fetchCounts();
  }, [activeView]);

  const fetchCounts = async () => {
    try {
      const response = await applicationAPI.getApplications({ summary: 'counts' });
      const allApps = response.data.counts || {};
      setCounts({
        total: allApps.total || 0,
        applied: allApps.applied || 0,
        interested: allApps.interested || 0,
        shortlisted: allApps.shortlisted || 0,
        in_progress: allApps.in_progress || 0,
        selected: allApps.selected || 0,
        rejected: allApps.rejected || 0,
        withdrawn: allApps.withdrawn || 0
      });
      setLoadErrors((current) => ({ ...current, counts: '' }));
    } catch (error) {
      console.error('Error fetching application counts:', error);
      setLoadErrors((current) => ({
        ...current,
        counts: error.response?.data?.message || 'Unable to load application counts.'
      }));
    }
  };

  const fetchApplications = async () => {
    setLoading(true);
    try {
      const params = {
        page: pagination.current,
        limit: 200,
        summary: 'lite'
      };
      if (activeFilter !== 'all') {
        if (activeFilter === 'in_progress') {
          params.status = 'in_progress,interviewing,application_stage';
        } else if (activeFilter === 'shortlisted') {
          // Include hr_shortlisting as it maps to the student-facing 'Shortlisted' stage
          params.status = 'shortlisted,hr_shortlisting';
        } else {
          params.status = activeFilter;
        }
      }
      const response = await applicationAPI.getApplications(params);
      setApplications(response.data.applications);
      setPagination(response.data.pagination);
      setLoadErrors((current) => ({ ...current, applications: '' }));
    } catch (error) {
      console.error('Error fetching applications:', error);
      setLoadErrors((current) => ({
        ...current,
        applications: error.response?.data?.message || 'Unable to load your applications.'
      }));
    } finally {
      setLoading(false);
    }
  };

  const handleWithdraw = async () => {
    if (!withdrawingId) return;

    try {
      await applicationAPI.withdraw(withdrawingId);
      toast.success('Application withdrawn successfully');
      setShowWithdrawModal(false);
      setWithdrawingId(null);
      fetchApplications();
      fetchCounts();
    } catch (error) {
      toast.error(error.response?.data?.message || 'Error withdrawing application');
    }
  };

  const viewDetails = async (appId) => {
    try {
      const response = await applicationAPI.getApplication(appId);
      setSelectedApp(response.data);
      setShowDetails(true);
    } catch (error) {
      toast.error('Error loading application details');
    }
  };

  // Second argument kept for existing callers; every date shows as dd-mm-yyyy.
  const formatDate = (date) => formatDisplayDate(date, 'N/A');

  return (
    <div className="space-y-6 animate-fadeIn">
      {/* Header */}
      <div>
        <h1 className="text-2xl font-bold text-gray-900">My Applications</h1>
        <p className="text-gray-600">Track placement applications and jobs you applied to independently.</p>
      </div>

      <div className="grid w-full max-w-[420px] grid-cols-2 rounded-lg bg-gray-100 p-1" role="tablist" aria-label="Application types" onKeyDown={handleTabKeyDown}>
        <button
          type="button"
          role="tab"
          id="applications-tab-dashboard"
          aria-controls="applications-panel"
          tabIndex={activeView === 'dashboard' ? 0 : -1}
          aria-selected={activeView === 'dashboard'}
          onClick={() => changeView('dashboard')}
          className={`rounded-md px-2 py-2 text-xs font-bold transition-all sm:px-3 sm:text-sm ${
            activeView === 'dashboard' ? 'bg-white text-primary-700 shadow-sm' : 'text-gray-500 hover:text-gray-800'
          }`}
        >
          Dashboard Jobs
        </button>
        <button
          type="button"
          role="tab"
          id="applications-tab-personal"
          aria-controls="applications-panel"
          tabIndex={activeView === 'personal' ? 0 : -1}
          aria-selected={activeView === 'personal'}
          onClick={() => changeView('personal')}
          className={`rounded-md px-2 py-2 text-xs font-bold transition-all sm:px-3 sm:text-sm ${
            activeView === 'personal' ? 'bg-white text-primary-700 shadow-sm' : 'text-gray-500 hover:text-gray-800'
          }`}
        >
          Personal Applications
        </button>
      </div>

      <div id="applications-panel" role="tabpanel" aria-labelledby={`applications-tab-${activeView}`} className="space-y-6">
      {activeView === 'dashboard' ? (
        <>
      {(loadErrors.applications || loadErrors.counts) && (
        <Alert
          type="error"
          className="mb-4"
          onClose={() => setLoadErrors({ applications: '', counts: '' })}
        >
          {[loadErrors.applications, loadErrors.counts].filter(Boolean).join(' ')}
        </Alert>
      )}
      {/* Quick status counts - Gen Z Pills */}
      <div className="flex flex-wrap gap-4 items-center">
        {/* All Applicants button */}
        <button
          type="button"
          aria-pressed={activeFilter === 'all'}
          onClick={() => changeFilter('all')}
          className={`flex items-center gap-2 px-4 py-1.5 rounded-full text-xs font-bold ring-1 transition-all hover:scale-105 active:scale-95 ${
            activeFilter === 'all'
              ? 'bg-gray-800 text-white ring-gray-800'
              : 'bg-gray-100 text-gray-700 ring-gray-200 hover:bg-gray-200'
          }`}
        >
          All Applications
          <span className={`px-2 py-0.5 rounded-full text-[10px] shadow-sm transition-colors ${
            activeFilter === 'all' ? 'bg-white text-gray-900' : 'bg-white text-gray-700'
          }`}>
            {counts.total || 0}
          </span>
        </button>

        {[
          { label: 'Applied', count: 'applied', activeStyle: 'bg-blue-600 text-white ring-blue-600', inactiveStyle: 'bg-blue-50 text-blue-600 ring-blue-100 hover:bg-blue-100' },
          { label: 'Interest Pending', count: 'interested', activeStyle: 'bg-pink-600 text-white ring-pink-600', inactiveStyle: 'bg-pink-50 text-pink-600 ring-pink-100 hover:bg-pink-100' },
          { label: 'Shortlisted', count: 'shortlisted', activeStyle: 'bg-purple-600 text-white ring-purple-600', inactiveStyle: 'bg-purple-50 text-purple-600 ring-purple-100 hover:bg-purple-100' },
          { label: 'In Process', count: 'in_progress', activeStyle: 'bg-yellow-600 text-white ring-yellow-600', inactiveStyle: 'bg-yellow-50 text-yellow-600 ring-yellow-100 hover:bg-yellow-100' },
          { label: 'Selected', count: 'selected', activeStyle: 'bg-green-600 text-white ring-green-600', inactiveStyle: 'bg-green-50 text-green-600 ring-green-100 hover:bg-green-100' },
          { label: 'Rejected', count: 'rejected', activeStyle: 'bg-red-600 text-white ring-red-600', inactiveStyle: 'bg-red-50 text-red-600 ring-red-100 hover:bg-red-100' },
          { label: 'Withdrawn', count: 'withdrawn', activeStyle: 'bg-gray-600 text-white ring-gray-600', inactiveStyle: 'bg-gray-50 text-gray-600 ring-gray-200 hover:bg-gray-100' },
        ].map((pill) => {
          const isActive = activeFilter === pill.count;
          return (
            <button
              key={pill.label}
              type="button"
              aria-pressed={isActive}
              onClick={() => changeFilter(isActive ? 'all' : pill.count)}
              className={`flex items-center gap-2 px-4 py-1.5 rounded-full text-xs font-bold ring-1 transition-all hover:scale-105 active:scale-95 ${
                isActive ? pill.activeStyle : pill.inactiveStyle
              }`}
            >
              {pill.label}
              <span className={`px-2 py-0.5 rounded-full text-[10px] shadow-sm transition-colors ${
                isActive ? 'bg-white text-gray-900' : 'bg-white text-gray-700'
              }`}>
                {counts[pill.count] || 0}
              </span>
            </button>
          );
        })}
        {activeFilter !== 'all' && (
          <button
            type="button"
            onClick={() => changeFilter('all')}
            className="text-xs text-gray-500 hover:text-gray-700 underline font-semibold ml-2"
          >
            Clear Filter
          </button>
        )}
      </div>



      {loading ? (
        <div className="flex gap-3 overflow-hidden">
          {[...Array(4)].map((_, index) => (
            <div key={index} className="w-[240px] shrink-0 animate-pulse overflow-hidden rounded-xl border border-gray-100 bg-white">
              <div className="h-10 bg-gray-200" />
              <div className="space-y-3 p-3">
                <div className="h-24 rounded-lg bg-gray-100" />
                <div className="h-24 rounded-lg bg-gray-100" />
              </div>
            </div>
          ))}
        </div>
      ) : (
        <>
          {counts.total === 0 && !loadErrors.counts ? (
            <div className="flex flex-col gap-3 rounded-xl border border-dashed border-gray-200 bg-white p-5 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <h2 className="font-bold text-gray-900">No applications yet</h2>
                <p className="text-sm text-gray-500">Browse available jobs to start your application journey.</p>
              </div>
              <Link to="/student/jobs" className="btn btn-primary shrink-0">
                Browse Jobs
              </Link>
            </div>
          ) : (
          <PortalApplicationsKanban
            applications={applications}
            stageFilter={activeFilter}
            onViewDetails={viewDetails}
            onWithdraw={(applicationId) => {
              setWithdrawingId(applicationId);
              setShowWithdrawModal(true);
            }}
            formatDate={formatDate}
          />
          )}
          {pagination.pages > 1 && (
            <Pagination
              current={pagination.current}
              total={pagination.pages}
              onPageChange={(page) => setPagination((current) => ({ ...current, current: page }))}
            />
          )}
        </>
      )}
        </>
      ) : (
        <StudentSelfApplications highlightId={selfAppId} />
      )}
      </div>

      {/* Application Details Side Drawer */}
      <div className={`fixed inset-0 z-50 transition-opacity duration-300 ${showDetails ? 'opacity-100' : 'opacity-0 pointer-events-none'}`}>
        <div className="absolute inset-0 bg-gray-900/40 backdrop-blur-sm" onClick={() => setShowDetails(false)} />
        <div className={`absolute right-0 top-0 bottom-0 w-full max-w-md bg-white shadow-2xl transform transition-transform duration-300 flex flex-col ${showDetails ? 'translate-x-0' : 'translate-x-full'}`}>
          <div className="p-6 border-b flex items-center justify-between bg-gray-50">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 bg-white rounded-xl border flex items-center justify-center">
                <Building className="w-5 h-5 text-gray-400" />
              </div>
              <div>
                <h3 className="font-bold text-gray-900">{selectedApp?.job?.title}</h3>
                <p className="text-xs text-gray-500">{selectedApp?.job?.company?.name}</p>
              </div>
            </div>
            <button onClick={() => setShowDetails(false)} className="p-2 hover:bg-gray-200 rounded-full text-gray-400"><XCircle className="w-6 h-6" /></button>
          </div>

          <div className="flex-1 overflow-y-auto p-6 space-y-8">
            {/* Status Hero */}
            <div className="text-center space-y-2 py-4">
              <div className="inline-block px-4 py-1.5 rounded-full bg-primary-100 text-primary-700 text-xs font-black uppercase tracking-widest mb-2">
                {getApplicationStatusInfo(selectedApp).label}
              </div>
              {selectedApp?.status === 'selected' ? (
                <h4 className="text-2xl font-black text-green-600">Congratulations! 🎉</h4>
              ) : selectedApp?.applicationType === 'interest' && selectedApp?.status === 'interested' ? (
                <h4 className="text-2xl font-black text-amber-600">Waiting for your Campus PoC</h4>
              ) : selectedApp?.status === 'rejected' ? (
                <h4 className="text-2xl font-black text-red-600">Not This Time</h4>
              ) : (
                <h4 className="text-2xl font-black text-gray-900">Application Active</h4>
              )}
            </div>

              {selectedApp?.statusComment && (
                <div className="bg-gray-50 border border-gray-100 rounded-lg p-3 mb-3">
                  <h4 className="text-sm font-semibold text-gray-700">{isPocDecision(selectedApp) ? 'Note from your Campus PoC' : 'Coordinator Note'}</h4>
                  <p className="text-sm text-gray-600 mt-1 italic">{selectedApp.statusComment}</p>
                </div>
              )}

            {/* Conversational Timeline */}
            <div className="space-y-6">
              <h5 className="text-[10px] font-bold text-gray-400 uppercase tracking-widest border-b pb-2">Application Journey</h5>

              <div className="space-y-6 relative">
                <div className="absolute left-4 top-2 bottom-2 w-0.5 bg-gray-100" />

                {/* Latest Message (Conversational Style) */}
                {selectedApp?.feedback && (
                  <div className="relative pl-10">
                    <div className="absolute left-0 w-8 h-8 rounded-full bg-primary-600 flex items-center justify-center z-10 shadow-lg shadow-primary-100">
                      <MessageCircle className="w-4 h-4 text-white" />
                    </div>
                    <div className="bg-primary-50 p-4 rounded-2xl rounded-tl-none border border-primary-100">
                      <div className="flex items-center justify-between mb-2">
                        <span className="text-[10px] font-bold text-primary-700 uppercase">{isPocDecision(selectedApp) ? 'Note from your Campus PoC' : 'Latest Note from Team'}</span>
                      </div>
                      <p className="text-sm text-gray-800 leading-relaxed italic font-medium">"{selectedApp.feedback}"</p>
                    </div>
                  </div>
                )}

                {/* Round Results */}
                {selectedApp?.roundResults?.slice().reverse().map((round, idx) => (
                  <div key={idx} className="relative pl-10">
                    <div className={`absolute left-0 w-8 h-8 rounded-full flex items-center justify-center z-10 border-2 bg-white ${round.status === 'passed' ? 'border-green-500 text-green-500' :
                      round.status === 'failed' ? 'border-red-500 text-red-500' : 'border-blue-500 text-blue-500'
                      }`}>
                      {round.status === 'passed' ? <CheckCircle className="w-4 h-4" /> :
                        round.status === 'failed' ? <XCircle className="w-4 h-4" /> : <Clock className="w-4 h-4" />}
                    </div>
                    <div className="bg-white border rounded-2xl p-4 shadow-sm hover:shadow-md transition-shadow">
                      <div className="flex items-center justify-between mb-1">
                        <span className="text-sm font-bold text-gray-900">{round.roundName || `Round ${round.round + 1}`}</span>
                        <span className={`text-[10px] font-bold uppercase tracking-tighter px-2 py-0.5 rounded-full ${round.status === 'passed' ? 'bg-green-100 text-green-700' :
                          round.status === 'failed' ? 'bg-red-100 text-red-700' : 'bg-blue-100 text-blue-700'
                          }`}>{round.status}</span>
                      </div>
                      {round.feedback && <p className="text-xs text-gray-500 mt-2 bg-gray-50 p-2 rounded-lg italic">"{round.feedback}"</p>}
                      {round.evaluatedAt && <p className="text-[10px] text-gray-400 mt-2">{formatDate(round.evaluatedAt)}</p>}
                    </div>
                  </div>
                ))}

                {/* Initial Application */}
                <div className="relative pl-10">
                  <div className="absolute left-0 w-8 h-8 rounded-full bg-gray-100 border-2 border-white flex items-center justify-center z-10">
                    <FileText className="w-4 h-4 text-gray-400" />
                  </div>
                  <div className="bg-gray-50 p-4 rounded-2xl">
                    <span className="text-sm font-bold text-gray-700">Application Submitted</span>
                    <p className="text-[10px] text-gray-400 mt-1">{selectedApp && formatDate(selectedApp.createdAt)}</p>
                  </div>
                </div>
              </div>
            </div>
          </div>

          <div className="p-6 border-t bg-gray-50">
            <button onClick={() => setShowDetails(false)} className="w-full btn btn-secondary py-3 rounded-xl font-bold">Close Drawer</button>
          </div>
        </div>
      </div>

      {/* Withdraw Confirmation Modal */}
      <ConfirmModal
        isOpen={showWithdrawModal}
        title="Withdraw Application"
        message="Are you sure you want to withdraw this application? This action cannot be undone."
        confirmText="Withdraw"
        onConfirm={handleWithdraw}
        onCancel={() => {
          setShowWithdrawModal(false);
          setWithdrawingId(null);
        }}
        danger
      />
    </div>
  );
};

export default StudentApplications;
