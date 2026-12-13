import { useState, useEffect } from 'react';
import { NavLink, useLocation } from 'react-router-dom';
import { useAuth } from '../../context/AuthContext';
import { questionAPI, userAPI, jobAPI, jobReadinessAPI } from '../../services/api';
import {
  Home, User, Briefcase, FileText, Users, CheckSquare, BarChart3, Settings,
  X, ClipboardCheck, Target, ExternalLink, Heart, Key, MessageCircle,
  Image as ImageIcon, Globe, Search, ShieldCheck, ShieldAlert, Database, Sparkles
} from 'lucide-react';

const Sidebar = ({ isOpen, onClose, onForumCountChange }) => {
  const { user } = useAuth();
  const location = useLocation();
  const [forumUnreadCount, setForumUnreadCount] = useState(0);
  const [pendingProfilesCount, setPendingProfilesCount] = useState(0);
  const [pendingSkillsCount, setPendingSkillsCount] = useState(0);
  const [pendingInterestCount, setPendingInterestCount] = useState(0);
  const [pendingReadinessCount, setPendingReadinessCount] = useState(0);
  const [eligibleJobsCount, setEligibleJobsCount] = useState(0);

  useEffect(() => {
    if (user?.role === 'coordinator') {
      fetchUnreadCount();
    }
    onForumCountChange?.(0);
    if (user?.role === 'campus_poc') {
      fetchPoCCounts();
    }
    if (user?.role === 'student') {
      fetchStudentCounts();
    }
  }, [user]);

  const fetchStudentCounts = async () => {
    try {
      const readinessRes = await jobReadinessAPI.getMyStatus().catch(() => ({ data: null }));

      const config = readinessRes?.data?.config || [];
      const criteriaStatus = readinessRes?.data?.readiness?.criteriaStatus || [];
      const total = config.length;
      const submitted = criteriaStatus.filter(cs => cs.status === 'completed' || cs.status === 'verified').length;
      const pending = Math.max(0, total - submitted);
      setPendingReadinessCount(pending);

    } catch (error) {
      console.error('Error fetching student counts:', error);
    }
  };

  const fetchUnreadCount = async () => {
    try {
      const [questionRes, interestRes] = await Promise.all([
        questionAPI.getQuestions(),
        jobAPI.getAllInterestRequests({ status: 'pending', page: 1, limit: 1 })
      ]);
      const count = questionRes.data.filter(q => !q.answer).length;
      setForumUnreadCount(count);
      onForumCountChange?.(count);
      setPendingInterestCount(interestRes.data?.total || interestRes.data?.counts?.pending || 0);
    } catch (error) {
      console.error('Error fetching forum unread count:', error);
    }
  };

  const fetchPoCCounts = async () => {
    try {
      const [profilesRes, skillsRes, interestRes] = await Promise.all([
        userAPI.getPendingProfiles(),
        userAPI.getPendingSkills(),
        jobAPI.getAllInterestRequests({ status: 'pending', page: 1, limit: 1 })
      ]);
      setPendingProfilesCount(profilesRes.data?.data?.length || profilesRes.data?.total || 0);
      setPendingSkillsCount(skillsRes.data?.length || 0);
      setPendingInterestCount(interestRes.data?.total || interestRes.data?.counts?.pending || 0);
    } catch (error) {
      console.error('Error fetching PoC counts:', error);
    }
  };

  const getNavItems = () => {
    switch (user?.role) {
      case 'student':
        return [
            { path: '/student', icon: Home, label: 'Dashboard', exact: true },
            { path: '/student/profile', icon: User, label: 'My Profile' },
            { path: '/student/jobs', icon: Briefcase, label: 'Job Listings', badge: eligibleJobsCount },
            { path: '/student/applications', icon: FileText, label: 'My Applications', applicationView: 'dashboard' },
            { path: '/student/post-placement-dashboard', icon: ClipboardCheck, label: 'Post-Placement', relatedPaths: ['/student/daily-tracker-history', '/student/post-placement'] },
            { path: '/student/job-readiness', icon: Target, label: 'Job Readiness', badge: pendingReadinessCount },
            { path: '/student/applications?view=personal', icon: ExternalLink, label: 'Self Applications', applicationView: 'personal' },
            { path: '/student/ats-checker', icon: Sparkles, label: 'Resume & Cover Letter' },
            { path: '/scam-detector', icon: ShieldCheck, label: 'Scam Detector (Beta)' },
            { path: '/scam-reports', icon: Database, label: 'Scam Reports' }
          ];
      case 'campus_poc':
        return [
          { path: '/campus-poc', icon: Home, label: 'Dashboard', exact: true },
          { path: '/campus-poc/students', icon: Users, label: 'Students' },
          { path: '/campus-poc/profile-approvals', icon: ClipboardCheck, label: 'Profile Approvals', badge: pendingProfilesCount },
          { path: '/campus-poc/skills', icon: CheckSquare, label: 'Skill Management', badge: pendingSkillsCount },
          { path: '/campus-poc/profile-options', icon: Settings, label: 'Profile Options' },
          { path: '/campus-poc/job-readiness', icon: Target, label: 'Job Readiness' },
          { path: '/campus-poc/self-applications', icon: ExternalLink, label: 'Self Applications' },
          { path: '/campus-poc/interest-requests', icon: Heart, label: 'Interest Requests', badge: pendingInterestCount },
          { path: '/campus-poc/pipeline', icon: BarChart3, label: 'Talent Pipeline' },
          { path: '/campus-poc/stagnation', icon: ShieldAlert, label: 'Stagnation & Bottlenecks' },
          { path: '/campus-poc/post-placement', icon: ShieldCheck, label: 'Post-Placement Tracking' },
          { path: '/campus-poc/post-placement-monitoring', icon: ClipboardCheck, label: 'Post-Placement Monitoring' },
          { path: '/scam-detector', icon: ShieldCheck, label: 'Scam Detector (Beta)' },
          { path: '/scam-reports', icon: Database, label: 'Scam Reports' }
        ];
      case 'coordinator':
        return [
          { path: '/coordinator', icon: Home, label: 'Dashboard', exact: true },
          { path: '/coordinator/jobs', icon: Briefcase, label: 'Job Management' },
          { path: '/coordinator/applications', icon: FileText, label: 'Applications' },
          { path: '/coordinator/student-export', icon: Users, label: 'Student Export' },
          { path: '/coordinator/interest-requests', icon: Heart, label: 'Interest Requests', badge: pendingInterestCount },
          { path: '/coordinator/forum', icon: MessageCircle, label: 'Q&A Forum', badge: forumUnreadCount },
          { path: '/coordinator/skills', icon: Settings, label: 'Skill Categories' },
          { path: '/coordinator/profile-options', icon: Settings, label: 'Profile Options' },
          { path: '/coordinator/job-readiness', icon: Target, label: 'Job Readiness' },
          { path: '/coordinator/pipeline', icon: BarChart3, label: 'Talent Pipeline' },
          { path: '/coordinator/stagnation', icon: ShieldAlert, label: 'Stagnation & Bottlenecks' },
          { path: '/coordinator/post-placement-monitoring', icon: ClipboardCheck, label: 'Post-Placement Monitoring' },
          { path: '/scam-detector', icon: ShieldCheck, label: 'Scam Detector (Beta)' },
          { path: '/scam-reports', icon: Database, label: 'Scam Reports' },
          { path: '/coordinator/settings', icon: Key, label: 'Settings' }
        ];
      case 'manager':
        return [
          { path: '/manager', icon: Home, label: 'Dashboard', exact: true },
          { path: '/manager/media', icon: ImageIcon, label: 'Media Assets' },
          { path: '/manager/partners', icon: Globe, label: 'Hiring Partners' },
          { path: '/manager/leads', icon: MessageCircle, label: 'Recruitment Leads' },
          { path: '/manager/reports', icon: BarChart3, label: 'Reports & Export' },
          { path: '/manager/post-placement', icon: ShieldCheck, label: 'Post-Placement Tracking' },
          { path: '/manager/post-placement-monitoring', icon: ClipboardCheck, label: 'Post-Placement Monitoring' },
          { path: '/manager/settings', icon: Settings, label: 'Platform Settings' },
          { path: '/manager/profile-options', icon: Settings, label: 'Profile Options' },
          { path: '/manager/job-readiness', icon: Target, label: 'Job Readiness' },
          { path: '/manager/pipeline', icon: BarChart3, label: 'Talent Pipeline' },
          { path: '/manager/stagnation', icon: ShieldAlert, label: 'Stagnation & Bottlenecks' },
          { path: '/scam-detector', icon: ShieldCheck, label: 'Scam Detector (Beta)' },
          { path: '/scam-reports', icon: Database, label: 'Scam Reports' },
          {path: '/manager/communication', icon: MessageCircle, label: 'Communication'},
          { path: '/manager/users', icon: Users, label: 'User Management' },
          { path: '/manager/ghar', icon: Database, label: 'Ghar System' }
        ];
      default:
        return [];
    }
  };

  const navItems = getNavItems();

  const getRoleLabel = () => {
    const labels = {
      student: 'Student',
      campus_poc: 'Campus POC',
      coordinator: 'Coordinator',
      manager: 'Manager'
    };
    return labels[user?.role] || 'User';
  };

  return (
    <aside className={`
      fixed inset-y-0 left-0 z-50 w-64 bg-white shadow-lg transform transition-transform duration-300 ease-in-out
      flex flex-col
      ${isOpen ? 'translate-x-0' : '-translate-x-full'}
      md:translate-x-0
    `}>
      {/* Header */}
      <div className="flex items-center justify-between h-20 short:h-14 px-4 border-b shrink-0">
        <div className="flex flex-col items-center gap-1 flex-1">
          <img
            src="/ng-logo-horizontal.avif"
            alt="NavGurukul"
            className="h-8 short:h-6 w-auto object-contain"
            onError={(e) => e.target.style.display = 'none'}
          />
          <div className="text-center">
            <h1 className="font-bold text-gray-900 text-xs leading-tight">Placement Dashboard</h1>
          </div>
        </div>
        <button
          onClick={onClose}
          className="md:hidden p-2 rounded-lg hover:bg-gray-100"
        >
          <X className="w-5 h-5" />
        </button>
      </div>

      {/* User info */}
      <div className="p-4 border-b shrink-0 short:hidden">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-full bg-primary-100 flex items-center justify-center">
            <span className="text-primary-700 font-semibold">
              {user?.firstName?.[0]}{user?.lastName?.[0]}
            </span>
          </div>
          <div>
            <p className="font-medium text-gray-900">
              {user?.firstName} {user?.lastName}
            </p>
            <p className="text-xs text-gray-500">{getRoleLabel()}</p>
          </div>
        </div>
      </div>

      {/* Navigation */}
      <nav className="flex-1 min-h-0 overflow-y-auto overscroll-contain p-4 short:p-2 space-y-1 short:space-y-0.5">
        {navItems.map((item) => {
          const Icon = item.icon;
          const isPersonalApplicationsView = location.pathname === '/student/applications' &&
            new URLSearchParams(location.search).get('view') === 'personal';
          const isActive = item.applicationView
            ? item.applicationView === 'personal'
              ? isPersonalApplicationsView
              : location.pathname.startsWith('/student/applications') && !isPersonalApplicationsView
            : item.exact
              ? location.pathname === item.path
              : location.pathname.startsWith(item.path) || item.relatedPaths?.some((path) => location.pathname.startsWith(path));

          return (
            <NavLink
              key={item.path}
              to={item.path}
              onClick={onClose}
              className={`
                flex items-center justify-between px-3 py-2.5 short:py-1.5 rounded-lg transition-colors
                ${isActive
                  ? 'bg-primary-50 text-primary-700'
                  : 'text-gray-600 hover:bg-gray-100'
                }
              `}
            >
              <div className="flex items-center gap-3">
                <Icon className="w-5 h-5 short:w-4 short:h-4 shrink-0" />
                <span className="font-medium short:text-sm">{item.label}</span>
              </div>
              {item.badge > 0 && (
                <span className="bg-red-500 text-white text-xs font-bold px-2 py-0.5 rounded-full">
                  {item.badge}
                </span>
              )}
            </NavLink>
          );
        })}
      </nav>

      {/* Footer */}
      <div className="shrink-0 p-4 short:p-2 border-t tiny:hidden">
        <p className="text-xs text-gray-400 text-center">
          © 2026 Placement Dashboard
        </p>
      </div>
    </aside>
  );
};

export default Sidebar;
