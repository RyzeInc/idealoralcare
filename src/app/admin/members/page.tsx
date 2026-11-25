'use client';

import { useState, useEffect } from 'react';
import Link from 'next/link';
import { Search, Eye, Edit, Trash2, X, Clock, Send, CreditCard, Plus, Download, CheckSquare, Square, UserX, ExternalLink, AlertTriangle, CheckCircle2, ChevronUp, ChevronDown, ChevronsUpDown, EyeOff } from 'lucide-react';
import { useQuery, useMutation, useAction } from 'convex/react';
import { api } from '@/convex/_generated/api';
import { Id } from '@/convex/_generated/dataModel';
import { useToast, Breadcrumbs, StatusBadge, SkeletonTable, RequiredMark } from '@/components/admin/ui';
import { formatDate, formatDateTime, formatPhone, formatCurrency, resolveMemberFacingId } from '@/lib/admin-format';

const ALL_STATUSES = ['lead', 'eligible', 'enrolling', 'active', 'inactive', 'terminated', 'declined'] as const;
const PAGE_SIZE = 25;

// Census Template required-field check (mirrors validateRequiredFields in eligibility.ts)
// groupCode is not stored on the member profile directly, so it's excluded from the list check.
const CENSUS_FIELDS: { key: string; label: string; get: (m: any) => boolean }[] = [
  { key: 'firstName',       label: 'First Name',      get: (m) => !!m.firstName },
  { key: 'lastName',        label: 'Last Name',       get: (m) => !!m.lastName },
  { key: 'careingtonId',    label: 'Unique ID',       get: (m) => !!m.careingtonUniqueId },
  { key: 'seqNum',          label: 'Sequence #',      get: (m) => !!m.careingtonSeqNum },
  { key: 'addrLine1',       label: 'Address Line 1',  get: (m) => !!m.address?.line1 },
  { key: 'city',            label: 'City',            get: (m) => !!m.address?.city },
  { key: 'state',           label: 'State',           get: (m) => !!m.address?.state },
  { key: 'zip',             label: 'Zip',             get: (m) => !!m.address?.postalCode },
  { key: 'email',           label: 'Email',           get: (m) => !!m.email },
  { key: 'dob',             label: 'Date of Birth',   get: (m) => !!m.dateOfBirth },
  { key: 'effectiveDate',   label: 'Effective Date',  get: (m) => !!m.effectiveDate },
];

function getMissingFields(member: any): string[] {
  return CENSUS_FIELDS.filter((f) => !f.get(member)).map((f) => f.label);
}

// Members who can be sent a Clerk welcome/set-password email: haven't linked
// a Clerk account yet, aren't a dependent (dependents share the primary's
// email and are activated when the primary accepts), and are still in an
// active-ish pre-registration status.
const UNREGISTERED_STATUSES = new Set(['lead', 'eligible', 'enrolling']);
function needsWelcomeEmail(member: any): boolean {
  return (
    !!member.email &&
    !member.customerId &&
    member.memberRole !== 'dependent' &&
    UNREGISTERED_STATUSES.has(member.memberType)
  );
}

function SortIcon({ active, dir }: { active: boolean; dir: 'asc' | 'desc' }) {
  if (!active) return <ChevronsUpDown size={12} className="text-slate-300" />;
  return dir === 'asc'
    ? <ChevronUp size={12} className="text-blue-600" />
    : <ChevronDown size={12} className="text-blue-600" />;
}

