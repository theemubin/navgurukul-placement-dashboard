import React, { useState, useEffect } from 'react';
import { getApplicationStatusInfo, STATUS_TONE_CLASSES } from '../../utils/applicationStatus';

export const StatsCard = ({ icon: Icon, title, label, value, subValue, color = 'primary', trend, onClick, compact = false, helpText = '', active = false }) => {
  const colorClasses = {
    primary: 'bg-blue-100 text-blue-600',
    secondary: 'bg-purple-100 text-purple-600',
    success: 'bg-green-100 text-green-600',
    green: 'bg-green-100 text-green-600',
    yellow: 'bg-yellow-100 text-yellow-600',
    amber: 'bg-amber-100 text-amber-600',
    red: 'bg-red-100 text-red-600',
    purple: 'bg-purple-100 text-purple-600',
    blue: 'bg-blue-100 text-blue-600',
    teal: 'bg-teal-100 text-teal-600',
    accent: 'bg-indigo-100 text-indigo-600',
    indigo: 'bg-indigo-100 text-indigo-600'
  };

  const displayLabel = title || label;

  return (
    <div 
      className={`card group relative overflow-visible transition-all duration-200 ${onClick ? 'cursor-pointer hover:shadow-lg hover:-translate-y-1 border-transparent hover:border-primary-300' : 'hover:shadow-md'} ${active ? 'ring-2 ring-primary-300 border-primary-200 shadow-md' : ''} ${compact ? '!p-2.5' : ''}`}
      onClick={onClick}
    >
      <div className="flex items-start justify-between">
        <div className="flex-1">
          <p className={`text-gray-500 uppercase tracking-wider ${compact ? 'text-[10px] font-bold' : 'text-sm font-medium'}`}>{displayLabel}</p>
          <div className={`flex items-baseline gap-2 ${compact ? 'mt-1' : 'mt-2'}`}>
            <p className={`font-bold text-gray-900 ${compact ? 'text-xl' : 'text-2xl'}`}>{value}</p>
            {trend && (
              <span className={`text-xs font-bold flex items-center gap-0.5 ${trend.isPositive ? 'text-green-600' : 'text-red-600'}`}>
                {trend.isPositive ? '↑' : '↓'}{Math.abs(trend.value)}%
              </span>
            )}
          </div>
          {subValue && <p className={`text-gray-500 ${compact ? 'text-[10px] mt-0.5' : 'text-sm mt-1'}`}>{subValue}</p>}
        </div>
        {Icon && (
          <div className={`${compact ? 'p-1.5 rounded-lg' : 'p-3 rounded-xl'} ${colorClasses[color] || colorClasses.primary} flex-shrink-0`}>
            <Icon className={`${compact ? 'w-4 h-4' : 'w-6 h-6'}`} />
          </div>
        )}
      </div>
      {helpText && (
        <div className="pointer-events-none absolute left-0 right-0 top-full mt-2 px-1 text-[10px] leading-tight text-gray-500 opacity-0 transition-opacity duration-150 group-hover:opacity-100">
          {helpText}
        </div>
      )}
    </div>
  );
};

// Card Component
export const Card = ({ children, className = '' }) => (
  <div className={`bg-white rounded-lg shadow-sm border border-gray-200 p-6 ${className}`}>
    {children}
  </div>
);

// Button Component
export const Button = ({ children, variant = 'primary', size = 'md', className = '', disabled = false, ...props }) => {
  const variants = {
    primary: 'bg-primary-600 hover:bg-primary-700 text-white',
    secondary: 'bg-gray-100 hover:bg-gray-200 text-gray-700 border border-gray-300',
    danger: 'bg-red-600 hover:bg-red-700 text-white',
    success: 'bg-green-600 hover:bg-green-700 text-white',
    outline: 'border border-primary-600 text-primary-600 hover:bg-primary-50'
  };

  const sizes = {
    sm: 'px-3 py-1.5 text-sm',
    md: 'px-4 py-2',
    lg: 'px-6 py-3 text-lg'
  };

  return (
    <button
      className={`rounded-lg font-medium transition-colors disabled:opacity-50 disabled:cursor-not-allowed ${variants[variant]} ${sizes[size]} ${className}`}
      disabled={disabled}
      {...props}
    >
      {children}
    </button>
  );
};

