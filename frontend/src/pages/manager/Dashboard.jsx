import { useState, useEffect } from 'react';
import { Link } from 'react-router-dom';
import { statsAPI, userAPI, campusAPI } from '../../services/api';
import api from '../../services/api';
import { StatsCard, LoadingSpinner } from '../../components/common/UIComponents';
import UserApprovals from '../../components/manager/UserApprovals';
import ManagerStudents from '../../components/manager/ManagerStudents';
import ManagerStaff from '../../components/manager/ManagerStaff';
import ReadinessDetailedModal from '../../components/manager/ReadinessDetailedModal';
import {
  Users, Briefcase, Building2, Award, TrendingUp,
  CheckCircle, Clock, BarChart3, PieChart, Download, UserCog,
  CheckSquare, MessageCircle, ExternalLink, Eye
} from 'lucide-react';
import { DollarSign } from 'lucide-react';
import toast from 'react-hot-toast';
import HistoricalCycleCharts from '../../components/common/HistoricalCycleCharts';
import CampusPlacementTrends from '../../components/common/CampusPlacementTrends';
import LongTermStudentsTrend from '../../components/common/LongTermStudentsTrend';
import GharSyncStatus from '../../components/common/GharSyncStatus';
import CommunicationDashboard from '../../components/manager/CommunicationDashboard';

