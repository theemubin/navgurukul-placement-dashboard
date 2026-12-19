import { useCallback, useEffect, useRef } from 'react';
import { Navigate, Outlet, Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import { useAuth } from './lib/auth';
import { AppStateProvider, useAppState } from './lib/appState';
import { isNative, openExternal } from './lib/native';
import { clearDeliveredNotifications, routeForNotification, setupPush } from './lib/push';
import { dashboardUrl } from './lib/config';
import TabBar from './components/TabBar';
import UpdateGate from './components/UpdateGate';
import { FullScreenLoader, SlowServerBanner, Toast } from './components/ui';
import Login from './screens/Login';
import NotStudent from './screens/NotStudent';
import Home from './screens/Home';
import Jobs from './screens/Jobs';
import JobDetail from './screens/JobDetail';
import Notifications from './screens/Notifications';
import Profile from './screens/Profile';
import More from './screens/More';
import WhatsNew from './screens/WhatsNew';
import WhatsNewPopup from './components/WhatsNewPopup';
import { WhatsNewProvider } from './lib/whatsNew';

const TAB_ROOTS = ['/home', '/jobs', '/notifications', '/profile', '/more'];

function TabsLayout() {
  return (
    <div className="min-h-full pb-[calc(var(--safe-bottom)+72px)]">
      <Outlet />
      <TabBar />
    </div>
  );
}

// Everything that needs a signed-in user: push, back button, app resume.
function SignedInApp() {
  const navigate = useNavigate();
  const location = useLocation();
  const { refreshUnread, toast, showToast } = useAppState();
  const locationRef = useRef(location);
  locationRef.current = location;

  // From a phone notification (refresh the badge) or the in-app list (it updates the badge itself).
  const openFromNotification = useCallback((data = {}, { refresh = true } = {}) => {
    const target = routeForNotification(data);
    if (target.external) openExternal(dashboardUrl(target.external));
    else navigate(target.route);
    if (refresh) refreshUnread();
  }, [navigate, refreshUnread]);

  // Push notifications
  useEffect(() => {
    setupPush({
      onTap: openFromNotification,
      onReceive: (n) => {
        refreshUnread();
        showToast({
          title: n?.title || 'New notification',
          message: n?.body,
          onClick: () => openFromNotification(n?.data || {})
        });
      }
    }).catch((error) => console.warn('Push setup failed:', error));
  }, [openFromNotification, refreshUnread, showToast]);

  // Android back button + refresh when the app comes back to the foreground
  useEffect(() => {
    if (!isNative) return undefined;
    let removeBack;
    let removeResume;
    (async () => {
      const { App } = await import('@capacitor/app');
      removeBack = await App.addListener('backButton', () => {
        const path = locationRef.current.pathname;
        if (document.querySelector('[data-sheet-open="true"]')) {
          window.dispatchEvent(new Event('app:close-sheet'));
        } else if (TAB_ROOTS.includes(path)) {
          if (path === '/home') App.minimizeApp();
          else navigate('/home');
        } else {
          navigate(-1);
        }
      });
      removeResume = await App.addListener('resume', () => {
        refreshUnread();
        clearDeliveredNotifications();
        window.dispatchEvent(new Event('app:resume'));
      });
    })();
    clearDeliveredNotifications();
    return () => {
      removeBack?.remove();
      removeResume?.remove();
    };
  }, [navigate, refreshUnread]);

  return (
    <>
      <Toast toast={toast} onClose={() => showToast(null)} />
      <Routes>
        <Route element={<TabsLayout />}>
          <Route path="/home" element={<Home />} />
          <Route path="/jobs" element={<Jobs />} />
          <Route path="/notifications" element={<Notifications onOpen={openFromNotification} />} />
          <Route path="/profile" element={<Profile />} />
          <Route path="/more" element={<More />} />
        </Route>
        <Route path="/jobs/:id" element={<JobDetail />} />
        <Route path="/whats-new" element={<WhatsNew />} />
        <Route path="*" element={<Navigate to="/home" replace />} />
      </Routes>
      {/* New features for students, written in backend/announcements */}
      <WhatsNewPopup />
    </>
  );
}

export default function App() {
  const { status, user } = useAuth();

  let content;
  if (status === 'loading') content = <FullScreenLoader label="Starting…" />;
  else if (status === 'signedOut') content = <Login />;
  else if (user && user.role && user.role !== 'student') content = <NotStudent />;
  else {
    content = (
      <AppStateProvider>
        <WhatsNewProvider>
          <SignedInApp />
        </WhatsNewProvider>
      </AppStateProvider>
    );
  }

  return (
    <UpdateGate>
      <SlowServerBanner />
      {content}
    </UpdateGate>
  );
}