// Badge Component
export const Badge = ({ children, variant = 'default', className = '' }) => {
  const variants = {
    default: 'bg-gray-100 text-gray-800',
    primary: 'bg-primary-100 text-primary-800',
    success: 'bg-green-100 text-green-800',
    warning: 'bg-yellow-100 text-yellow-800',
    danger: 'bg-red-100 text-red-800',
    info: 'bg-blue-100 text-blue-800'
  };

  return (
    <span className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-medium ${variants[variant]} ${className}`}>
      {children}
    </span>
  );
};

// Alert Component
export const Alert = ({ children, type = 'info', onClose, className = '' }) => {
  const types = {
    info: 'bg-blue-50 border-blue-200 text-blue-800',
    success: 'bg-green-50 border-green-200 text-green-800',
    warning: 'bg-yellow-50 border-yellow-200 text-yellow-800',
    error: 'bg-red-50 border-red-200 text-red-800'
  };

  const icons = {
    info: (
      <svg className="w-5 h-5" fill="currentColor" viewBox="0 0 20 20">
        <path fillRule="evenodd" d="M18 10a8 8 0 11-16 0 8 8 0 0116 0zm-7-4a1 1 0 11-2 0 1 1 0 012 0zM9 9a1 1 0 000 2v3a1 1 0 001 1h1a1 1 0 100-2v-3a1 1 0 00-1-1H9z" clipRule="evenodd" />
      </svg>
    ),
    success: (
      <svg className="w-5 h-5" fill="currentColor" viewBox="0 0 20 20">
        <path fillRule="evenodd" d="M10 18a8 8 0 100-16 8 8 0 000 16zm3.707-9.293a1 1 0 00-1.414-1.414L9 10.586 7.707 9.293a1 1 0 00-1.414 1.414l2 2a1 1 0 001.414 0l4-4z" clipRule="evenodd" />
      </svg>
    ),
    warning: (
      <svg className="w-5 h-5" fill="currentColor" viewBox="0 0 20 20">
        <path fillRule="evenodd" d="M8.257 3.099c.765-1.36 2.722-1.36 3.486 0l5.58 9.92c.75 1.334-.213 2.98-1.742 2.98H4.42c-1.53 0-2.493-1.646-1.743-2.98l5.58-9.92zM11 13a1 1 0 11-2 0 1 1 0 012 0zm-1-8a1 1 0 00-1 1v3a1 1 0 002 0V6a1 1 0 00-1-1z" clipRule="evenodd" />
      </svg>
    ),
    error: (
      <svg className="w-5 h-5" fill="currentColor" viewBox="0 0 20 20">
        <path fillRule="evenodd" d="M10 18a8 8 0 100-16 8 8 0 000 16zM8.707 7.293a1 1 0 00-1.414 1.414L8.586 10l-1.293 1.293a1 1 0 101.414 1.414L10 11.414l1.293 1.293a1 1 0 001.414-1.414L11.414 10l1.293-1.293a1 1 0 00-1.414-1.414L10 8.586 8.707 7.293z" clipRule="evenodd" />
      </svg>
    )
  };

  return (
    <div className={`flex items-start p-4 border rounded-lg ${types[type]} ${className}`}>
      <span className="flex-shrink-0 mr-3">{icons[type]}</span>
      <div className="flex-1">{children}</div>
      {onClose && (
        <button onClick={onClose} className="flex-shrink-0 ml-3 hover:opacity-70">
          <svg className="w-5 h-5" fill="currentColor" viewBox="0 0 20 20">
            <path fillRule="evenodd" d="M4.293 4.293a1 1 0 011.414 0L10 8.586l4.293-4.293a1 1 0 111.414 1.414L11.414 10l4.293 4.293a1 1 0 01-1.414 1.414L10 11.414l-4.293 4.293a1 1 0 01-1.414-1.414L8.586 10 4.293 5.707a1 1 0 010-1.414z" clipRule="evenodd" />
          </svg>
        </button>
      )}
    </div>
  );
};

// Loading Spinner
export const LoadingSpinner = ({ size = 'md' }) => {
  const sizeClasses = {
    sm: 'w-4 h-4',
    md: 'w-8 h-8',
    lg: 'w-12 h-12'
  };

  return (
    <div className="flex justify-center items-center">
      <div className={`animate-spin rounded-full border-b-2 border-primary-600 ${sizeClasses[size]}`}></div>
    </div>
  );
};

// Empty State
export const EmptyState = ({ icon: Icon, title, description, action }) => (
  <div className="text-center py-12">
    {Icon && <Icon className="w-16 h-16 mx-auto text-gray-300 mb-4" />}
    <h3 className="text-lg font-medium text-gray-900">{title}</h3>
    <p className="text-gray-500 mt-1">{description}</p>
    {action && (
      <div className="mt-4">
        {action && typeof action === 'object' && !Object.prototype.hasOwnProperty.call(action, '$$typeof')
          ? <button onClick={action.onClick} className="btn btn-primary">{action.label}</button>
          : action}
      </div>
    )}
  </div>
);

// Status Badge
// Pass `application` to show interest-request outcomes (e.g. "Rejected by PoC") instead of the bare status.
export const StatusBadge = ({ status, application }) => {
  if (application) {
    const info = getApplicationStatusInfo(application);
    if (info.tone !== 'default') {
      return <span className={`badge ${STATUS_TONE_CLASSES[info.tone]}`}>{info.label}</span>;
    }
  }
  const statusConfig = {
    pending: { label: 'Pending', class: 'badge-pending' },
    scheduled: { label: 'Scheduled', class: 'bg-yellow-100 text-yellow-800' },
    passed: { label: 'Passed', class: 'bg-green-100 text-green-800' },
    failed: { label: 'Failed', class: 'bg-red-100 text-red-800' },
    approved: { label: 'Approved', class: 'badge-approved' },
    rejected: { label: 'Rejected', class: 'badge-rejected' },
    applied: { label: 'Applied', class: 'bg-blue-100 text-blue-800' },
    shortlisted: { label: 'Shortlisted', class: 'bg-purple-100 text-purple-800' },
    in_progress: { label: 'In Progress', class: 'bg-yellow-100 text-yellow-800' },
    selected: { label: 'Selected', class: 'bg-green-100 text-green-800' },
    withdrawn: { label: 'Withdrawn', class: 'bg-gray-100 text-gray-800' },
    interested: { label: 'Interest pending PoC approval', class: 'bg-amber-100 text-amber-800' },
    active: { label: 'Active', class: 'badge-active' },
    draft: { label: 'Draft', class: 'bg-gray-100 text-gray-800' },
    closed: { label: 'Closed', class: 'bg-red-100 text-red-800' },
    filled: { label: 'Filled', class: 'bg-green-100 text-green-800' },
    full_time: { label: 'Full Time', class: 'bg-blue-100 text-blue-800' },
    part_time: { label: 'Part Time', class: 'bg-orange-100 text-orange-800' },
    internship: { label: 'Internship', class: 'bg-purple-100 text-purple-800' },
    contract: { label: 'Contract', class: 'bg-indigo-100 text-indigo-800' }
  };

  const config = statusConfig[status] || { label: status, class: 'bg-gray-100 text-gray-800' };

  return <span className={`badge ${config.class}`}>{config.label}</span>;
};

// Pagination Component
export const Pagination = ({ current, total, onPageChange }) => {
  if (total <= 1) return null;

  const pages = [];
  for (let i = 1; i <= total; i++) {
    if (i === 1 || i === total || (i >= current - 1 && i <= current + 1)) {
      pages.push(i);
    } else if (pages[pages.length - 1] !== '...') {
      pages.push('...');
    }
  }

  return (
    <div className="flex items-center justify-center gap-2 mt-6">
      <button
        onClick={() => onPageChange(current - 1)}
        disabled={current === 1}
        className="px-3 py-1 rounded border disabled:opacity-50 disabled:cursor-not-allowed hover:bg-gray-100"
      >
        Previous
      </button>
      {pages.map((page, index) => (
        <button
          key={index}
          onClick={() => typeof page === 'number' && onPageChange(page)}
          disabled={page === '...'}
          className={`px-3 py-1 rounded ${page === current
            ? 'bg-primary-600 text-white'
            : page === '...'
              ? 'cursor-default'
              : 'border hover:bg-gray-100'
            }`}
        >
          {page}
        </button>
      ))}
      <button
        onClick={() => onPageChange(current + 1)}
        disabled={current === total}
        className="px-3 py-1 rounded border disabled:opacity-50 disabled:cursor-not-allowed hover:bg-gray-100"
      >
        Next
      </button>
    </div>
  );
};

// Modal Component
export const Modal = ({ isOpen, onClose, title, children, size = 'md', headerActions }) => {
  if (!isOpen) return null;

  const sizeClasses = {
    sm: 'max-w-sm',
    md: 'max-w-lg',
    lg: 'max-w-2xl',
    xl: 'max-w-4xl',
    '2xl': 'max-w-6xl'
  };

  return (
    <div className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-[9999] p-4">
      <div className={`bg-white rounded-2xl w-full ${sizeClasses[size]} animate-fadeIn max-h-[90vh] overflow-y-auto shadow-2xl`}>
        <div className="flex items-center justify-between p-6 border-b">
          <h3 className="text-xl font-black text-gray-900 uppercase tracking-tight">{title}</h3>
          <div className="flex items-center gap-3">
            {headerActions && <div className="flex items-center">{headerActions}</div>}
            <button
              onClick={onClose}
              className="p-2 hover:bg-gray-100 rounded-full transition text-gray-400 group"
            >
              <svg className="w-6 h-6 group-hover:text-gray-600" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
              </svg>
            </button>
          </div>
        </div>
        <div className="p-6">{children}</div>
      </div>
    </div>
  );
};

// Confirm Dialog Component
export const ConfirmDialog = ({ isOpen, onClose, onConfirm, title, message, confirmLabel = 'Confirm', type = 'danger' }) => {
  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-[9999] p-4">
      <div className="bg-white rounded-lg max-w-md w-full animate-fadeIn">
        <div className="p-6">
          <h3 className="text-lg font-semibold mb-2">{title}</h3>
          <p className="text-gray-600">{message}</p>
        </div>
        <div className="flex justify-end gap-3 px-6 pb-6">
          <button onClick={onClose} className="btn btn-secondary">
            Cancel
          </button>
          <button
            onClick={onConfirm}
            className={`btn ${type === 'danger' ? 'bg-red-600 hover:bg-red-700 text-white' : 'btn-primary'}`}
          >
            {confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
};

// Confirmation Modal (legacy)
export const ConfirmModal = ({ isOpen, title, message, onConfirm, onCancel, confirmText = 'Confirm', cancelText = 'Cancel', danger = false }) => {
  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-50">
      <div className="bg-white rounded-lg p-6 max-w-md w-full mx-4 animate-fadeIn">
        <h3 className="text-lg font-semibold mb-2">{title}</h3>
        <p className="text-gray-600 mb-6">{message}</p>
        <div className="flex justify-end gap-3">
          <button onClick={onCancel} className="btn btn-secondary">
            {cancelText}
          </button>
          <button
            onClick={onConfirm}
            className={`btn ${danger ? 'btn-danger' : 'btn-primary'}`}
          >
            {confirmText}
          </button>
        </div>
      </div>
    </div>
  );
};

// Live Timer Component
export const LiveTimer = ({ deadline, compact = false }) => {
  const [timeLeft, setTimeLeft] = useState('');
  const [isPassed, setIsPassed] = useState(false);

  useEffect(() => {
    if (!deadline) return;
    const d = new Date(deadline);
    
    // If the stored deadline has a midnight time component (legacy date-only storage),
    // treat it as "end of that day" (23:59:59 local time) so the job stays open all day.
    if (d.getHours() === 0 && d.getMinutes() === 0 && d.getSeconds() === 0) {
      d.setHours(23, 59, 59, 999);
    }
    const target = d.getTime();
    
    const update = () => {
      const now = new Date().getTime();
      const diff = target - now;

      if (diff <= 0) {
        setIsPassed(true);
        setTimeLeft('Closed');
        return;
      }

      setIsPassed(false);
      const days = Math.floor(diff / (1000 * 60 * 60 * 24));
      const hours = Math.floor((diff % (1000 * 60 * 60 * 24)) / (1000 * 60 * 60));
      const minutes = Math.floor((diff % (1000 * 60 * 60)) / (1000 * 60));
      const seconds = Math.floor((diff % (1000 * 60)) / 1000);

      if (compact) {
        if (days > 0) setTimeLeft(`${days}d ${hours}h left`);
        else if (hours > 0) setTimeLeft(`${hours}h ${minutes}m left`);
        else setTimeLeft(`${minutes}m ${seconds}s left`);
      } else {
        if (days > 0) setTimeLeft(`${days}d ${hours}h ${minutes}m remaining`);
        else setTimeLeft(`${hours}h ${minutes}m ${seconds}s remaining`);
      }
    };

    update();
    const interval = setInterval(update, 1000);
    return () => clearInterval(interval);
  }, [deadline, compact]);

  return (
    <span className={isPassed ? 'text-red-500 font-bold' : 'text-primary-600 font-medium'}>
      {timeLeft}
    </span>
  );
};
