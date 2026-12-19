import { useState, useEffect } from 'react';
import { Outlet } from 'react-router-dom';
import Sidebar from '../components/common/Sidebar';
import Navbar from '../components/common/Navbar';
import BottomNav from '../components/common/BottomNav';
import MissingRejectionReasonsModal from '../components/coordinator/MissingRejectionReasonsModal';
import WhatsNewModal from '../components/common/WhatsNewModal';
import { useAuth } from '../context/AuthContext';
import { WhatsNewProvider } from '../context/WhatsNewContext';

const DashboardLayout = () => {
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [isMobile, setIsMobile] = useState(typeof window !== 'undefined' ? window.innerWidth < 768 : false);
  const [forumUnreadCount, setForumUnreadCount] = useState(0);
  const { user } = useAuth();
  const isStaffReviewer = ['coordinator', 'manager'].includes(user?.role);
  // What's new waits until the rejection-reasons pop-up (staff only) has checked and closed.
  const [reasonsStatus, setReasonsStatus] = useState('checking');

  // Update isMobile on resize to be defensive against missing responsive classes
  useEffect(() => {
    const onResize = () => setIsMobile(window.innerWidth < 768);
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  return (
    <WhatsNewProvider>
    <div className="min-h-screen bg-gray-100">
      {/* Mobile sidebar overlay - render only on small screens to avoid blocking UI */}
      {sidebarOpen && isMobile && (
        <div
          className="fixed inset-0 bg-black bg-opacity-50 z-40 md:hidden"
          onClick={() => setSidebarOpen(false)}
        />
      )}

      {/* Sidebar */}
      <Sidebar
        isOpen={sidebarOpen}
        onClose={() => setSidebarOpen(false)}
        onForumCountChange={setForumUnreadCount}
      />

      {/* Main content */}
      <div className="md:pl-64">
        <Navbar
          onMenuClick={() => setSidebarOpen(true)}
          forumUnreadCount={forumUnreadCount}
        />

        <main className="p-4 md:p-6 pb-20 md:pb-6">
          <Outlet />
        </main>
      </div>

      {/* Bottom Navigation for Mobile */}
      <BottomNav />

      {/* Staff: add rejection reasons lost by the old Applications-page bug */}
      {isStaffReviewer && <MissingRejectionReasonsModal onStatusChange={setReasonsStatus} />}

      {/* New features, written for each role (backend/announcements) */}
      <WhatsNewModal blocked={isStaffReviewer && reasonsStatus !== 'closed'} />
    </div>
    </WhatsNewProvider>
  );
};

export default DashboardLayout;
