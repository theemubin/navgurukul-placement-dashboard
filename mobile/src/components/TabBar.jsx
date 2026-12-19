import { NavLink } from 'react-router-dom';
import { Bell, Briefcase, Home, LayoutGrid, User } from 'lucide-react';
import { useAppState } from '../lib/appState';
import { useWhatsNew } from '../lib/whatsNew';

const TABS = [
  { to: '/home', label: 'Home', icon: Home },
  { to: '/jobs', label: 'Jobs', icon: Briefcase },
  { to: '/notifications', label: 'Alerts', icon: Bell, badge: true },
  { to: '/profile', label: 'Profile', icon: User },
  { to: '/more', label: 'More', icon: LayoutGrid, dot: 'whatsNew' }
];

export default function TabBar() {
  const { unreadCount } = useAppState();
  const { unseenCount: whatsNewCount } = useWhatsNew();
  return (
    <nav className="fixed inset-x-0 bottom-0 z-40 border-t border-gray-200 bg-white pb-safe">
      <div className="grid grid-cols-5">
        {TABS.map(({ to, label, icon: Icon, badge, dot }) => (
          <NavLink
            key={to}
            to={to}
            className={({ isActive }) => `relative flex flex-col items-center gap-0.5 py-2 text-[11px] font-semibold ${isActive ? 'text-primary-600' : 'text-gray-500'}`}
          >
            {({ isActive }) => (
              <>
                <span className={`flex h-7 w-12 items-center justify-center rounded-full ${isActive ? 'bg-primary-50' : ''}`}>
                  <Icon className="h-[22px] w-[22px]" strokeWidth={isActive ? 2.4 : 2} />
                </span>
                {label}
                {badge && unreadCount > 0 && (
                  <span className="absolute left-1/2 top-1 ml-2 min-w-[18px] rounded-full bg-brand-500 px-1 text-center text-[10px] font-bold leading-[18px] text-white">
                    {unreadCount > 99 ? '99+' : unreadCount}
                  </span>
                )}
                {dot === 'whatsNew' && whatsNewCount > 0 && (
                  <span className="absolute left-1/2 top-1.5 ml-3 h-2.5 w-2.5 rounded-full border-2 border-white bg-primary-600" aria-label="New features" />
                )}
              </>
            )}
          </NavLink>
        ))}
      </div>
    </nav>
  );
}