function exportCSV(members: any[]) {
  const headers = [
    'Member ID', 'Subscriber ID', 'Organization Code', 'First Name', 'Last Name',
    'Email', 'Phone', 'Status', 'Subscription Status', 'Subscription Cadence',
    'Pending Downgrade', 'Downgrade Effective', 'Careington Unique ID', 'Toothlens Member ID',
    'DOB', 'Enrolled', 'Representative', 'Rep Code', 'Agency',
  ];
  const rows = members.map((m) => [
    m.memberId,
    m.subscriberId ?? '',
    m.organizationCode ?? '',
    m.firstName ?? '',
    m.lastName ?? '',
    m.email ?? '',
    m.phone ?? '',
    m.memberType,
    m.subscriptionStatus ?? '',
    m.subscriptionCadence ?? '',
    m.pendingDowngrade ? (m.pendingDowngrade.targetCadence ?? 'yes') : '',
    m.pendingDowngrade?.effectiveDate ?? '',
    m.careingtonUniqueId ?? '',
    m.toothlensMemberId ?? '',
    m.dateOfBirth ?? '',
    m.enrolledAt ? formatDate(m.enrolledAt) : '',
    m.attributedRepName ?? '',
    m.attributedRepCode ?? '',
    m.attributedAgencyName ?? '',
  ]);
  const csv = [headers, ...rows]
    .map((r) => r.map((v: any) => `"${String(v).replace(/"/g, '""')}"`).join(','))
    .join('\n');
  const blob = new Blob([csv], { type: 'text/csv' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = 'members.csv'; a.click();
  URL.revokeObjectURL(url);
}

export default function MembersAdmin() {
  const toast = useToast();
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedStatus, setSelectedStatus] = useState<string | undefined>(undefined);
  const [selectedGroupId, setSelectedGroupId] = useState<string | undefined>(undefined);
  const [currentPage, setCurrentPage] = useState(0);
  const [selectedMemberId, setSelectedMemberId] = useState<Id<'memberProfiles'> | null>(null);
  const [isEditMode, setIsEditMode] = useState(false);
  const [editForm, setEditForm] = useState({ firstName: '', lastName: '', email: '', phone: '', dateOfBirth: '' });
  const [showStatusModal, setShowStatusModal] = useState(false);
  const [statusTarget, setStatusTarget] = useState<{ id: Id<'memberProfiles'>; name: string; current: string } | null>(null);
  const [newStatus, setNewStatus] = useState('');
  const [statusReason, setStatusReason] = useState('');
  const [noteContent, setNoteContent] = useState('');
  const [noteType, setNoteType] = useState<string>('general');
  const [checkedIds, setCheckedIds] = useState<Set<string>>(new Set());
  const [showBulkModal, setShowBulkModal] = useState(false);
  const [bulkStatus, setBulkStatus] = useState('');
  const [resendingMemberId, setResendingMemberId] = useState<string | null>(null);
  const [resendingPacketId, setResendingPacketId] = useState<string | null>(null);
  const [isBulkResending, setIsBulkResending] = useState(false);
  const [showAddModal, setShowAddModal] = useState(false);
  const [addForm, setAddForm] = useState({ groupId: '', firstName: '', lastName: '', email: '', phone: '', dateOfBirth: '', memberType: 'eligible', employeeType: '' });
  const [showMissingOnly, setShowMissingOnly] = useState(false);
  const [showTerminated, setShowTerminated] = useState(false);
  const [sortKey, setSortKey] = useState<'name' | 'email' | 'memberId' | 'memberType' | null>(null);
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('asc');

  const toggleSort = (key: 'name' | 'email' | 'memberId' | 'memberType') => {
    if (sortKey === key) {
      setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortKey(key);
      setSortDir('asc');
    }
    setCurrentPage(0);
  };

  // ESC closes any open modal
  useEffect(() => {
    if (!showAddModal && !showBulkModal && !showStatusModal) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (showAddModal) setShowAddModal(false);
      if (showBulkModal) setShowBulkModal(false);
      if (showStatusModal) { setShowStatusModal(false); setStatusTarget(null); }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [showAddModal, showBulkModal, showStatusModal]);

  const membersRaw = useQuery(api.admin.members.getAllMembers, {});
  const members = membersRaw ?? [];
  const isLoadingMembers = membersRaw === undefined;
  const groups = useQuery(api.admin.hierarchy.getAllGroups) || [];
  const memberDetail = useQuery(
    api.admin.members.getMemberDetail,
    selectedMemberId ? { memberId: selectedMemberId } : 'skip'
  );
  const updateStatus = useMutation(api.admin.members.updateMemberStatus);
  const removeMember = useMutation(api.admin.members.removeMember);
  const addNote = useMutation(api.admin.members.addMemberNote);
  const createMember = useMutation(api.admin.members.createAdminMember);
  const updateProfile = useMutation(api.admin.members.updateMemberProfile);
  const bulkUpdate = useMutation(api.admin.members.bulkUpdateMemberStatus);
  const termListBillMember = useMutation(api.admin.members.termListBillMember);
  const sendReenrollLink = useAction((api as any).admin.members.sendReenrollmentLink);
  const resendWelcomeEmail = useAction(api.admin.eligibilityProvisioning.resendInvite);
  const bulkResendWelcomeEmails = useAction(api.admin.eligibilityProvisioning.bulkResendWelcomeEmails);
  const resendMemberPacket = useAction((api as any).admin.notifications.resendMemberPacket);

  const filteredMembers = members.filter((member: any) => {
    const memberName = `${member.firstName || ''} ${member.lastName || ''}`.toLowerCase();
    const matchesSearch = memberName.includes(searchQuery.toLowerCase()) ||
      (member.email || '').toLowerCase().includes(searchQuery.toLowerCase()) ||
      (member.memberId || '').includes(searchQuery);
    const matchesStatus = !selectedStatus || member.memberType === selectedStatus;
    const matchesGroup = !selectedGroupId || member.groupId === selectedGroupId;
    const matchesMissing = !showMissingOnly || getMissingFields(member).length > 0;
    // Hide terminated members unless explicitly toggled on or filtered for
    const matchesTerminated = showTerminated || selectedStatus === 'terminated' || member.memberType !== 'terminated';
    return matchesSearch && matchesStatus && matchesGroup && matchesMissing && matchesTerminated;
  });

  // Apply sorting
  if (sortKey) {
    const dir = sortDir === 'asc' ? 1 : -1;
    filteredMembers.sort((a: any, b: any) => {
      let av: string; let bv: string;
      if (sortKey === 'name') {
        av = `${a.firstName ?? ''} ${a.lastName ?? ''}`.toLowerCase();
        bv = `${b.firstName ?? ''} ${b.lastName ?? ''}`.toLowerCase();
      } else {
        av = (a[sortKey] ?? '').toString().toLowerCase();
        bv = (b[sortKey] ?? '').toString().toLowerCase();
      }
      return av < bv ? -1 * dir : av > bv ? 1 * dir : 0;
    });
  }

  const unregisteredInView = filteredMembers.filter(needsWelcomeEmail);

  // Census validation stats across ALL members (not just filtered)
  const totalMembersCount = (members as any[]).length;
  const membersWithIssues = (members as any[]).filter((m) => getMissingFields(m).length > 0);
  const issueCount = membersWithIssues.length;
  const completeCount = totalMembersCount - issueCount;

  const totalPages = Math.ceil(filteredMembers.length / PAGE_SIZE);
  const pagedMembers = filteredMembers.slice(currentPage * PAGE_SIZE, (currentPage + 1) * PAGE_SIZE);
  const allPageChecked = pagedMembers.length > 0 && pagedMembers.every((m: any) => checkedIds.has(m._id));
  const someChecked = checkedIds.size > 0;

  const toggleCheck = (id: string) => {
    setCheckedIds((prev) => { const next = new Set(prev); if (next.has(id)) next.delete(id); else next.add(id); return next; });
  };

  const toggleAllPage = () => {
    if (allPageChecked) {
      setCheckedIds((prev) => { const next = new Set(prev); pagedMembers.forEach((m: any) => next.delete(m._id)); return next; });
    } else {
      setCheckedIds((prev) => { const next = new Set(prev); pagedMembers.forEach((m: any) => next.add(m._id)); return next; });
    }
  };

  const handleStatusChange = async () => {
    if (!statusTarget || !newStatus) return;
    try {
      await updateStatus({
        memberId: statusTarget.id,
        newStatus: newStatus as any,
        reason: statusReason || undefined,
      });
      setShowStatusModal(false);
      setStatusTarget(null);
      setNewStatus('');
      setStatusReason('');
      toast.success('Status updated', `${statusTarget.name} → ${newStatus}`);
    } catch (err) {
      toast.fromError(err, 'Could not update status');
    }
  };

  const handleDelete = async (id: Id<'memberProfiles'>, name: string) => {
    if (!confirm(`Terminate member "${name}"? This marks them as terminated.`)) return;
    try {
      await removeMember({ memberId: id, reason: 'Removed via admin panel' });
      toast.success('Member terminated', name);
    } catch (err) {
      toast.fromError(err, 'Could not terminate member');
    }
  };

  const handleAddNote = async () => {
    if (!selectedMemberId || !noteContent.trim()) return;
    try {
      await addNote({
        memberId: selectedMemberId,
        content: noteContent.trim(),
        noteType: noteType as any,
      });
      setNoteContent('');
      toast.success('Note added');
    } catch (err) {
      toast.fromError(err, 'Could not add note');
    }
  };

  const handleAddMember = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!addForm.groupId || !addForm.firstName || !addForm.lastName) {
      toast.warning('Missing required fields', 'Group, first name, and last name are required.');
      return;
    }
    try {
      await createMember({
        groupId: addForm.groupId as Id<'groups'>,
        firstName: addForm.firstName,
        lastName: addForm.lastName,
        email: addForm.email || undefined,
        phone: addForm.phone || undefined,
        dateOfBirth: addForm.dateOfBirth || undefined,
        memberType: addForm.memberType as any,
        employeeType: addForm.employeeType as any || undefined,
      });
      setShowAddModal(false);
      setAddForm({ groupId: '', firstName: '', lastName: '', email: '', phone: '', dateOfBirth: '', memberType: 'eligible', employeeType: '' });
      toast.success('Member created', `${addForm.firstName} ${addForm.lastName}`);
    } catch (err) {
      toast.fromError(err, 'Could not create member');
    }
  };

  const openEdit = () => {
    if (!memberDetail) return;
    setEditForm({
      firstName: memberDetail.member.firstName ?? '',
      lastName: memberDetail.member.lastName ?? '',
      email: memberDetail.member.email ?? '',
      phone: memberDetail.member.phone ?? '',
      dateOfBirth: memberDetail.member.dateOfBirth ?? '',
    });
    setIsEditMode(true);
  };

  const handleSaveEdit = async () => {
    if (!selectedMemberId) return;
    try {
      await updateProfile({
        memberId: selectedMemberId,
        firstName: editForm.firstName || undefined,
        lastName: editForm.lastName || undefined,
        email: editForm.email || undefined,
        phone: editForm.phone || undefined,
        dateOfBirth: editForm.dateOfBirth || undefined,
      });
      setIsEditMode(false);
      toast.success('Member updated');
    } catch (err) {
      toast.fromError(err, 'Could not save changes');
    }
  };

  const handleBulkUpdate = async () => {
    if (!bulkStatus || checkedIds.size === 0) return;
    try {
      const result = await bulkUpdate({
        memberIds: [...checkedIds] as Id<'memberProfiles'>[],
        newStatus: bulkStatus as any,
        reason: 'Bulk update via admin',
      });
      setShowBulkModal(false);
      setCheckedIds(new Set());
      setBulkStatus('');
      if (result.succeeded === result.total) {
        toast.success('Bulk update complete', `Updated ${result.succeeded} of ${result.total} members.`);
      } else {
        toast.warning('Bulk update partial', `Updated ${result.succeeded} of ${result.total} members. ${result.total - result.succeeded} failed.`);
      }
    } catch (err) {
      toast.fromError(err, 'Bulk update failed');
    }
  };

  const handleResendWelcome = async (memberId: string, name: string) => {
    setResendingMemberId(memberId);
    try {
      await resendWelcomeEmail({ memberProfileId: memberId as Id<'memberProfiles'> });
      toast.success('Welcome email sent', `Set-password email sent to ${name}`);
    } catch (err) {
      toast.fromError(err, 'Could not send welcome email');
    } finally {
      setResendingMemberId(null);
    }
  };

  const handleResendPacket = async (memberId: string, name: string) => {
    setResendingPacketId(memberId);
    try {
      const result = await resendMemberPacket({ memberId: memberId as Id<'memberProfiles'> });
      const programLabel = result.program === 'essentials' ? 'Essentials' : result.program === 'balance-for-life' ? 'Balance for Life' : result.program === 'rx' ? 'AssureVantage Rx' : 'Oral Care';
      toast.success('Packet sent', `${programLabel} packet re-sent to ${result.to}`);
    } catch (err) {
      toast.fromError(err, `Could not re-send packet to ${name}`);
    } finally {
      setResendingPacketId(null);
    }
  };

  const selectAllUnregistered = () => {
    setCheckedIds(new Set(filteredMembers.filter(needsWelcomeEmail).map((m: any) => m._id)));
  };

  const handleBulkResendWelcome = async () => {
    const targets = members.filter((m: any) => checkedIds.has(m._id) && needsWelcomeEmail(m));
    if (targets.length === 0) {
      toast.warning('Nothing to send', 'None of the selected members are pending registration.');
      return;
    }
    setIsBulkResending(true);
    try {
      const result = await bulkResendWelcomeEmails({
        memberIds: targets.map((m: any) => m._id) as Id<'memberProfiles'>[],
      });
      setCheckedIds(new Set());
      if (result.failed === 0) {
        toast.success('Welcome emails sent', `Resent to ${result.succeeded} of ${result.attempted} member(s).`);
      } else {
        toast.warning(
          `Sent ${result.succeeded} of ${result.attempted}`,
          `${result.failed} failed — e.g. ${result.errors[0]?.email}: ${result.errors[0]?.message}`
        );
      }
    } catch (err) {
      toast.fromError(err, 'Bulk resend failed');
    } finally {
      setIsBulkResending(false);
    }
  };

  return (
    <div className="space-y-6">
      <Breadcrumbs items={[{ label: 'Members' }]} />
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-3xl font-bold text-slate-900">Members</h1>
          <p className="text-slate-600">Manage member profiles and enrollment status</p>
        </div>
        <div className="flex gap-2">
          <button
            onClick={() => exportCSV(filteredMembers)}
            className="flex items-center gap-2 px-3 py-2 text-sm border border-slate-300 rounded-lg hover:bg-slate-50"
          >
            <Download size={15} />
            Export CSV
          </button>
          <button
            onClick={() => setShowAddModal(true)}
            className="flex items-center gap-2 px-4 py-2 text-sm bg-blue-600 text-white rounded-lg hover:bg-blue-700"
          >
            <Plus size={15} />
            Add Member
          </button>
        </div>
      </div>

      {/* Census completeness summary */}
      {totalMembersCount > 0 && (
        <div className="grid grid-cols-3 gap-4">
          <div className="bg-white border border-slate-200 rounded-xl px-5 py-4 flex items-center gap-4">
            <div className="p-2 bg-slate-100 rounded-lg"><CheckCircle2 size={20} className="text-slate-500" /></div>
            <div>
              <p className="text-2xl font-bold text-slate-900">{totalMembersCount}</p>
              <p className="text-xs text-slate-500 mt-0.5">Total Members</p>
            </div>
          </div>
          <div
            className={`border rounded-xl px-5 py-4 flex items-center gap-4 cursor-pointer transition-colors ${showMissingOnly ? 'bg-red-50 border-red-300' : 'bg-white border-slate-200 hover:border-red-200'}`}
            onClick={() => { setShowMissingOnly((v) => !v); setCurrentPage(0); }}
          >
            <div className={`p-2 rounded-lg ${issueCount > 0 ? 'bg-red-100' : 'bg-green-100'}`}>
              <AlertTriangle size={20} className={issueCount > 0 ? 'text-red-600' : 'text-green-600'} />
            </div>
            <div>
              <p className={`text-2xl font-bold ${issueCount > 0 ? 'text-red-700' : 'text-green-700'}`}>{issueCount}</p>
              <p className="text-xs text-slate-500 mt-0.5">
                Missing Census Fields {showMissingOnly ? <span className="font-semibold text-red-600">(filtered)</span> : <span className="text-slate-400">— click to filter</span>}
              </p>
            </div>
          </div>
          <div className="bg-white border border-slate-200 rounded-xl px-5 py-4 flex items-center gap-4">
            <div className="p-2 bg-green-100 rounded-lg"><CheckCircle2 size={20} className="text-green-600" /></div>
            <div>
              <p className="text-2xl font-bold text-green-700">{completeCount}</p>
              <p className="text-xs text-slate-500 mt-0.5">
                Complete Records {totalMembersCount > 0 && <span className="text-slate-400">({Math.round(completeCount / totalMembersCount * 100)}%)</span>}
              </p>
            </div>
          </div>
        </div>
      )}

      {/* Search & Filter */}
      <div className="flex gap-4 flex-wrap">
        <div className="flex-1 min-w-64 relative">
          <Search className="absolute left-3 top-1/2 transform -translate-y-1/2 text-slate-400" size={18} />
          <input
            type="text"
            placeholder="Search by name, email, or member ID..."
            value={searchQuery}
            onChange={(e) => { setSearchQuery(e.target.value); setCurrentPage(0); }}
            className="w-full pl-10 pr-4 py-2 border border-slate-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-transparent"
          />
        </div>
        <select
          value={selectedStatus || ''}
          onChange={(e) => { setSelectedStatus(e.target.value || undefined); setCurrentPage(0); }}
          className="px-4 py-2 border border-slate-300 rounded-lg focus:ring-2 focus:ring-blue-500"
        >
          <option value="">All Statuses</option>
          {ALL_STATUSES.map(s => <option key={s} value={s}>{s.charAt(0).toUpperCase() + s.slice(1)}</option>)}
        </select>
        <select
          value={selectedGroupId || ''}
          onChange={(e) => { setSelectedGroupId(e.target.value || undefined); setCurrentPage(0); }}
          className="px-4 py-2 border border-slate-300 rounded-lg focus:ring-2 focus:ring-blue-500"
        >
          <option value="">All Organizations</option>
          {(groups as any[]).map((g) => <option key={g._id} value={g._id}>{g.name}</option>)}
        </select>
        <button
          onClick={() => { setShowTerminated((v) => !v); setCurrentPage(0); }}
          className={`flex items-center gap-1.5 px-4 py-2 text-sm border rounded-lg transition-colors ${
            showTerminated
              ? 'border-red-300 bg-red-50 text-red-700 hover:bg-red-100'
              : 'border-slate-300 text-slate-600 hover:bg-slate-50'
          }`}
          title={showTerminated ? 'Hide terminated members' : 'Show terminated members'}
        >
          {showTerminated ? <Eye size={16} /> : <EyeOff size={16} />}
          {showTerminated ? 'Showing terminated' : 'Terminated hidden'}
        </button>
        {unregisteredInView.length > 0 && (
          <button
            onClick={selectAllUnregistered}
            className="flex items-center gap-1.5 px-4 py-2 text-sm border border-amber-300 bg-amber-50 text-amber-800 rounded-lg hover:bg-amber-100"
            title="Select every member in the current view who hasn't registered a Clerk account yet"
          >
            <Send size={16} />
            Select all not registered ({unregisteredInView.length})
          </button>
        )}
      </div>

      {/* Bulk action bar */}
      {someChecked && (
        <div className="flex items-center gap-3 px-4 py-2 bg-blue-50 border border-blue-200 rounded-lg">
          <span className="text-sm font-medium text-blue-800">{checkedIds.size} selected</span>
          <button onClick={() => setShowBulkModal(true)} className="px-3 py-1 text-xs bg-blue-600 text-white rounded hover:bg-blue-700">
            Bulk Status Change
          </button>
          <button
            onClick={handleBulkResendWelcome}
            disabled={isBulkResending}
            className="px-3 py-1 text-xs bg-emerald-600 text-white rounded hover:bg-emerald-700 disabled:opacity-50"
          >
            {isBulkResending ? 'Sending…' : 'Resend Welcome Emails'}
          </button>
          <button onClick={() => setCheckedIds(new Set())} className="text-xs text-blue-600 hover:underline">
            Clear selection
          </button>
        </div>
      )}

      <div className="flex gap-6">
        {/* Members Table */}
        <div className={`bg-white rounded-lg shadow overflow-hidden ${selectedMemberId ? 'flex-1' : 'w-full'}`}>
          <div className="overflow-x-auto">
          <table className="w-full">
            <thead className="bg-slate-50 border-b border-slate-200">
              <tr>
                <th className="px-4 py-3 w-10">
                  <button onClick={toggleAllPage} className="text-slate-400 hover:text-slate-600">
                    {allPageChecked ? <CheckSquare size={16} className="text-blue-600" /> : <Square size={16} />}
                  </button>
                </th>
                <th className="px-6 py-3 text-left text-sm font-semibold text-slate-900">
                  <button onClick={() => toggleSort('name')} className="inline-flex items-center gap-1 hover:text-blue-600">
                    Name <SortIcon active={sortKey === 'name'} dir={sortDir} />
                  </button>
                </th>
                <th className="px-6 py-3 text-left text-sm font-semibold text-slate-900">
                  <button onClick={() => toggleSort('email')} className="inline-flex items-center gap-1 hover:text-blue-600">
                    Email <SortIcon active={sortKey === 'email'} dir={sortDir} />
                  </button>
                </th>
                <th className="px-6 py-3 text-left text-sm font-semibold text-slate-900">
                  <button onClick={() => toggleSort('memberId')} className="inline-flex items-center gap-1 hover:text-blue-600">
                    Member ID <SortIcon active={sortKey === 'memberId'} dir={sortDir} />
                  </button>
                </th>
                <th className="px-6 py-3 text-left text-sm font-semibold text-slate-900">
                  <button onClick={() => toggleSort('memberType')} className="inline-flex items-center gap-1 hover:text-blue-600">
                    Status <SortIcon active={sortKey === 'memberType'} dir={sortDir} />
                  </button>
                </th>
                <th className="px-6 py-3 text-left text-sm font-semibold text-slate-900">Representative</th>
                <th className="px-6 py-3 text-left text-sm font-semibold text-slate-900">Subscription</th>
                <th className="px-6 py-3 text-right text-sm font-semibold text-slate-900">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200">
              {isLoadingMembers ? (
                <tr>
                  <td colSpan={8} className="px-0 py-0">
                    <SkeletonTable rows={6} cols={8} />
                  </td>
                </tr>
              ) : pagedMembers.length === 0 ? (
                <tr>
                  <td colSpan={8} className="px-6 py-8 text-center text-slate-500">No members found</td>
                </tr>
              ) : (
                pagedMembers.map((member: any) => (
                  <tr key={member._id} className={`hover:bg-slate-50 cursor-pointer ${selectedMemberId === member._id ? 'bg-blue-50' : ''}`}
                    onClick={() => { setSelectedMemberId(member._id); setIsEditMode(false); }}>
                    <td className="px-4 py-4" onClick={(e) => e.stopPropagation()}>
                      <button onClick={() => toggleCheck(member._id)} className="text-slate-400 hover:text-slate-600">
                        {checkedIds.has(member._id) ? <CheckSquare size={16} className="text-blue-600" /> : <Square size={16} />}
                      </button>
                    </td>
                    <td className="px-6 py-4 font-medium text-slate-900">{member.firstName} {member.lastName}</td>
                    <td className="px-6 py-4 text-slate-600 text-sm">{member.email}</td>
                    <td className="px-6 py-4 text-slate-600 font-mono text-sm">{resolveMemberFacingId(member.memberId, member.careingtonUniqueId)}</td>
                    <td className="px-6 py-4">
                      <StatusBadge status={member.memberType} size="md" />
                    </td>
                    <td className="px-6 py-4 text-sm">
                      {member.attributedRepName ? (
                        <div className="flex flex-col">
                          <span className="text-slate-900">{member.attributedRepName}</span>
                          <span className="text-xs text-slate-500">
                            {member.attributedRepCode ? `${member.attributedRepCode}` : ''}
                            {member.attributedAgencyName ? `${member.attributedRepCode ? ' · ' : ''}${member.attributedAgencyName}` : ''}
                          </span>
                        </div>
                      ) : (
                        <span className="text-slate-400 text-xs">—</span>
                      )}
                    </td>
                    <td className="px-6 py-4 text-sm">
                      {member.subscriptionStatus ? (
                        <div className="flex flex-col gap-1">
                          <span className={`inline-flex items-center px-2 py-0.5 rounded-full text-xs font-medium ${
                            member.subscriptionStatus === 'active' ? 'bg-green-100 text-green-800' :
                            member.subscriptionStatus === 'past_due' ? 'bg-amber-100 text-amber-800' :
                            member.subscriptionStatus === 'canceled' ? 'bg-slate-100 text-slate-700' :
                            'bg-slate-100 text-slate-700'
                          }`}>{member.subscriptionStatus}{member.subscriptionCadence ? ` · ${member.subscriptionCadence}` : ''}</span>
                          {member.pendingDowngrade && (
                            <span className="inline-flex items-center px-2 py-0.5 rounded-full text-xs font-medium bg-amber-50 text-amber-800 border border-amber-200" title={`Downgrade to ${member.pendingDowngrade.targetCadence ?? 'lower tier'} on ${member.pendingDowngrade.effectiveDate ?? 'period end'}`}>
                              ↓ Pending downgrade
                            </span>
                          )}
                        </div>
                      ) : (
                        <span className="text-slate-400 text-xs">—</span>
                      )}
                    </td>
                    <td className="px-6 py-4 text-right">
                      <div className="flex gap-1 justify-end" onClick={e => e.stopPropagation()}>
                        <button onClick={() => { setSelectedMemberId(member._id); setIsEditMode(false); }} className="p-2 hover:bg-blue-100 rounded text-blue-600" title="View">
                          <Eye size={16} />
                        </button>
                        {needsWelcomeEmail(member) && (
                          <button
                            onClick={() => handleResendWelcome(member._id, `${member.firstName} ${member.lastName}`)}
                            disabled={resendingMemberId === member._id}
                            className="p-2 hover:bg-emerald-100 rounded text-emerald-600 disabled:opacity-50"
                            title="Resend welcome / set-password email"
                          >
                            <Send size={16} />
                          </button>
                        )}
                        <button onClick={() => {
                          setStatusTarget({ id: member._id, name: `${member.firstName} ${member.lastName}`, current: member.memberType });
                          setNewStatus('');
                          setShowStatusModal(true);
                        }} className="p-2 hover:bg-slate-200 rounded" title="Change Status">
                          <Edit size={16} />
                        </button>
                        <button onClick={() => handleDelete(member._id, `${member.firstName} ${member.lastName}`)} className="p-2 hover:bg-red-100 rounded text-red-600" title="Terminate">
                          <Trash2 size={16} />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
          </div>
          <div className="px-6 py-3 border-t border-slate-200 flex items-center justify-between text-sm text-slate-600">
            <span>Showing {filteredMembers.length === 0 ? 0 : currentPage * PAGE_SIZE + 1}–{Math.min((currentPage + 1) * PAGE_SIZE, filteredMembers.length)} of {filteredMembers.length} members</span>
            {totalPages > 1 && (
              <div className="flex items-center gap-2">
                <button onClick={() => setCurrentPage((p) => Math.max(0, p - 1))} disabled={currentPage === 0} className="px-3 py-1 border border-slate-300 rounded hover:bg-slate-50 disabled:opacity-40">Previous</button>
                <span>Page {currentPage + 1} of {totalPages}</span>
                <button onClick={() => setCurrentPage((p) => Math.min(totalPages - 1, p + 1))} disabled={currentPage >= totalPages - 1} className="px-3 py-1 border border-slate-300 rounded hover:bg-slate-50 disabled:opacity-40">Next</button>
              </div>
            )}
          </div>
        </div>

        {/* Detail Drawer */}
        {selectedMemberId && memberDetail && (
          <div className="w-96 bg-white rounded-lg shadow overflow-y-auto max-h-[calc(100vh-200px)] flex-shrink-0">
            <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between sticky top-0 bg-white z-10">
              <h3 className="font-semibold text-slate-900">Member Detail</h3>
              <div className="flex items-center gap-1">
                {!isEditMode && (
                  <>
                    <Link
                      href={`/admin/members/${selectedMemberId}`}
                      className="p-1 hover:bg-slate-100 rounded text-slate-600"
                      title="Open Member Workspace"
                    >
                      <ExternalLink size={15} />
                    </Link>
                    <button onClick={openEdit} className="p-1 hover:bg-slate-100 rounded text-blue-600" title="Edit profile">
                      <Edit size={15} />
                    </button>
                  </>
                )}
                <button onClick={() => { setSelectedMemberId(null); setIsEditMode(false); }} className="p-1 hover:bg-slate-100 rounded">
                  <X size={16} />
                </button>
              </div>
            </div>

            <div className="px-6 pt-4">
              <Link href={`/admin/members/${selectedMemberId}`} className="block rounded-lg bg-teal-700 px-4 py-3 text-center text-sm font-semibold text-white hover:bg-teal-800">Open member workspace →</Link>
            </div>
            {/* Profile */}
            <div className="px-6 py-4 border-b border-slate-100">
              <h4 className="text-lg font-semibold text-slate-900">
                {memberDetail.member.firstName} {memberDetail.member.lastName}
              </h4>
              {isEditMode ? (
                <div className="mt-3 space-y-2">
                  {(['firstName', 'lastName', 'email', 'phone', 'dateOfBirth'] as const).map((field) => (
                    <div key={field}>
                      <label className="text-xs text-slate-500">{field === 'dateOfBirth' ? 'Date of Birth' : field === 'firstName' ? 'First Name' : field === 'lastName' ? 'Last Name' : field.charAt(0).toUpperCase() + field.slice(1)}</label>
                      <input
                        type={field === 'dateOfBirth' ? 'date' : 'text'}
                        value={editForm[field]}
                        onChange={(e) => setEditForm((prev) => ({ ...prev, [field]: e.target.value }))}
                        className="w-full mt-0.5 px-2 py-1.5 text-sm border border-slate-300 rounded"
                      />
                    </div>
                  ))}
                  <div className="flex gap-2 pt-1">
                    <button onClick={handleSaveEdit} className="flex-1 px-3 py-2 text-sm bg-blue-600 text-white rounded-lg hover:bg-blue-700">Save</button>
                    <button onClick={() => setIsEditMode(false)} className="flex-1 px-3 py-2 text-sm border border-slate-300 rounded-lg hover:bg-slate-50">Cancel</button>
                  </div>
                </div>
              ) : (
                <>
                  <dl className="mt-3 space-y-2 text-sm">
                    <div className="flex justify-between"><dt className="text-slate-500">Email</dt><dd className="font-medium">{memberDetail.member.email || '—'}</dd></div>
                    <div className="flex justify-between"><dt className="text-slate-500">Member ID</dt><dd className="font-mono font-medium">{resolveMemberFacingId(memberDetail.member.memberId, memberDetail.member.careingtonUniqueId)}</dd></div>
                    <div className="flex justify-between"><dt className="text-slate-500">Internal ID</dt><dd className="font-mono text-slate-500">{memberDetail.member.memberId}</dd></div>
                    <div className="flex justify-between"><dt className="text-slate-500">Status</dt><dd><StatusBadge status={memberDetail.member.memberType} /></dd></div>
                    <div className="flex justify-between"><dt className="text-slate-500">Phone</dt><dd>{formatPhone(memberDetail.member.phone) || '—'}</dd></div>
                    <div className="flex justify-between"><dt className="text-slate-500">DOB</dt><dd>{memberDetail.member.dateOfBirth || '—'}</dd></div>
                    <div className="flex justify-between"><dt className="text-slate-500">Enrolled</dt><dd>{formatDate(memberDetail.member.enrolledAt)}</dd></div>
                    {memberDetail.member.employeeType && (
                      <div className="flex justify-between"><dt className="text-slate-500">Employee Type</dt><dd className="capitalize">{memberDetail.member.employeeType.replace('_', '-')}</dd></div>
                    )}
                    {memberDetail.member.listBillStatus && (
                      <div className="flex justify-between"><dt className="text-slate-500">List-Bill</dt><dd className="capitalize">{memberDetail.member.listBillStatus}</dd></div>
                    )}
                    {/* Rep attribution — this is who gets paid for the member, so
                        show where it came from: a member's own enrollment, or the
                        employer deal they were loaded under. */}
                    {memberDetail.repAttribution?.repName && (
                      <div className="flex justify-between">
                        <dt className="text-slate-500">Representative</dt>
                        <dd className="font-medium text-right">
                          {memberDetail.repAttribution.repName}
                          {memberDetail.repAttribution.repCode ? ` (${memberDetail.repAttribution.repCode})` : ''}
                          {memberDetail.repAttribution.source === 'group' && (
                            <span className="block text-xs font-normal text-slate-400">via employer deal</span>
                          )}
                        </dd>
                      </div>
                    )}
                    {memberDetail.repAttribution?.agencyName && (
                      <div className="flex justify-between"><dt className="text-slate-500">Agency</dt><dd className="font-medium text-right">{memberDetail.repAttribution.agencyName}</dd></div>
                    )}
                  </dl>
                  <button
                    onClick={async () => {
                      try {
                        const res = await fetch(`/api/admin/members/${selectedMemberId}/id-card`);
                        if (!res.ok) {
                          const body = await res.json().catch(() => ({}));
                          throw new Error(body?.error || 'Failed to generate ID card');
                        }
                        const disposition = res.headers.get('Content-Disposition') ?? '';
                        const filenameMatch = disposition.match(/filename="([^"]+)"/);
                        const blob = await res.blob();
                        const url = URL.createObjectURL(blob);
                        const link = document.createElement('a');
                        link.href = url;
                        link.download = filenameMatch?.[1] ?? `${memberDetail.member.lastName}_ID_Card.pdf`;
                        link.click();
                        URL.revokeObjectURL(url);
                      } catch (err) {
                        toast.fromError(err, 'Could not generate ID card');
                      }
                    }}
                    className="mt-3 w-full flex items-center justify-center gap-2 px-3 py-2 text-sm bg-blue-600 text-white rounded-lg hover:bg-blue-700"
                  >
                    <CreditCard size={14} />
                    {memberDetail.member.dependents?.length
                      ? `Download ID Cards (${1 + memberDetail.member.dependents.length})`
                      : 'Download ID Card'}
                  </button>

                  <button
                    onClick={() => handleResendPacket(selectedMemberId!, `${memberDetail.member.firstName} ${memberDetail.member.lastName}`)}
                    disabled={resendingPacketId === selectedMemberId}
                    className="mt-2 w-full flex items-center justify-center gap-2 px-3 py-2 text-sm bg-slate-700 text-white rounded-lg hover:bg-slate-800 disabled:opacity-50"
                  >
                    <Send size={14} />
                    {resendingPacketId === selectedMemberId ? 'Sending…' : 'Re-send Fulfillment Packet'}
                  </button>

                  {needsWelcomeEmail(memberDetail.member) && (
                    <button
                      onClick={() => handleResendWelcome(selectedMemberId!, `${memberDetail.member.firstName} ${memberDetail.member.lastName}`)}
                      disabled={resendingMemberId === selectedMemberId}
                      className="mt-2 w-full flex items-center justify-center gap-2 px-3 py-2 text-sm bg-emerald-600 text-white rounded-lg hover:bg-emerald-700 disabled:opacity-50"
                    >
                      <Send size={14} />
                      {resendingMemberId === selectedMemberId ? 'Sending…' : 'Resend Welcome Email'}
                    </button>
                  )}

                  {/* List-Bill Actions (FT employees) */}
                  {memberDetail.member.employeeType === 'full_time' && (
                    <div className="mt-3 pt-3 border-t border-slate-100 space-y-2">
                      <p className="text-xs font-semibold text-slate-500 uppercase tracking-wide">List-Bill (FT)</p>
                      {memberDetail.member.listBillStatus !== 'termed' ? (
                        <button
                          onClick={async () => {
                            if (!confirm('Term this member from the list-bill plan? They will receive a re-enrollment link.')) return;
                            try {
                              await termListBillMember({ memberId: selectedMemberId! });
                              toast.success('Member termed from list-bill', 'Send them a re-enrollment link when ready.');
                            } catch (err) {
                              toast.fromError(err, 'Could not term member');
                            }
                          }}
                          className="w-full flex items-center justify-center gap-2 px-3 py-2 text-sm border border-red-300 text-red-700 rounded-lg hover:bg-red-50"
                        >
                          <UserX size={14} />
                          Term from List-Bill
                        </button>
                      ) : (
                        <>
                          <div className="text-xs text-amber-700 bg-amber-50 rounded px-2 py-1">
                            Termed {memberDetail.member.listBillTermedAt
                              ? formatDate(memberDetail.member.listBillTermedAt)
                              : ''}
                          </div>
                          <button
                            onClick={async () => {
                              try {
                                await sendReenrollLink({ memberId: selectedMemberId } as any);
                                toast.success('Re-enrollment link sent', 'The member should receive an email shortly.');
                              } catch (err) {
                                toast.fromError(err, 'Could not send re-enrollment link');
                              }
                            }}
                            disabled={!memberDetail.member.email}
                            className="w-full flex items-center justify-center gap-2 px-3 py-2 text-sm bg-green-600 text-white rounded-lg hover:bg-green-700 disabled:opacity-50"
                          >
                            <Send size={14} />
                            Send Re-enrollment Link
                          </button>
                        </>
                      )}
                    </div>
                  )}
                </>
              )}
            </div>

            {/* Entitlements */}
            {memberDetail.entitlements.length > 0 && (
              <div className="px-6 py-4 border-b border-slate-100">
                <h5 className="text-sm font-semibold text-slate-900 mb-2">Entitlements ({memberDetail.entitlements.length})</h5>
                <div className="space-y-1">
                  {memberDetail.entitlements.map((ent: any) => (
                    <div key={ent._id} className="flex items-center justify-between text-xs">
                      <span className="text-slate-700">{ent.productId?.toString().slice(-6)}</span>
                      <span className={`px-2 py-0.5 rounded-full ${ent.status === 'active' ? 'bg-green-100 text-green-700' : 'bg-gray-100 text-gray-600'}`}>
                        {ent.status}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Notes */}
            <div className="px-6 py-4 border-b border-slate-100">
              <h5 className="text-sm font-semibold text-slate-900 mb-2">Notes ({memberDetail.notes.length})</h5>
              {memberDetail.notes.length > 0 && (
                <div className="space-y-2 mb-3 max-h-40 overflow-y-auto">
                  {memberDetail.notes.map((note: any) => (
                    <div key={note._id} className="p-2 bg-slate-50 rounded text-xs">
                      <div className="flex justify-between mb-1">
                        <span className="font-medium text-slate-700">{note.authorName}</span>
                        <span className="text-slate-400">{formatDate(note.createdAt)}</span>
                      </div>
                      <p className="text-slate-600">{note.content}</p>
                    </div>
                  ))}
                </div>
              )}
              <div className="flex gap-2">
                <select value={noteType} onChange={e => setNoteType(e.target.value)} className="px-2 py-1.5 text-xs border border-slate-300 rounded">
                  <option value="general">General</option>
                  <option value="enrollment">Enrollment</option>
                  <option value="billing">Billing</option>
                  <option value="support">Support</option>
                  <option value="follow_up">Follow Up</option>
                </select>
                <input
                  type="text"
                  placeholder="Add a note..."
                  value={noteContent}
                  onChange={e => setNoteContent(e.target.value)}
                  onKeyDown={e => e.key === 'Enter' && handleAddNote()}
                  className="flex-1 px-2 py-1.5 text-xs border border-slate-300 rounded"
                />
                <button onClick={handleAddNote} disabled={!noteContent.trim()} className="p-1.5 bg-blue-600 text-white rounded hover:bg-blue-700 disabled:opacity-40">
                  <Send size={12} />
                </button>
              </div>
            </div>

            {/* Activity Timeline */}
            <div className="px-6 py-4">
              <h5 className="text-sm font-semibold text-slate-900 mb-2">Activity Timeline ({memberDetail.activities.length})</h5>
              {memberDetail.activities.length === 0 ? (
                <p className="text-xs text-slate-400">No activity yet</p>
              ) : (
                <div className="space-y-2 max-h-60 overflow-y-auto">
                  {memberDetail.activities.slice(0, 20).map((a: any) => (
                    <div key={a._id} className="flex items-start gap-2 text-xs">
                      <Clock size={12} className="text-slate-400 mt-0.5 flex-shrink-0" />
                      <div className="min-w-0">
                        <p className="font-medium text-slate-700 truncate">{a.title}</p>
                        <p className="text-slate-400">{formatDateTime(a.createdAt)}</p>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}
      </div>

      {/* Status Change Modal */}
      {showStatusModal && statusTarget && (
        <div
          className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-50"
          onClick={() => { setShowStatusModal(false); setStatusTarget(null); }}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="status-modal-title"
            className="bg-white rounded-lg p-6 max-w-md w-full mx-4"
            onClick={(e) => e.stopPropagation()}
          >
            <h2 id="status-modal-title" className="text-lg font-bold mb-1">Change Status</h2>
            <p className="text-sm text-slate-500 mb-4">{statusTarget.name} — current: <span className="font-medium">{statusTarget.current}</span></p>
            <select
              value={newStatus}
              onChange={e => setNewStatus(e.target.value)}
              className="w-full px-3 py-2 border border-slate-300 rounded-lg mb-3"
            >
              <option value="">Select new status...</option>
              {ALL_STATUSES.filter(s => s !== statusTarget.current).map(s => (
                <option key={s} value={s}>{s.charAt(0).toUpperCase() + s.slice(1)}</option>
              ))}
            </select>
            <input
              type="text"
              placeholder="Reason (optional)"
              value={statusReason}
              onChange={e => setStatusReason(e.target.value)}
              className="w-full px-3 py-2 border border-slate-300 rounded-lg mb-4"
            />
            <div className="flex gap-2">
              <button onClick={() => { setShowStatusModal(false); setStatusTarget(null); }} className="flex-1 px-4 py-2 border border-slate-300 rounded-lg hover:bg-slate-50">Cancel</button>
              <button onClick={handleStatusChange} disabled={!newStatus} className="flex-1 px-4 py-2 bg-blue-600 text-white rounded-lg hover:bg-blue-700 disabled:opacity-40">Update</button>
            </div>
          </div>
        </div>
      )}
      {/* Bulk Status Modal */}
      {showBulkModal && (
        <div
          className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-50"
          onClick={() => setShowBulkModal(false)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="bulk-modal-title"
            className="bg-white rounded-lg p-6 max-w-sm w-full mx-4"
            onClick={(e) => e.stopPropagation()}
          >
            <h2 id="bulk-modal-title" className="text-lg font-bold mb-1">Bulk Status Change</h2>
            <p className="text-sm text-slate-500 mb-4">{checkedIds.size} member(s) selected</p>
            <select value={bulkStatus} onChange={(e) => setBulkStatus(e.target.value)} className="w-full px-3 py-2 border border-slate-300 rounded-lg mb-4">
              <option value="">Select new status...</option>
              {ALL_STATUSES.map((s) => <option key={s} value={s}>{s.charAt(0).toUpperCase() + s.slice(1)}</option>)}
            </select>
            <div className="flex gap-2">
              <button onClick={() => setShowBulkModal(false)} className="flex-1 px-4 py-2 border border-slate-300 rounded-lg hover:bg-slate-50">Cancel</button>
              <button onClick={handleBulkUpdate} disabled={!bulkStatus} className="flex-1 px-4 py-2 bg-blue-600 text-white rounded-lg hover:bg-blue-700 disabled:opacity-40">Apply</button>
            </div>
          </div>
        </div>
      )}

      {/* Add Member Modal */}
      {showAddModal && (
        <div
          className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-50"
          onClick={() => setShowAddModal(false)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="add-member-modal-title"
            className="bg-white rounded-lg p-6 max-w-md w-full mx-4 max-h-[90vh] overflow-y-auto"
            onClick={(e) => e.stopPropagation()}
          >
            <h2 id="add-member-modal-title" className="text-lg font-bold mb-4">Add New Member</h2>
            <form onSubmit={handleAddMember} className="space-y-3">
              <div>
                <label className="block text-sm font-medium text-slate-700 mb-1">Group<RequiredMark /></label>
                <select value={addForm.groupId} onChange={(e) => setAddForm((f) => ({ ...f, groupId: e.target.value }))} className="w-full px-3 py-2 border border-slate-300 rounded-lg" required>
                  <option value="">Select a group...</option>
                  {(groups as any[]).map((g) => <option key={g._id} value={g._id}>{g.name}</option>)}
                </select>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-sm font-medium text-slate-700 mb-1">First Name<RequiredMark /></label>
                  <input type="text" value={addForm.firstName} onChange={(e) => setAddForm((f) => ({ ...f, firstName: e.target.value }))} className="w-full px-3 py-2 border border-slate-300 rounded-lg" required />
                </div>
                <div>
                  <label className="block text-sm font-medium text-slate-700 mb-1">Last Name<RequiredMark /></label>
                  <input type="text" value={addForm.lastName} onChange={(e) => setAddForm((f) => ({ ...f, lastName: e.target.value }))} className="w-full px-3 py-2 border border-slate-300 rounded-lg" required />
                </div>
              </div>
              <div>
                <label className="block text-sm font-medium text-slate-700 mb-1">Email</label>
                <input type="email" value={addForm.email} onChange={(e) => setAddForm((f) => ({ ...f, email: e.target.value }))} className="w-full px-3 py-2 border border-slate-300 rounded-lg" />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-sm font-medium text-slate-700 mb-1">Phone</label>
                  <input type="tel" value={addForm.phone} onChange={(e) => setAddForm((f) => ({ ...f, phone: e.target.value }))} className="w-full px-3 py-2 border border-slate-300 rounded-lg" />
                </div>
                <div>
                  <label className="block text-sm font-medium text-slate-700 mb-1">Date of Birth</label>
                  <input type="date" value={addForm.dateOfBirth} onChange={(e) => setAddForm((f) => ({ ...f, dateOfBirth: e.target.value }))} className="w-full px-3 py-2 border border-slate-300 rounded-lg" />
                </div>
              </div>
              <div>
                <label className="block text-sm font-medium text-slate-700 mb-1">Initial Status</label>
                <select value={addForm.memberType} onChange={(e) => setAddForm((f) => ({ ...f, memberType: e.target.value }))} className="w-full px-3 py-2 border border-slate-300 rounded-lg">
                  <option value="lead">Lead</option>
                  <option value="eligible">Eligible</option>
                  <option value="active">Active</option>
                </select>
              </div>
              <div>
                <label className="block text-sm font-medium text-slate-700 mb-1">Employee Type</label>
                <select value={addForm.employeeType} onChange={(e) => setAddForm((f) => ({ ...f, employeeType: e.target.value }))} className="w-full px-3 py-2 border border-slate-300 rounded-lg">
                  <option value="">Not specified</option>
                  <option value="full_time">Full-Time (List-Bill / Payroll)</option>
                  <option value="part_time">Part-Time (Direct / Platform)</option>
                </select>
              </div>
              <div className="flex gap-2 pt-2">
                <button type="button" onClick={() => setShowAddModal(false)} className="flex-1 px-4 py-2 border border-slate-300 rounded-lg hover:bg-slate-50">Cancel</button>
                <button type="submit" className="flex-1 px-4 py-2 bg-blue-600 text-white rounded-lg hover:bg-blue-700">Create Member</button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
