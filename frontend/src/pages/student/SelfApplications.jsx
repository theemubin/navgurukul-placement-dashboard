import { useState, useEffect, useRef } from 'react';
import { selfApplicationAPI } from '../../services/api';
import { Card, Button, Badge, LoadingSpinner, Alert, Modal } from '../../components/common/UIComponents';
import { BulkUploadModal } from '../../components/common/BulkUpload';
import KanbanBoard from './KanbanBoard';
import {
  PlusIcon,
  PencilIcon,
  TrashIcon,
  BuildingOfficeIcon,
  CalendarIcon,
  CurrencyRupeeIcon,
  MapPinIcon,
  CheckCircleIcon,
  ArrowUpTrayIcon,
  Bars2Icon
} from '@heroicons/react/24/outline';

import { formatDisplayDate } from '../../utils/dateFormat';
const STATUS_OPTIONS = [
  { value: 'applied', label: 'Applied', color: 'bg-blue-100 text-blue-800', stageColor: 'blue' },
  { value: 'screening', label: 'Screening', color: 'bg-indigo-100 text-indigo-800', stageColor: 'indigo' },
  { value: 'in_progress', label: 'In Progress', color: 'bg-yellow-100 text-yellow-800', stageColor: 'yellow' },
  { value: 'interview_scheduled', label: 'Interview Scheduled', color: 'bg-purple-100 text-purple-800', stageColor: 'purple' },
  { value: 'interview_completed', label: 'Interview Completed', color: 'bg-pink-100 text-pink-800', stageColor: 'pink' },
  { value: 'offer_received', label: 'Offer Received', color: 'bg-green-100 text-green-800', stageColor: 'green' },
  { value: 'offer_accepted', label: 'Offer Accepted', color: 'bg-emerald-100 text-emerald-800', stageColor: 'emerald' },
  { value: 'offer_declined', label: 'Offer Declined', color: 'bg-orange-100 text-orange-800', stageColor: 'orange' },
  { value: 'rejected', label: 'Rejected', color: 'bg-red-100 text-red-800', stageColor: 'red' },
  { value: 'withdrawn', label: 'Withdrawn', color: 'bg-gray-100 text-gray-800', stageColor: 'gray' }
];

const EMPTY_FORM = {
  companyName: '',
  jobTitle: '',
  jobUrl: '',
  location: '',
  salary: '',
  applicationDate: new Date().toISOString().split('T')[0],
  status: 'applied',
  source: '',
  notes: '',
  interviewRounds: []
};

