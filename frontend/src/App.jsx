import React from 'react';
import { Routes, Route, Navigate, useParams, useLocation, useNavigate } from 'react-router-dom';
import { useAuth } from './context/AuthContext';
import { SchoolsProvider } from './context/SchoolsContext';

const SlashRedirect = () => {
  const location = useLocation();
  const navigate = useNavigate();
  const cleanPath = location.pathname.replace(/\/+/g, '/');
  // If path changed, redirect to cleaned path preserving query params
  React.useEffect(() => {
    if (location.pathname !== cleanPath) {
      navigate(cleanPath + location.search, { replace: true });
    }
  }, [cleanPath, location.search, navigate, location.pathname]);
  return null;
};

// Layouts
import WhatsNew from './pages/common/WhatsNew';
import DashboardLayout from './layouts/DashboardLayout';

// Auth Pages
import Login from './pages/auth/Login';
import Register from './pages/auth/Register';
import AuthCallback from './pages/auth/AuthCallback';
import PendingApproval from './pages/auth/PendingApproval';
import AccountInactive from './pages/auth/AccountInactive';

// Public Pages

// Student Pages
import StudentDashboard from './pages/student/Dashboard';
import StudentProfile from './pages/student/Profile';
import StudentJobs from './pages/student/Jobs';
import StudentApplications from './pages/student/Applications';
import JobDetails from './pages/student/JobDetails';
import StudentJobReadiness from './pages/student/JobReadiness';
import AtsResumeChecker from './pages/student/AtsResumeChecker';
import PostPlacement from './pages/student/PostPlacement';
import StudentScamDetector from './pages/student/Scamdetector';
import ScamReportsRepository from './pages/student/ScamReportsRepository';
import ScamReportDetails from './pages/student/ScamReportDetails';
import ScamEducation from './pages/student/ScamEducation';

// Campus POC Pages
import POCDashboard from './pages/campus-poc/Dashboard';
import POCStudents from './pages/campus-poc/Students';
import POCSkillApprovals from './pages/campus-poc/SkillApprovals';
import POCStudentDetails from './pages/campus-poc/StudentDetails';
import POCProfileApprovals from './pages/campus-poc/ProfileApprovals';
import UnifiedJobReadiness from './pages/campus-poc/UnifiedJobReadiness';
import POCSelfApplicationsReview from './pages/campus-poc/SelfApplicationsReview';
import POCInterestRequestsReview from './pages/campus-poc/InterestRequestsReview';
import POCSkills from './pages/campus-poc/Skills';
import POCCouncilPosts from './pages/campus-poc/CouncilPosts';
import BottlenecksPage from './pages/common/BottlenecksPage';

// Coordinator Pages
import CoordinatorDashboard from './pages/coordinator/Dashboard';
import CoordinatorJobs from './pages/coordinator/Jobs';
import JobForm from './pages/coordinator/JobForm';
import CoordinatorApplications from './pages/coordinator/Applications';
import CoordinatorSkills from './pages/coordinator/Skills';
import CoordinatorInterestRequests from './pages/coordinator/InterestRequests';
import CoordinatorInterestRequestsForManager from './pages/coordinator/InterestRequests';
import CoordinatorForum from './pages/coordinator/Forum';
import PipelineAnalytics from './pages/coordinator/PipelineAnalytics';
import StudentExport from './pages/coordinator/StudentExport';
// Coordinator Settings sub-pages
import AIKeysSettings from './pages/coordinator/settings/AIKeys';
import DiscordSettings from './pages/coordinator/settings/Discord';
// Layout wrappers
import SkillsLayout from './layouts/SkillsLayout';
import SettingsLayout from './layouts/SettingsLayout';

// Manager Pages
import ManagerDashboard from './pages/manager/Dashboard';
import ManagerReports from './pages/manager/Reports';
import ManagerSettings from './pages/manager/Settings';
import UsersManager from './pages/manager/Users';
import MediaManagement from './pages/manager/MediaManagement';
import PartnerManagement from './pages/manager/PartnerManagement';
import LeadsManagement from './pages/manager/LeadsManagement';
import GharManagement from './pages/manager/GharManagement';
import ManagerCommunication from './pages/manager/Communication';
import ManagerPostPlacementTracking from './pages/manager/PostPlacementTracking';
import POCPostPlacementTracking from './pages/campus-poc/PostPlacementTracking';

// Common Pages
import Notifications from './pages/common/Notifications';
import PostPlacementMonitoring from './pages/common/PostPlacementMonitoring';
import NotFound from './pages/common/NotFound';

// Public Pages
import Portfolios from './pages/public/Portfolios';

// Loading component
const LoadingScreen = () => (
  <div className="min-h-screen flex items-center justify-center bg-gray-100">
    <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-primary-600"></div>
  </div>
);