import { formatDisplayDate } from '../../utils/dateFormat';
const Dashboard = () => {
  const [stats, setStats] = useState(null);
  const [coordinatorStats, setCoordinatorStats] = useState([]);
  const [loading, setLoading] = useState(true);
  const [dateRange, setDateRange] = useState('all');
  const [selectedCampus, setSelectedCampus] = useState('');
  const [campuses, setCampuses] = useState([]);
  const [activeTab, setActiveTab] = useState('approvals');
  const [pendingCount, setPendingCount] = useState(0);
  const [campusRows, setCampusRows] = useState([]);
  const [loadingCampusRows, setLoadingCampusRows] = useState(true);
  const [isReadinessModalOpen, setIsReadinessModalOpen] = useState(false);
  const [readinessData, setReadinessData] = useState([]);
  const [loadingReadiness, setLoadingReadiness] = useState(false);
  const schoolToAcronym = (school) => {
    if (!school) return 'Unknown';
    const trimmed = school.trim();
    const map = {
      'School of Programming': 'SoP',
      'School of Business': 'SoB',
      'School of Finance': 'SoF',
      'School of Education': 'SoE',
      'School of Second Chance': 'SoSC'
    };
    if (map[trimmed]) return map[trimmed];
    const lower = trimmed.toLowerCase();
    if (lower.startsWith('school of')) {
      const rest = trimmed.replace(/School of\s*/i, '');
      const initials = rest.split(/\s+/).map(w => w.charAt(0).toUpperCase()).join('');
      return `So${initials}`;
    }
    return trimmed.split(/\s+/).map(w => w.charAt(0).toUpperCase()).join('');
  };

  useEffect(() => {
    const fetchCampuses = async () => {
      try {
        const res = await campusAPI.getCampuses();
        setCampuses(res.data || []);
      } catch (err) {
        console.error('Error fetching campuses:', err);
      }
    };
    fetchCampuses();
  }, []);

  useEffect(() => {
    const loadDashboardData = async () => {
      try {
        await fetchStats();
        await fetchCoordinatorStats();
        await fetchPendingCount();
        await fetchCampusRows();
      } catch (err) {
        console.error('Error loading dashboard data:', err);
      }
    };
    loadDashboardData();
  }, [dateRange, selectedCampus]);

  const fetchCampusRows = async () => {
    setLoadingCampusRows(true);
    try {
      const [pocRes, campusStatsRes] = await Promise.all([
        userAPI.getUsers({ role: 'campus_poc', limit: 1000 }),
        statsAPI.getCampusStats({ range: dateRange, campusId: selectedCampus })
      ]);

      const pocs = pocRes.data.users || [];
      const campusStats = campusStatsRes.data || [];

      const rows = campusStats.map(cs => {
        const campusId = cs.campus.id || cs.campus._id || cs.campus;
        const assigned = pocs.filter(p => {
          if (!p) return false;
          const userCampusId = p.campus && (p.campus._id || p.campus) ? (p.campus._id || p.campus).toString() : null;
          if (userCampusId && userCampusId.toString() === campusId.toString()) return true;
          if (Array.isArray(p.managedCampuses) && p.managedCampuses.map(m => (m && (m._id || m)).toString()).includes(campusId.toString())) return true;
          return false;
        }).map(p => `${p.firstName} ${p.lastName}`);

        return {
          campusName: cs.campus.name,
          pocs: assigned,
          jobReadyCount: cs.jobReadyCount || 0,
          jobReadyBySchool: cs.jobReadyBySchool || [],
          totalActive: cs.students || 0
        };
      });

      setCampusRows(rows);
    } catch (err) {
      console.error('Error fetching campus rows:', err);
    } finally {
      setLoadingCampusRows(false);
    }
  };

  // Auto-refresh pending approvals count every 30s and listen for manual events
  useEffect(() => {
    const intervalId = setInterval(() => {
      fetchPendingCount();
    }, 30000);

    const onPendingChanged = () => fetchPendingCount();
    window.addEventListener('pending:changed', onPendingChanged);

    return () => {
      clearInterval(intervalId);
      window.removeEventListener('pending:changed', onPendingChanged);
    };
  }, []);

  const fetchPendingCount = async () => {
    try {
      const resp = await api.get('/auth/pending-approvals');
      setPendingCount(Array.isArray(resp.data) ? resp.data.length : 0);
    } catch (err) {
      console.error('Failed to fetch pending approvals count', err);
      setPendingCount(0);
    }
  };

  const fetchStats = async () => {
    try {
      setLoading(true);
      const response = await statsAPI.getDashboardStats({ range: dateRange, campus: selectedCampus });
      setStats(response.data);
    } catch (error) {
      toast.error('Error fetching statistics');
    } finally {
      setLoading(false);
    }
  };

  const fetchCoordinatorStats = async () => {
    try {
      const response = await statsAPI.getCoordinatorStats({ range: dateRange, campus: selectedCampus });
      setCoordinatorStats(response.data);
    } catch (error) {
      console.error('Error fetching coordinator stats:', error);
    }
  };

  const handleAllStudentsClick = async () => {
    setIsReadinessModalOpen(true);
    if (readinessData.length > 0) return; // Only fetch once or if empty

    try {
      setLoadingReadiness(true);
      const response = await api.get('/stats/manager/students-readiness');
      setReadinessData(response.data);
    } catch (error) {
      toast.error('Failed to load detailed readiness data');
    } finally {
      setLoadingReadiness(false);
    }
  };

  const exportData = (format) => {
    if (format === 'pdf') {
      window.print();
    } else if (format === 'excel' || format === 'csv') {
      window.open(`${import.meta.env.VITE_API_URL}/stats/export?type=placements&token=${localStorage.getItem('token')}`, '_blank');
    } else {
      toast.success(`Exporting data as ${format.toUpperCase()}...`);
    }
  };

  if (loading) {
    return (
      <div className="space-y-6 animate-pulse">
        {/* Header + Controls Skeleton */}
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div className="space-y-2">
            <div className="h-7 w-48 bg-gray-200 rounded-lg" />
            <div className="h-4 w-64 bg-gray-200 rounded-md" />
          </div>
          <div className="flex items-center gap-3">
            <div className="h-9 w-36 bg-gray-200 rounded-md" />
            <div className="h-9 w-32 bg-gray-200 rounded-md" />
            <div className="h-9 w-24 bg-gray-200 rounded-md" />
            <div className="h-9 w-24 bg-gray-200 rounded-md" />
          </div>
        </div>

        {/* Key Metrics – 5 cards */}
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-6">
          {[...Array(5)].map((_, i) => (
            <div key={i} className="card flex items-center gap-4">
              <div className="w-12 h-12 rounded-xl bg-gray-200 shrink-0" />
              <div className="space-y-2 flex-1">
                <div className="h-3 w-24 bg-gray-200 rounded-md" />
                <div className="h-7 w-16 bg-gray-200 rounded-md" />
              </div>
            </div>
          ))}
        </div>

        {/* Performance Metrics – 2 col */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          {[...Array(2)].map((_, i) => (
            <div key={i} className="card space-y-4">
              <div className="h-5 w-40 bg-gray-200 rounded-md" />
              <div className="h-12 w-28 bg-gray-200 rounded-lg" />
              <div className="h-4 w-full bg-gray-200 rounded-full" />
            </div>
          ))}
        </div>

        {/* Chart placeholders */}
        <div className="card h-48 flex items-center justify-center">
          <div className="w-2/3 h-full py-6 space-y-3">
            <div className="h-5 w-48 bg-gray-200 rounded-md" />
            <div className="h-32 w-full bg-gray-100 rounded-xl" />
          </div>
        </div>
        <div className="card h-40">
          <div className="h-5 w-44 bg-gray-200 rounded-md mb-4" />
          <div className="h-28 w-full bg-gray-100 rounded-xl" />
        </div>

        {/* Detailed Stats – 3 col */}
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          {[...Array(3)].map((_, i) => (
            <div key={i} className="card space-y-4">
              <div className="h-5 w-36 bg-gray-200 rounded-md" />
              {[...Array(6)].map((_, j) => (
                <div key={j} className="flex items-center gap-3">
                  <div className="w-3 h-3 rounded-full bg-gray-200" />
                  <div className="h-4 flex-1 bg-gray-200 rounded-md" />
                  <div className="h-4 w-8 bg-gray-200 rounded-md" />
                </div>
              ))}
            </div>
          ))}
        </div>

        {/* Coordinator Table Skeleton */}
        <div className="card space-y-4">
          <div className="h-5 w-52 bg-gray-200 rounded-md" />
          <div className="space-y-3">
            {[...Array(4)].map((_, i) => (
              <div key={i} className="grid grid-cols-4 gap-4 p-3 bg-gray-50 rounded-lg">
                <div className="h-4 bg-gray-200 rounded-md" />
                <div className="h-4 bg-gray-200 rounded-md" />
                <div className="h-4 bg-gray-200 rounded-md" />
                <div className="h-4 bg-gray-200 rounded-md" />
              </div>
            ))}
          </div>
        </div>

        {/* Tab panel Skeleton */}
        <div className="card space-y-4">
          <div className="flex gap-4 border-b border-gray-100 pb-3">
            {[...Array(4)].map((_, i) => (
              <div key={i} className="h-8 w-24 bg-gray-200 rounded-md" />
            ))}
          </div>
          {[...Array(3)].map((_, i) => (
            <div key={i} className="flex items-center justify-between p-4 bg-gray-50 rounded-lg">
              <div className="flex items-center gap-4">
                <div className="w-10 h-10 rounded-full bg-gray-200" />
                <div className="space-y-1.5">
                  <div className="h-4 w-32 bg-gray-200 rounded-md" />
                  <div className="h-3 w-24 bg-gray-200 rounded-md" />
                </div>
              </div>
              <div className="flex gap-2">
                <div className="h-8 w-20 bg-gray-200 rounded-md" />
                <div className="h-8 w-20 bg-gray-200 rounded-md" />
              </div>
            </div>
          ))}
        </div>
      </div>
    );
  }


  // Calculate derived metrics
  const placementRate = stats?.summary?.totalStudents > 0
    ? ((stats?.summary?.placedStudents || 0) / stats.summary.totalStudents * 100).toFixed(1)
    : 0;

  const applicationSuccessRate = stats?.summary?.totalApplications > 0
    ? ((stats?.summary?.selectedApplications || 0) / stats.summary.totalApplications * 100).toFixed(1)
    : 0;

  return (
    <div className="space-y-6 animate-fadeIn">
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-gray-900">Manager Dashboard</h1>
          <p className="text-gray-600">Overview of placement statistics and metrics</p>
        </div>
        <div className="flex items-center gap-3">
          <select
            value={selectedCampus}
            onChange={(e) => setSelectedCampus(e.target.value)}
            className="text-sm border-gray-300 rounded-md shadow-sm focus:border-primary-500 focus:ring-primary-500"
          >
            <option value="">All Campuses</option>
            {campuses.map(c => (
              <option key={c._id} value={c._id}>{c.name}</option>
            ))}
          </select>
          <select
            value={dateRange}
            onChange={(e) => setDateRange(e.target.value)}
            className="text-sm border-gray-300 rounded-md shadow-sm focus:border-primary-500 focus:ring-primary-500"
          >
            <option value="all">All Time</option>
            <option value="year">This Year</option>
            <option value="month">This Month</option>
            <option value="week">This Week</option>
          </select>
          <Link
            to="/portfolios"
            className="btn btn-secondary flex items-center gap-2"
            title="View student portfolios"
          >
            <Eye className="w-4 h-4" />
            Portfolios
          </Link>
          <div className="flex gap-2">
            <button
              onClick={() => exportData('pdf')}
              className="btn btn-secondary flex items-center gap-2"
            >
              <Download className="w-4 h-4" />
              PDF
            </button>
            <button
              onClick={() => exportData('excel')}
              className="btn btn-primary flex items-center gap-2"
            >
              <Download className="w-4 h-4" />
              Excel
            </button>
            <a
              href={(() => {
                const base = import.meta.env.VITE_API_URL || 'http://localhost:5001/api';
                // Strip trailing /api to get the backend root, then append /api-docs
                return base.replace(/\/api\/?$/, '') + '/api-docs';
              })()}
              target="_blank"
              rel="noopener noreferrer"
              className="btn btn-secondary flex items-center gap-2"
              title="Open API Documentation"
            >
              <ExternalLink className="w-4 h-4" />
              API Docs
            </a>
          </div>
        </div>
      </div>

      {/* Key Metrics */}
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-6">
        <StatsCard
          title="Total Students"
          value={stats?.summary?.totalStudents || 0}
          icon={Users}
          color="primary"
          trend={{ value: 12, isPositive: true }}
          onClick={handleAllStudentsClick}
        />
        <StatsCard
          title="Active Jobs"
          value={stats?.summary?.activeJobs || 0}
          icon={Briefcase}
          color="secondary"
        />
        <StatsCard
          title="Paid Projects"
          value={stats?.summary?.paidProjects || stats?.summary?.statusCounts?.['Paid Project'] || 0}
          icon={DollarSign}
          color="teal"
        />
        <StatsCard
          title="Total Applications"
          value={stats?.summary?.totalApplications || 0}
          icon={Clock}
          color="accent"
        />
        <StatsCard
          title="Placements"
          value={stats?.summary?.totalPlacements || 0}
          icon={Award}
          color="success"
          trend={{ value: 8, isPositive: true }}
        />
      </div>

      {/* Ghar Sync Status */}
      <GharSyncStatus />

      {/* Performance Metrics */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="card">
          <h2 className="text-lg font-semibold mb-4 flex items-center gap-2">
            <TrendingUp className="w-5 h-5 text-primary-600" />
            Placement Rate
          </h2>
          <div className="flex items-end gap-4">
            <div className="text-5xl font-bold text-primary-600">{placementRate}%</div>
            <div className="text-sm text-gray-500 mb-2">
              {stats?.summary?.placedStudents || 0} out of {stats?.summary?.totalStudents || 0} students placed
            </div>
          </div>
          <div className="mt-4 h-4 bg-gray-100 rounded-full overflow-hidden">
            <div
              className="h-full bg-gradient-to-r from-primary-500 to-primary-600 rounded-full transition-all duration-1000"
              style={{ width: `${placementRate}%` }}
            />
          </div>
        </div>

        <div className="card">
          <h2 className="text-lg font-semibold mb-4 flex items-center gap-2">
            <CheckCircle className="w-5 h-5 text-green-600" />
            Application Success Rate
          </h2>
          <div className="flex items-end gap-4">
            <div className="text-5xl font-bold text-green-600">{applicationSuccessRate}%</div>
            <div className="text-sm text-gray-500 mb-2">
              {stats?.summary?.selectedApplications || 0} selections from {stats?.summary?.totalApplications || 0} applications
            </div>
          </div>
          <div className="mt-4 h-4 bg-gray-100 rounded-full overflow-hidden">
            <div
              className="h-full bg-gradient-to-r from-green-500 to-green-600 rounded-full transition-all duration-1000"
              style={{ width: `${applicationSuccessRate}%` }}
            />
          </div>
        </div>
      </div>

      <HistoricalCycleCharts campusId={selectedCampus} />

      <CampusPlacementTrends />

      <LongTermStudentsTrend />

      {/* Detailed Stats */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Application Status Distribution */}
        <div className="card">
          <h2 className="text-lg font-semibold mb-4 flex items-center gap-2">
            <PieChart className="w-5 h-5 text-gray-600" />
            Application Status
          </h2>
          <div className="space-y-3">
            {[
              { label: 'Pending', value: stats?.pendingApplications || 0, color: 'bg-yellow-500' },
              { label: 'Under Review', value: stats?.underReviewApplications || 0, color: 'bg-blue-500' },
              { label: 'Shortlisted', value: stats?.shortlistedApplications || 0, color: 'bg-purple-500' },
              { label: 'Interviewing', value: stats?.interviewingApplications || 0, color: 'bg-orange-500' },
              { label: 'Selected', value: stats?.selectedApplications || 0, color: 'bg-green-500' },
              { label: 'Rejected', value: stats?.rejectedApplications || 0, color: 'bg-red-500' }
            ].map((item) => (
              <div key={item.label} className="flex items-center gap-3">
                <div className={`w-3 h-3 rounded-full ${item.color}`} />
                <span className="flex-1 text-sm text-gray-600">{item.label}</span>
                <span className="font-semibold">{item.value}</span>
              </div>
            ))}
          </div>
        </div>

        {/* Campus Statistics */}
        <div className="card">
          <h2 className="text-lg font-semibold mb-4 flex items-center gap-2">
            <Building2 className="w-5 h-5 text-gray-600" />
            Campus Overview
          </h2>
          <div className="space-y-4">
            {(stats?.campusStats || []).slice(0, 5).map((campus, index) => (
              <div key={index} className="flex items-center justify-between">
                <div>
                  <p className="font-medium text-gray-900">{campus.name}</p>
                  <p className="text-xs text-gray-500">{campus.students} students</p>
                </div>
                <div className="text-right">
                  <p className="font-semibold text-primary-600">{campus.placements}</p>
                  <p className="text-xs text-gray-500">placements</p>
                </div>
              </div>
            ))}
            {(!stats?.campusStats || stats.campusStats.length === 0) && (
              <p className="text-gray-500 text-center py-4">No campus data available</p>
            )}
          </div>
        </div>

        {/* Top Companies */}
        <div className="card">
          <h2 className="text-lg font-semibold mb-4 flex items-center gap-2">
            <Briefcase className="w-5 h-5 text-gray-600" />
            Top Recruiting Companies
          </h2>
          <div className="space-y-4">
            {(stats?.topCompanies || []).slice(0, 5).map((company, index) => (
              <div key={index} className="flex items-center gap-3">
                <div className="w-8 h-8 bg-gray-100 rounded-lg flex items-center justify-center text-sm font-bold text-gray-600">
                  {index + 1}
                </div>
                <div className="flex-1">
                  <p className="font-medium text-gray-900">{company.name}</p>
                  <p className="text-xs text-gray-500">{company.hires} hires</p>
                </div>
              </div>
            ))}
            {(!stats?.topCompanies || stats.topCompanies.length === 0) && (
              <p className="text-gray-500 text-center py-4">No company data available</p>
            )}
          </div>
        </div>
      </div>

      {/* Manager Tabs: Pending Approvals / Students */}
      <div className="card">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-3">
            <button 
              className={`px-4 py-2 rounded-xl text-xs font-black uppercase tracking-widest transition-all flex items-center gap-2 ${
                activeTab === 'approvals' ? 'bg-indigo-600 text-white shadow-lg shadow-indigo-100' : 'bg-gray-100 text-gray-500 hover:bg-gray-200'
              }`} 
              onClick={() => setActiveTab('approvals')}
            >
              <CheckSquare className="w-4 h-4" />
              Role Requests
              {pendingCount > 0 && (
                <span className={`ml-1 px-1.5 py-0.5 rounded-full text-[10px] font-black ${activeTab === 'approvals' ? 'bg-white text-indigo-600' : 'bg-indigo-600 text-white'}`}>
                  {pendingCount}
                </span>
              )}
            </button>
            <button 
              className={`px-4 py-2 rounded-xl text-xs font-black uppercase tracking-widest transition-all flex items-center gap-2 ${
                activeTab === 'students' ? 'bg-indigo-600 text-white shadow-lg shadow-indigo-100' : 'bg-gray-100 text-gray-500 hover:bg-gray-200'
              }`} 
              onClick={() => setActiveTab('students')}
            >
              <Users className="w-4 h-4" />
              Students
            </button>
            <button 
              className={`px-4 py-2 rounded-xl text-xs font-black uppercase tracking-widest transition-all flex items-center gap-2 ${
                activeTab === 'staff' ? 'bg-indigo-600 text-white shadow-lg shadow-indigo-100' : 'bg-gray-100 text-gray-500 hover:bg-gray-200'
              }`} 
              onClick={() => setActiveTab('staff')}
            >
              <UserCog className="w-4 h-4" />
              Coordinators
            </button>
          </div>
        </div>

        <div className="mt-4">
          {activeTab === 'approvals' && <UserApprovals />}
          {activeTab === 'staff' && (
            <div className="space-y-8">
              <ManagerStaff />

              <div className="pt-6 border-t">
                <h3 className="text-lg font-semibold mb-4 flex items-center gap-2">
                  <Building2 className="w-5 h-5 text-gray-600" />
                  Campus PoC Summary
                </h3>
                {loadingCampusRows ? (
                  <div className="py-4 flex items-center justify-center"><LoadingSpinner size="md" /></div>
                ) : (
                  <div className="overflow-x-auto bg-white rounded-lg border">
                    <table className="w-full text-left text-sm">
                      <thead className="bg-gray-50 border-b">
                        <tr className="text-xs text-gray-500 uppercase font-semibold">
                          <th className="px-6 py-3">Campus Name</th>
                          <th className="px-6 py-3">Assigned PoC(s)</th>
                          <th className="px-6 py-3">Job Ready (by School)</th>
                          <th className="px-6 py-3">Total Active</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y">
                        {campusRows.map((r, idx) => (
                          <tr key={idx} className="hover:bg-gray-50 transition-colors">
                            <td className="px-6 py-4 font-medium text-gray-900">{r.campusName}</td>
                            <td className="px-6 py-4">
                              <div className="flex flex-wrap gap-1">
                                {r.pocs.length > 0 ? r.pocs.map((poc, i) => (
                                  <span key={i} className="px-2 py-0.5 bg-teal-50 text-teal-700 rounded-full text-xs font-medium border border-teal-100">
                                    {poc}
                                  </span>
                                )) : <span className="text-gray-400 italic">Unassigned</span>}
                              </div>
                            </td>
                            <td className="px-6 py-4">
                              <div className="flex flex-col gap-1">
                                {r.jobReadyBySchool && r.jobReadyBySchool.length > 0 ? (
                                  r.jobReadyBySchool.map((s, i) => (
                                    <div key={i} className="text-xs flex items-center gap-2">
                                      <span className="w-12 font-semibold text-gray-500">{schoolToAcronym(s.school)}:</span>
                                      <span className="text-primary-600 font-bold">{s.count}</span>
                                    </div>
                                  ))
                                ) : (
                                  <span className="font-semibold">{r.jobReadyCount}</span>
                                )}
                              </div>
                            </td>
                            <td className="px-6 py-4">
                              <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-medium bg-gray-100 text-gray-800">
                                {r.totalActive}
                              </span>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            </div>
          )}
          {activeTab === 'students' && <ManagerStudents />}
        </div>
      </div>

      {/* Coordinator Performance Stats */}
      <div className="card">
        <h2 className="text-lg font-semibold mb-4 flex items-center gap-2">
          <UserCog className="w-5 h-5 text-primary-600" />
          Coordinator Job Distribution
        </h2>
        <div className="overflow-x-auto">
          <table className="w-full">
            <thead className="bg-gray-50 border-b">
              <tr>
                <th className="px-4 py-3 text-left text-sm font-semibold text-gray-600">Coordinator</th>
                <th className="px-4 py-3 text-center text-sm font-semibold text-gray-600">Total Jobs</th>
                <th className="px-4 py-3 text-center text-sm font-semibold text-gray-600">Active Jobs</th>
                <th className="px-4 py-3 text-center text-sm font-semibold text-gray-600">Applications</th>
                <th className="px-4 py-3 text-center text-sm font-semibold text-gray-600">Placements</th>
                <th className="px-4 py-3 text-center text-sm font-semibold text-gray-600">Conversion</th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {coordinatorStats.map((coord, index) => (
                <tr key={coord.coordinator?.id || index} className="hover:bg-gray-50">
                  <td className="px-4 py-3">
                    <div className="flex items-center gap-3">
                      <div className="w-8 h-8 bg-primary-100 rounded-full flex items-center justify-center text-sm font-bold text-primary-600">
                        {coord.coordinator.name.charAt(0)}
                      </div>
                      <div>
                        <p className="font-medium text-gray-900">{coord.coordinator.name}</p>
                        <p className="text-xs text-gray-500">{coord.coordinator.email}</p>
                      </div>
                    </div>
                  </td>
                  <td className="px-4 py-3 text-center">
                    <span className="font-semibold text-gray-900">{coord.totalJobs}</span>
                  </td>
                  <td className="px-4 py-3 text-center">
                    <span className="px-2 py-1 bg-green-100 text-green-700 rounded-full text-sm">
                      {coord.activeJobs}
                    </span>
                  </td>
                  <td className="px-4 py-3 text-center">
                    <span className="text-gray-600">{coord.totalApplications}</span>
                  </td>
                  <td className="px-4 py-3 text-center">
                    <span className="font-semibold text-primary-600">{coord.placements}</span>
                  </td>
                  <td className="px-4 py-3 text-center">
                    <span className={`px-2 py-1 rounded-full text-sm ${coord.conversionRate >= 20 ? 'bg-green-100 text-green-700' :
                      coord.conversionRate >= 10 ? 'bg-yellow-100 text-yellow-700' :
                        'bg-gray-100 text-gray-600'
                      }`}>
                      {coord.conversionRate}%
                    </span>
                  </td>
                </tr>
              ))}
              {coordinatorStats.length === 0 && (
                <tr>
                  <td colSpan={6} className="px-4 py-8 text-center text-gray-500">
                    No coordinator data available
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>


      {/* Additional Metrics Row */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
        <div className="card text-center">
          <p className="text-3xl font-bold text-gray-900">{stats?.summary?.totalCampuses || 0}</p>
          <p className="text-sm text-gray-500">Campuses</p>
        </div>
        <div className="card text-center">
          <p className="text-3xl font-bold text-gray-900">{stats?.summary?.totalPocs || 0}</p>
          <p className="text-sm text-gray-500">Campus POCs</p>
        </div>
        <div className="card text-center">
          <p className="text-3xl font-bold text-gray-900">{stats?.summary?.totalCoordinators || 0}</p>
          <p className="text-sm text-gray-500">Coordinators</p>
        </div>
        <div className="card text-center">
          <p className="text-3xl font-bold text-gray-900">{stats?.summary?.totalJobs || 0}</p>
          <p className="text-sm text-gray-500">Total Jobs</p>
        </div>
      </div>

      {/* Recent Activity */}
      <div className="card">
        <h2 className="text-lg font-semibold mb-4 flex items-center gap-2">
          <BarChart3 className="w-5 h-5 text-gray-600" />
          Recent Placements
        </h2>
        <div className="overflow-x-auto">
          <table className="w-full">
            <thead className="bg-gray-50 border-b">
              <tr>
                <th className="px-4 py-3 text-left text-sm font-semibold text-gray-600">Student</th>
                <th className="px-4 py-3 text-left text-sm font-semibold text-gray-600">Company</th>
                <th className="px-4 py-3 text-left text-sm font-semibold text-gray-600">Role</th>
                <th className="px-4 py-3 text-left text-sm font-semibold text-gray-600">Campus</th>
                <th className="px-4 py-3 text-left text-sm font-semibold text-gray-600">Date</th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {(stats?.recentPlacements || []).slice(0, 5).map((placement, index) => (
                <tr key={index} className="hover:bg-gray-50">
                  <td className="px-4 py-3">
                    <p className="font-medium text-gray-900">{placement.studentName}</p>
                  </td>
                  <td className="px-4 py-3 text-gray-600">{placement.company}</td>
                  <td className="px-4 py-3 text-gray-600">{placement.role}</td>
                  <td className="px-4 py-3 text-gray-600">{placement.campus}</td>
                  <td className="px-4 py-3 text-gray-500 text-sm">
                    {formatDisplayDate(placement.date)}
                  </td>
                </tr>
              ))}
              {(!stats?.recentPlacements || stats.recentPlacements.length === 0) && (
                <tr>
                  <td colSpan={5} className="px-4 py-8 text-center text-gray-500">
                    No recent placements
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      <ReadinessDetailedModal 
        isOpen={isReadinessModalOpen}
        onClose={() => setIsReadinessModalOpen(false)}
        students={readinessData}
        loading={loadingReadiness}
      />
    </div>
  );
};

export default Dashboard;