function SelfApplications({ highlightId = null }) {
  const [applications, setApplications] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [formModal, setFormModal] = useState({ open: false, mode: 'create', data: EMPTY_FORM });
  const [deleteModal, setDeleteModal] = useState({ open: false, application: null });
  const [bulkUploadModal, setBulkUploadModal] = useState(false);
  const [saving, setSaving] = useState(false);
  const highlightedRef = useRef(null);

  useEffect(() => {
    fetchApplications();
  }, []);

  // Silent refreshes keep the board on screen instead of swapping it for a spinner.
  const fetchApplications = async ({ silent = false } = {}) => {
    try {
      if (!silent) setLoading(true);
      const res = await selfApplicationAPI.getAll();
      setApplications(res.data.selfApplications || []);
      setError(null);
    } catch (err) {
      setError(err.response?.data?.message || 'Failed to load applications');
    } finally {
      setLoading(false);
    }
  };

  const handleOpenCreate = () => {
    setFormModal({ open: true, mode: 'create', data: EMPTY_FORM });
  };

  const handleOpenEdit = (app) => {
    setFormModal({
      open: true,
      mode: 'edit',
      data: {
        ...app,
        companyName: app.company?.name || app.companyName || '',
        location: app.company?.location || app.location || '',
        salary: app.salary?.amount !== undefined ? app.salary.amount.toString() : (typeof app.salary === 'string' ? app.salary : ''),
        jobUrl: app.jobLink || app.jobUrl || '',
        applicationDate: app.applicationDate?.split('T')[0] || ''
      }
    });
  };

  const handleFormChange = (field, value) => {
    setFormModal(prev => ({
      ...prev,
      data: { ...prev.data, [field]: value }
    }));
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    try {
      setSaving(true);

      // Transform flat form data to nested structure expected by backend
      const payload = {
        company: {
          name: formModal.data.companyName,
          location: formModal.data.location
        },
        jobTitle: formModal.data.jobTitle,
        jobLink: formModal.data.jobUrl,
        salary: {
          amount: isNaN(parseFloat(formModal.data.salary)) ? undefined : parseFloat(formModal.data.salary)
        },
        applicationDate: formModal.data.applicationDate,
        status: formModal.data.status,
        notes: formModal.data.notes,
        source: formModal.data.source
      };

      if (formModal.mode === 'create') {
        await selfApplicationAPI.create(payload);
      } else {
        await selfApplicationAPI.update(formModal.data._id, payload);
      }
      setFormModal({ open: false, mode: 'create', data: EMPTY_FORM });
      await fetchApplications({ silent: true });
    } catch (err) {
      setError(err.response?.data?.message || 'Failed to save application');
    } finally {
      setSaving(false);
    }
  };

  const handleStatusUpdate = async (appId, newStatus, notes = '') => {
    const previous = applications;
    // Move the card right away; roll back if the server rejects the change.
    setApplications((current) => current.map((app) => (
      app._id === appId ? { ...app, status: newStatus } : app
    )));
    try {
      await selfApplicationAPI.updateStatus(appId, { status: newStatus, notes });
      setError(null);
    } catch (err) {
      setApplications(previous);
      setError(err.response?.data?.message || 'Failed to update status');
    }
  };

  const handleStatusDrag = ({ destination, source, draggableId }) => {
    if (!destination || destination.droppableId === source.droppableId) return;
    handleStatusUpdate(draggableId, destination.droppableId);
  };

  const handleDelete = async () => {
    try {
      setSaving(true);
      await selfApplicationAPI.delete(deleteModal.application._id);
      setDeleteModal({ open: false, application: null });
      await fetchApplications({ silent: true });
    } catch (err) {
      setError(err.response?.data?.message || 'Failed to delete application');
    } finally {
      setSaving(false);
    }
  };

  const getStatusBadge = (status) => {
    const statusObj = STATUS_OPTIONS.find(s => s.value === status);
    return statusObj ? (
      <span className={`px-2 py-1 text-xs font-medium rounded-full ${statusObj.color}`}>
        {statusObj.label}
      </span>
    ) : (
      <Badge variant="secondary">{status}</Badge>
    );
  };

  useEffect(() => {
    if (!loading && highlightId) {
      highlightedRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center', inline: 'center' });
    }
  }, [loading, highlightId]);

  const getStats = () => {
    const apps = Array.isArray(applications) ? applications : [];
    const total = apps.length;
    const active = apps.filter(a => ['applied', 'screening', 'in_progress', 'interview_scheduled', 'interview_completed'].includes(a.status)).length;
    const offers = apps.filter(a => ['offer_received', 'offer_accepted'].includes(a.status)).length;
    const rejected = apps.filter(a => a.status === 'rejected').length;
    return { total, active, offers, rejected };
  };

  const stats = getStats();
  const stages = STATUS_OPTIONS.map(({ value, label, stageColor }) => ({
    id: value,
    label,
    color: stageColor
  }));
  const renderApplicationCard = (app, { dragHandleProps } = {}) => (
    <div ref={app._id === highlightId ? highlightedRef : undefined}>
    <Card className={`border p-3 transition-shadow hover:shadow-md ${
      app._id === highlightId ? 'border-primary-400 ring-2 ring-primary-300' : 'border-gray-100'
    }`}>
      <div className="flex items-start justify-between gap-2">
        {dragHandleProps && (
          <span
            {...dragHandleProps}
            aria-label={`Drag ${app.jobTitle} to another status`}
            title="Drag to change status"
            className="-ml-1 mt-0.5 shrink-0 cursor-grab rounded p-0.5 text-gray-300 hover:bg-gray-100 hover:text-gray-500 active:cursor-grabbing"
          >
            <Bars2Icon className="h-4 w-4" />
          </span>
        )}
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="line-clamp-2 text-sm font-bold text-gray-900">{app.jobTitle}</h3>
            {app.verified && (
              <Badge variant="success">
                <CheckCircleIcon className="mr-1 h-3 w-3" />
                Verified
              </Badge>
            )}
          </div>
          <p className="mt-1 flex items-center gap-1 text-xs font-semibold text-gray-500">
            <BuildingOfficeIcon className="h-3.5 w-3.5" />
            <span className="truncate">{app.company?.name}</span>
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          <button
            type="button"
            onClick={() => handleOpenEdit(app)}
            className="rounded p-1.5 text-gray-500 hover:bg-indigo-50 hover:text-indigo-600"
            title="Edit application"
            aria-label={`Edit ${app.jobTitle} application`}
          >
            <PencilIcon className="h-4 w-4" />
          </button>
          <button
            type="button"
            onClick={() => setDeleteModal({ open: true, application: app })}
            className="rounded p-1.5 text-gray-500 hover:bg-red-50 hover:text-red-600"
            title="Delete application"
            aria-label={`Delete ${app.jobTitle} application`}
          >
            <TrashIcon className="h-4 w-4" />
          </button>
        </div>
      </div>

      <div className="mt-3 space-y-2 border-t border-gray-100 pt-2.5 text-xs text-gray-500">
        {app.company?.location && (
          <p className="flex items-center gap-1.5">
            <MapPinIcon className="h-3.5 w-3.5 shrink-0" />
            <span className="truncate">{app.company.location}</span>
          </p>
        )}
        {app.salary?.amount && (
          <p className="flex items-center gap-1.5">
            <CurrencyRupeeIcon className="h-3.5 w-3.5 shrink-0" />
            {app.salary.amount} {app.salary.currency || 'INR'}
          </p>
        )}
        <p className="flex items-center gap-1.5">
          <CalendarIcon className="h-3.5 w-3.5 shrink-0" />
          Applied {app.applicationDate ? formatDisplayDate(app.applicationDate) : 'Date not set'}
        </p>
        {app.source && <p className="truncate text-indigo-600">via {app.source}</p>}
        {app.notes && <p className="line-clamp-2 rounded bg-gray-50 p-2 text-gray-600">{app.notes}</p>}
        {app.interviewRounds?.length > 0 && (
          <p className="truncate">
            Interviews: {app.interviewRounds.map((round) => round.name).filter(Boolean).join(', ') || `${app.interviewRounds.length} rounds`}
          </p>
        )}
        {app.jobUrl && (
          <a
            href={app.jobUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-block font-semibold text-indigo-600 hover:underline"
            onClick={(event) => event.stopPropagation()}
          >
            View job posting
          </a>
        )}
      </div>

      <div className="mt-3 flex items-center justify-between gap-2 border-t border-gray-100 pt-2.5">
        {getStatusBadge(app.status)}
        <select
          value={app.status}
          onChange={(event) => handleStatusUpdate(app._id, event.target.value)}
          onClick={(event) => event.stopPropagation()}
          aria-label={`Update status for ${app.jobTitle}`}
          className="max-w-[145px] rounded-md border border-gray-200 bg-white px-2 py-1 text-xs text-gray-700 focus:border-indigo-500 focus:ring-indigo-500"
        >
          {STATUS_OPTIONS.map((option) => (
            <option key={option.value} value={option.value}>{option.label}</option>
          ))}
        </select>
      </div>
    </Card>
    </div>
  );

  if (loading) {
    return (
      <div className="flex justify-center items-center h-64">
        <LoadingSpinner size="large" />
      </div>
    );
  }

  return (
    <div className="space-y-5">
      {error && <Alert type="error" onClose={() => setError(null)}>{error}</Alert>}

      {/* Stats Cards */}
      <div className="grid grid-cols-2 gap-4 md:grid-cols-4">
        <Card className="text-center">
          <div className="text-3xl font-bold text-gray-900">{stats.total}</div>
          <div className="text-sm text-gray-500">Total Applications</div>
        </Card>
        <Card className="text-center">
          <div className="text-3xl font-bold text-blue-600">{stats.active}</div>
          <div className="text-sm text-gray-500">Active</div>
        </Card>
        <Card className="text-center">
          <div className="text-3xl font-bold text-green-600">{stats.offers}</div>
          <div className="text-sm text-gray-500">Offers</div>
        </Card>
        <Card className="text-center">
          <div className="text-3xl font-bold text-red-600">{stats.rejected}</div>
          <div className="text-sm text-gray-500">Rejected</div>
        </Card>
      </div>

      {applications.length === 0 ? (
        <Card className="py-10 text-center">
          <BuildingOfficeIcon className="mx-auto mb-3 h-12 w-12 text-gray-300" />
          <h3 className="font-semibold text-gray-900">No personal applications yet</h3>
          <p className="mt-1 text-sm text-gray-500">
            Track jobs you applied to outside the placement portal, one at a time or from a CSV.
          </p>
          <div className="mt-5 flex flex-wrap justify-center gap-2">
            <Button onClick={handleOpenCreate}>
              <PlusIcon className="mr-2 h-4 w-4" />
              Add your first application
            </Button>
            <Button variant="secondary" onClick={() => setBulkUploadModal(true)}>
              <ArrowUpTrayIcon className="mr-2 h-4 w-4" />
              Import CSV
            </Button>
          </div>
        </Card>
      ) : (
        <KanbanBoard
          applications={applications}
          stages={stages}
          getStageId={(application) => application.status}
          getApplicationId={(application) => application._id}
          renderCard={renderApplicationCard}
          onDragEnd={handleStatusDrag}
          customDragHandle
          heading="Personal Applications"
          description="Drag a card by its handle to change status, or use the status menu on the card."
          toolbar={(
            <div className="flex gap-2">
              <Button variant="secondary" onClick={() => setBulkUploadModal(true)}>
                <ArrowUpTrayIcon className="mr-2 h-4 w-4" />
                Import
              </Button>
              <Button onClick={handleOpenCreate}>
                <PlusIcon className="mr-2 h-4 w-4" />
                Add
              </Button>
            </div>
          )}
        />
      )}

      {/* Create/Edit Modal */}
      <Modal
        isOpen={formModal.open}
        onClose={() => setFormModal({ open: false, mode: 'create', data: EMPTY_FORM })}
        title={formModal.mode === 'create' ? 'Add New Application' : 'Edit Application'}
        size="large"
      >
        <form onSubmit={handleSubmit}>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">
                Company Name *
              </label>
              <input
                type="text"
                value={formModal.data.companyName}
                onChange={(e) => handleFormChange('companyName', e.target.value)}
                className="w-full px-3 py-2 border border-gray-300 rounded-md focus:ring-indigo-500 focus:border-indigo-500"
                required
              />
            </div>

            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">
                Job Title *
              </label>
              <input
                type="text"
                value={formModal.data.jobTitle}
                onChange={(e) => handleFormChange('jobTitle', e.target.value)}
                className="w-full px-3 py-2 border border-gray-300 rounded-md focus:ring-indigo-500 focus:border-indigo-500"
                required
              />
            </div>

            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">
                Job URL
              </label>
              <input
                type="url"
                value={formModal.data.jobUrl}
                onChange={(e) => handleFormChange('jobUrl', e.target.value)}
                className="w-full px-3 py-2 border border-gray-300 rounded-md focus:ring-indigo-500 focus:border-indigo-500"
                placeholder="https://..."
              />
            </div>

            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">
                Location
              </label>
              <input
                type="text"
                value={formModal.data.location}
                onChange={(e) => handleFormChange('location', e.target.value)}
                className="w-full px-3 py-2 border border-gray-300 rounded-md focus:ring-indigo-500 focus:border-indigo-500"
                placeholder="City, Remote, etc."
              />
            </div>

            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">
                Salary/CTC
              </label>
              <input
                type="text"
                value={formModal.data.salary}
                onChange={(e) => handleFormChange('salary', e.target.value)}
                className="w-full px-3 py-2 border border-gray-300 rounded-md focus:ring-indigo-500 focus:border-indigo-500"
                placeholder="e.g., 4-6 LPA"
              />
            </div>

            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">
                Application Date *
              </label>
              <input
                type="date"
                value={formModal.data.applicationDate}
                onChange={(e) => handleFormChange('applicationDate', e.target.value)}
                className="w-full px-3 py-2 border border-gray-300 rounded-md focus:ring-indigo-500 focus:border-indigo-500"
                required
              />
            </div>

            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">
                Status
              </label>
              <select
                value={formModal.data.status}
                onChange={(e) => handleFormChange('status', e.target.value)}
                className="w-full px-3 py-2 border border-gray-300 rounded-md focus:ring-indigo-500 focus:border-indigo-500"
              >
                {STATUS_OPTIONS.map(opt => (
                  <option key={opt.value} value={opt.value}>{opt.label}</option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">
                Source
              </label>
              <input
                type="text"
                value={formModal.data.source}
                onChange={(e) => handleFormChange('source', e.target.value)}
                className="w-full px-3 py-2 border border-gray-300 rounded-md focus:ring-indigo-500 focus:border-indigo-500"
                placeholder="LinkedIn, Naukri, Referral, etc."
              />
            </div>
          </div>

          <div className="mt-4">
            <label className="block text-sm font-medium text-gray-700 mb-1">
              Notes
            </label>
            <textarea
              value={formModal.data.notes}
              onChange={(e) => handleFormChange('notes', e.target.value)}
              rows={3}
              className="w-full px-3 py-2 border border-gray-300 rounded-md focus:ring-indigo-500 focus:border-indigo-500"
              placeholder="Any additional notes about this application..."
            />
          </div>

          <div className="flex justify-end gap-3 mt-6">
            <Button
              type="button"
              variant="secondary"
              onClick={() => setFormModal({ open: false, mode: 'create', data: EMPTY_FORM })}
            >
              Cancel
            </Button>
            <Button type="submit" disabled={saving}>
              {saving ? 'Saving...' : formModal.mode === 'create' ? 'Add Application' : 'Save Changes'}
            </Button>
          </div>
        </form>
      </Modal>

      {/* Delete Confirmation Modal */}
      <Modal
        isOpen={deleteModal.open}
        onClose={() => setDeleteModal({ open: false, application: null })}
        title="Delete Application"
        size="small"
      >
        <p className="text-gray-600 mb-6">
          Are you sure you want to delete your application to{' '}
          <strong>{deleteModal.application?.company?.name || deleteModal.application?.companyName}</strong> for{' '}
          <strong>{deleteModal.application?.jobTitle}</strong>?
        </p>
        <div className="flex justify-end gap-3">
          <Button
            variant="secondary"
            onClick={() => setDeleteModal({ open: false, application: null })}
          >
            Cancel
          </Button>
          <Button
            variant="danger"
            onClick={handleDelete}
            disabled={saving}
          >
            {saving ? 'Deleting...' : 'Delete'}
          </Button>
        </div>
      </Modal>

      {/* Bulk Upload Modal */}
      <BulkUploadModal
        isOpen={bulkUploadModal}
        onClose={() => setBulkUploadModal(false)}
        type="selfApplications"
        onSuccess={() => {
          fetchApplications({ silent: true });
          setBulkUploadModal(false);
        }}
      />
    </div>
  );
}

export default SelfApplications;