// Protected Route wrapper (normalize role variants to avoid hyphen/underscore mismatches)
const ProtectedRoute = ({ children, allowedRoles }) => {
  const { user, loading } = useAuth();
  const location = useLocation();

  if (loading) return <LoadingScreen />;

  if (!user) {
    const persistedAuth = localStorage.getItem('token') || localStorage.getItem('user');
    if (persistedAuth) {
      return <LoadingScreen />;
    }
    // Normalize any duplicate slashes in the path
    const cleanPath = location.pathname.replace(/\/\/+/g, '/');
    const jobDetailMatch = cleanPath.match(/\/student\/jobs\/([a-f0-9]+)/i);
    if (jobDetailMatch) {
      const jobId = jobDetailMatch[1];
      sessionStorage.setItem('authRedirect', cleanPath);
      return <Navigate to={`/jobs/${jobId}`} replace />;
    }
    return <Navigate to="/login" state={{ from: location }} replace />;
  }

  if (allowedRoles) {
    const normalizedUserRole = user.role ? user.role.replace('-', '_') : '';
    const normalizedAllowed = allowedRoles.map(r => r.replace('-', '_'));
    if (!normalizedAllowed.includes(normalizedUserRole)) {
      return <Navigate to={`/${user.role.replace('_', '-')}`} replace />;
    }
  }

  return children;
};

// Public Route wrapper (redirects if authenticated) - normalize role to path
const PublicRoute = ({ children }) => {
  const { user, loading } = useAuth();

  if (loading) return <LoadingScreen />;

  if (user) {
    const redirectUrl = sessionStorage.getItem('authRedirect');
    if (redirectUrl) {
      sessionStorage.removeItem('authRedirect');
      return <Navigate to={redirectUrl} replace />;
    }
    const path = `/${user.role.replace('_', '-')}`;
    return <Navigate to={path} replace />;
  }

  return children;
};

// Older notifications linked to /applications/<id>, a page that does not exist. Send them to the right list.
const LegacyApplicationLink = () => {
  const { user, loading } = useAuth();
  if (loading) return <LoadingScreen />;
  if (!user) return <Navigate to="/login" replace />;
  const targets = {
    student: '/student/applications',
    coordinator: '/coordinator/applications',
    campus_poc: '/campus-poc',
    manager: '/manager'
  };
  return <Navigate to={targets[user.role] || '/'} replace />;
};

function App() {
  return (
    <SchoolsProvider>
    <Routes>
      {/* Universal ScamRadar routes (accessible to all authenticated users) */}
      <Route path="/scam-reports/:id" element={
        <ProtectedRoute allowedRoles={['student', 'campus_poc', 'coordinator', 'manager']}>
          <ScamReportDetails />
        </ProtectedRoute>
      } />
      <Route path="/scam-reports" element={
        <ProtectedRoute allowedRoles={['student', 'campus_poc', 'coordinator', 'manager']}>
          <ScamReportsRepository />
        </ProtectedRoute>
      } />
      <Route path="/scam-detector" element={
        <ProtectedRoute allowedRoles={['student', 'campus_poc', 'coordinator', 'manager']}>
          <StudentScamDetector />
        </ProtectedRoute>
      } />
      <Route path="/scam-education" element={
        <ProtectedRoute allowedRoles={['student', 'campus_poc', 'coordinator', 'manager']}>
          <ScamEducation />
        </ProtectedRoute>
      } />

      {/* Public Routes */}
      <Route path="/" element={<Navigate to="/portfolios" replace />} />
      <Route path="/portfolios" element={<Portfolios />} />
      <Route path="/jobs/:id" element={<JobDetails />} />
      <Route path="/applications/:id" element={<LegacyApplicationLink />} />
      <Route path="/login" element={<PublicRoute><Login /></PublicRoute>} />
      <Route path="/auth/login" element={<Navigate to="/login" replace />} />
      <Route path="/register" element={<PublicRoute><Register /></PublicRoute>} />
      <Route path="/auth/callback" element={<AuthCallback />} />
      <Route path="/auth/pending-approval" element={<PendingApproval />} />
      <Route path="/auth/account-inactive" element={<AccountInactive />} />
      {/* Old portfolio address: the public page lives at /portfolios */}
      <Route path="/students" element={<Navigate to="/portfolios" replace />} />

      {/* Student Routes */}
      <Route path="/student" element={
        <ProtectedRoute allowedRoles={['student']}>
          <DashboardLayout />
        </ProtectedRoute>
      }>
        <Route index element={<StudentDashboard />} />
        <Route path="profile" element={<StudentProfile />} />
        <Route path="jobs" element={<StudentJobs />} />
        <Route path="jobs/:id" element={<JobDetails />} />
        <Route path="applications" element={<StudentApplications />} />
        <Route path="job-readiness" element={<StudentJobReadiness />} />
        <Route path="self-applications/*" element={<Navigate to="/student/applications?view=personal" replace />} />
        <Route path="post-placement-dashboard" element={<PostPlacement />} />
        <Route path="daily-tracker-history" element={<PostPlacement />} />
        <Route path="post-placement" element={<PostPlacement />} />
        <Route path="ats-checker" element={<AtsResumeChecker />} />
        <Route path="notifications" element={<Notifications />} />
        <Route path="whats-new" element={<WhatsNew />} />

      </Route>

      {/* Campus POC Routes */}
      <Route path="/campus-poc" element={
        <ProtectedRoute allowedRoles={['campus_poc']}>
          <DashboardLayout />
        </ProtectedRoute>
      }>
        <Route index element={<POCDashboard />} />
        <Route path="students" element={<POCStudents />} />
        <Route path="students/:id" element={<POCStudentDetails />} />
        <Route path="profile-approvals" element={<POCProfileApprovals />} />
        <Route path="job-readiness" element={<UnifiedJobReadiness />} />
        <Route path="self-applications" element={<POCSelfApplicationsReview />} />
        <Route path="interest-requests" element={<POCInterestRequestsReview />} />
        <Route path="interest-requests/:requestId" element={<Navigate to="/campus-poc/interest-requests" replace />} />
        <Route path="skills" element={<POCSkills />} />
        <Route path="profile-options" element={<POCCouncilPosts />} />
        <Route path="council-posts" element={<POCCouncilPosts />} />
        <Route path="notifications" element={<Notifications />} />
        <Route path="whats-new" element={<WhatsNew />} />
        <Route path="jobs/:id" element={<JobDetails />} />
        <Route path="pipeline" element={<PipelineAnalytics />} />
        <Route path="stagnation" element={<BottlenecksPage />} />
        <Route path="post-placement-monitoring" element={<PostPlacementMonitoring />} />
        <Route path="post-placement" element={<POCPostPlacementTracking />} />
      </Route>

      {/* Coordinator Routes */}
      <Route path="/coordinator" element={
        <ProtectedRoute allowedRoles={['coordinator']}>
          <DashboardLayout />
        </ProtectedRoute>
      }>
        <Route index element={<CoordinatorDashboard />} />
        <Route path="jobs" element={<CoordinatorJobs />} />
        <Route path="jobs/new" element={<JobForm />} />
        <Route path="jobs/:id/edit" element={<JobForm />} />
        <Route path="applications" element={<CoordinatorApplications />} />
        <Route path="student-export" element={<StudentExport />} />
        {/* Nested Skills routes */}
        <Route path="skills" element={<SkillsLayout role="coordinator" />}>
          <Route index element={<CoordinatorSkills />} />
          <Route path="approvals" element={<POCSkillApprovals />} />
        </Route>
        <Route path="interest-requests" element={<CoordinatorInterestRequests />} />
        <Route path="forum" element={<CoordinatorForum />} />
        <Route path="profile-options" element={<POCCouncilPosts />} />
        {/* Nested Settings routes */}
        <Route path="settings" element={<SettingsLayout role="coordinator" />}>
          <Route index element={<AIKeysSettings />} />
          <Route path="discord" element={<DiscordSettings />} />
        </Route>
        <Route path="job-readiness" element={<UnifiedJobReadiness />} />
        <Route path="pipeline" element={<PipelineAnalytics />} />
        <Route path="stagnation" element={<BottlenecksPage />} />
        <Route path="students/:id" element={<POCStudentDetails />} />
        <Route path="notifications" element={<Notifications />} />
        <Route path="whats-new" element={<WhatsNew />} />
        <Route path="post-placement-monitoring" element={<PostPlacementMonitoring />} />
      </Route>

      {/* Manager Routes */}
      <Route path="/manager" element={
        <ProtectedRoute allowedRoles={['manager']}>
          <DashboardLayout />
        </ProtectedRoute>
      }>
        <Route index element={<ManagerDashboard />} />
        <Route path="reports" element={<ManagerReports />} />
        <Route path="media" element={<MediaManagement />} />
        <Route path="carousel" element={<Navigate to="/manager/media" replace />} />
        <Route path="login-backgrounds" element={<Navigate to="/manager/media" replace />} />
        <Route path="partners" element={<PartnerManagement />} />
        <Route path="leads" element={<LeadsManagement />} />
        <Route path="settings" element={<ManagerSettings />} />
        <Route path="profile-options" element={<POCCouncilPosts />} />
        <Route path="job-readiness" element={<UnifiedJobReadiness />} />
        <Route path="pipeline" element={<PipelineAnalytics />} />
        <Route path="stagnation" element={<BottlenecksPage />} />
        <Route path="communication" element={<ManagerCommunication />} />
        <Route path="post-placement" element={<ManagerPostPlacementTracking />} />
        <Route path="post-placement-monitoring" element={<PostPlacementMonitoring />} />
        <Route path="notifications" element={<Notifications />} />
        <Route path="whats-new" element={<WhatsNew />} />
        <Route path="interest-requests" element={<CoordinatorInterestRequestsForManager />} />
        <Route path="users" element={<UsersManager />} />
        <Route path="ghar" element={<GharManagement />} />
        <Route path="ghar-viewer" element={<Navigate to="/manager/ghar" replace />} />
      </Route>

  // Normalize double slashes in URLs
  <Route path="/*" element={<SlashRedirect />} />

    </Routes>
    </SchoolsProvider>
  );
}

export default App;
