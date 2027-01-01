import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { calculateRecentParticipation, getUnitAttendanceCount, PARTICIPATION_WINDOW_MS } from '../attendanceUtils';
import { subscribeToRecentParticipation } from '../services/firebase/data';
import {
  FOCUS_PERIOD_OPTIONS,
  type FocusPeriodPreset,
} from '../calendarUtils';
import {
  beltBreakdownConfig,
  computeUnitStatistics,
  describeUnitStatisticsEmpty,
  formatNumber,
  getDaysSince,
  normalizeBelt,
  percentOf,
  safeToDate,
  type UnitStatistics,
} from '../unitStatistics';
import FocusBarList from '../components/FocusBarList';
import {
  Activity,
  AlertTriangle,
  BarChart3,
  Building2,
  CalendarDays,
  Clock3,
  Filter,
  Maximize2,
  Minimize2,
  ShieldCheck,
  SlidersHorizontal,
  TrendingUp,
  Users,
} from 'lucide-react';
import type { FirestoreEntity } from '../services/firebase/data';
import type {
  AcademyRecord,
  AttendanceRecord,
  ClassRecord,
  CompetitionRecord,
  UserRecord,
} from '../services/firebase/models';
import DailyTrainingChart, { useDailyTraining } from '../components/DailyTrainingTable';
import InstructorEditModal from '../components/InstructorEditModal';
import { t, getLocale } from '../i18n';
import { buildWhatsAppLink } from '../contactLinks';
import { useRedesignShell } from '../components/redesign/ShellContext';
import {
  SaAchievements,
  SaCustomizeDrawer,
  SaFocusSpotlight,
  SaInsight,
  SaRadar,
  SaSidePanel,
  SaStudentHealth,
  formatCount,
  richText,
  type Achievement,
  type CustomizeBlock,
  type EventRow,
  type HealthPerson,
  type RadarRow,
} from '../components/redesign/SuperadminCentralBlocks';
import '../components/redesign/superadmin-central.css';

interface SuperadminDashboardViewProps {
  academies: Array<FirestoreEntity<AcademyRecord>>;
  allUsers: Array<FirestoreEntity<UserRecord>>;
  academy: FirestoreEntity<AcademyRecord> | null;
  academyUsers: Array<FirestoreEntity<UserRecord>>;
  classes: Array<FirestoreEntity<ClassRecord>>;
  attendances?: Array<FirestoreEntity<AttendanceRecord>>;
  attendancesError?: string | null;
  // O periodo vive no App porque ele dimensiona a assinatura de presencas no Firestore.
  focusPeriod: FocusPeriodPreset;
  onFocusPeriodChange: (preset: FocusPeriodPreset) => void;
  competitions: Array<FirestoreEntity<CompetitionRecord>>;
  selectedAcademyId: string;
  onEnterAcademy: (academyId: string) => void;
  onClearFocus: () => void;
  onUpdateInstructor: (payload: {
    userId: string;
    firstName?: string;
    lastName?: string;
    email?: string;
    newPassword?: string;
    plainPassword?: string;
    phone?: string;
    belt?: string;
    grade?: number;
    lastGraduationDateOverride?: string;
    blackBeltDegreeManual?: number | null;
  }) => Promise<void>;
}

type SortMode = 'attention' | 'students' | 'attendance';
type StatusFilter = 'all' | 'active' | 'inactive' | 'suspended';

interface AcademyRow {
  id: string;
  name: string;
  slug: string;
  status: AcademyRecord['status'];
  timezone: string;
  totalUsers: number;
  activeUsers: number;
  activeStudents: number;
  invitedUsers: number;
  leaderCount: number;
  masterBlackCount: number;
  masterBlackLimit: number;
  averageAttendance: number;
  lastActivityAt: Date | null;
  lastActivityLabel: string;
  attentionReasons: string[];
}

const roleBreakdownConfig = [
  { role: 'student', label: 'Alunos' },
  { role: 'professor', label: 'Professores' },
  { role: 'superadmin', label: 'Superadmins' },
] as const;

function isMasterBlack(user: FirestoreEntity<UserRecord>) {
  const belt = user.belt.trim().toLowerCase();
  const isBlack = belt === 'black' || belt === 'preta';
  const isLeader = user.role === 'professor' || user.role === 'superadmin';
  return isBlack && isLeader;
}

function getStatusLabel(status: AcademyRecord['status']) {
  switch (status) {
    case 'active':
      return t('Ativa');
    case 'inactive':
      return t('Inativa');
    case 'suspended':
      return t('Suspensa');
    default:
      return status;
  }
}

function getStatusBadgeClass(status: AcademyRecord['status']) {
  switch (status) {
    case 'active':
      return 'app-badge app-badge--success';
    case 'suspended':
      return 'app-badge app-badge--danger';
    default:
      return 'app-badge app-badge--muted';
  }
}

function getLatestDate(candidates: Array<Date | null | undefined>) {
  return candidates.reduce<Date | null>((latest, candidate) => {
    if (!candidate) {
      return latest;
    }

    if (!latest || candidate.getTime() > latest.getTime()) {
      return candidate;
    }

    return latest;
  }, null);
}

function getActivityLabel(date: Date | null) {
  const daysSince = getDaysSince(date);

  if (daysSince === null) {
    return t('Sem atividade recente');
  }

  if (daysSince === 0) {
    return t('Atividade hoje');
  }

  if (daysSince === 1) {
    return t('Atividade ontem');
  }

  return t('Atividade há {count} dias', { count: daysSince });
}

const SuperadminDashboardView: React.FC<SuperadminDashboardViewProps> = ({
  academies,
  allUsers,
  academy,
  academyUsers,
  classes,
  attendances = [],
  attendancesError = null,
  focusPeriod,
  onFocusPeriodChange,
  competitions,
  selectedAcademyId,
  onEnterAcademy,
  onClearFocus,
  onUpdateInstructor,
}) => {
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');
  const [sortMode, setSortMode] = useState<SortMode>('attention');
  const [editingInstructor, setEditingInstructor] = useState<FirestoreEntity<UserRecord> | null>(null);

  const [participationNow, setParticipationNow] = useState(Date.now);
  const [participationRecords, setParticipationRecords] = useState<Array<FirestoreEntity<AttendanceRecord>> | null>(null);
  const [participationError, setParticipationError] = useState(false);
  const participationHour = Math.floor(participationNow / 3_600_000);
  useEffect(() => {
    const timer = window.setInterval(() => setParticipationNow(Date.now()), 60_000);
    return () => window.clearInterval(timer);
  }, []);
  useEffect(() => {
    setParticipationRecords(null);
    setParticipationError(false);
    return subscribeToRecentParticipation(
      new Date(participationHour * 3_600_000 - PARTICIPATION_WINDOW_MS),
      setParticipationRecords,
      () => setParticipationError(true),
    );
  }, [participationHour]);
  const participationByAcademy = useMemo(() => new Map(academies.map((entry) => [
    entry.id,
    calculateRecentParticipation(entry.id, allUsers, participationRecords ?? [], participationNow),
  ])), [academies, allUsers, participationRecords, participationNow]);

  const usersByAcademyId = useMemo(() => {
    const grouped = new Map<string, Array<FirestoreEntity<UserRecord>>>();

    allUsers.forEach((user) => {
      const currentUsers = grouped.get(user.academyId) ?? [];
      currentUsers.push(user);
      grouped.set(user.academyId, currentUsers);
    });

    return grouped;
  }, [allUsers]);

  const academyRows = useMemo(() => academies.map((academyEntry) => {
    const academyScopedUsers = usersByAcademyId.get(academyEntry.id) ?? [];
    const activeUsers = academyScopedUsers.filter((entry) => entry.status === 'active');
    const activeStudents = activeUsers.filter((entry) => entry.role === 'student');
    const leaderCount = activeUsers.filter((entry) => entry.role !== 'student').length;
    const masterBlackCount = academyScopedUsers.filter(isMasterBlack).length;
    const masterBlackLimit = Math.max(academyEntry.masterBlackLimit ?? 1, 1);
    const averageAttendance = activeStudents.length > 0
      ? Math.round(activeStudents.reduce((sum, entry) => sum + getUnitAttendanceCount(entry), 0) / activeStudents.length)
      : 0;
    const lastActivityAt = getLatestDate([
      safeToDate(academyEntry.updatedAt),
      safeToDate(academyEntry.createdAt),
      ...academyScopedUsers.flatMap((entry) => [
        safeToDate(entry.lastAttendanceAt),
        safeToDate(entry.lastLoginAt),
      ]),
    ]);

    const attentionReasons: string[] = [];

    if (academyEntry.status !== 'active') {
      attentionReasons.push(t('Status operacional fora do padrao ativo'));
    }

    if (leaderCount === 0) {
      attentionReasons.push(t('Sem lideranca ativa cadastrada'));
    }

    if (activeStudents.length === 0) {
      attentionReasons.push(t('Sem alunos ativos na base'));
    }

    if (masterBlackCount > masterBlackLimit) {
      attentionReasons.push(t('Limite de master black ultrapassado'));
    }

    const daysSinceActivity = getDaysSince(lastActivityAt);
    if (daysSinceActivity !== null && daysSinceActivity > 21) {
      attentionReasons.push(t('Sem atividade recente ha {count} dias', { count: daysSinceActivity }));
    }

    return {
      id: academyEntry.id,
      name: academyEntry.name,
      slug: academyEntry.slug,
      status: academyEntry.status,
      timezone: academyEntry.timezone,
      totalUsers: academyScopedUsers.length,
      activeUsers: activeUsers.length,
      activeStudents: activeStudents.length,
      invitedUsers: academyScopedUsers.filter((entry) => entry.status === 'invited').length,
      leaderCount,
      masterBlackCount,
      masterBlackLimit,
      averageAttendance,
      lastActivityAt,
      lastActivityLabel: getActivityLabel(lastActivityAt),
      attentionReasons,
    } satisfies AcademyRow;
  }), [academies, usersByAcademyId]);

  const filteredRows = useMemo(() => {
    const searchTerm = search.trim().toLowerCase();

    return academyRows
      .filter((academyRow) => {
        const matchesSearch = searchTerm.length === 0
          || academyRow.name.toLowerCase().includes(searchTerm)
          || academyRow.slug.toLowerCase().includes(searchTerm);
        const matchesStatus = statusFilter === 'all' || academyRow.status === statusFilter;

        return matchesSearch && matchesStatus;
      })
      .sort((left, right) => {
        const selectedPriority = left.id === selectedAcademyId
          ? -1
          : right.id === selectedAcademyId
            ? 1
            : 0;

        if (selectedPriority !== 0) {
          return selectedPriority;
        }

        switch (sortMode) {
          case 'students':
            return right.activeStudents - left.activeStudents || right.totalUsers - left.totalUsers;
          case 'attendance':
            return right.averageAttendance - left.averageAttendance || right.activeStudents - left.activeStudents;
          case 'attention':
          default:
            return right.attentionReasons.length - left.attentionReasons.length || right.activeStudents - left.activeStudents;
        }
      });
  }, [academyRows, search, selectedAcademyId, sortMode, statusFilter]);

  const dailyTraining = useDailyTraining(filteredRows, allUsers);

  const filteredAcademyIds = useMemo(
    () => new Set(filteredRows.map((academyRow) => academyRow.id)),
    [filteredRows],
  );

  const filteredUsers = useMemo(
    () => allUsers.filter((user) => filteredAcademyIds.has(user.academyId)),
    [allUsers, filteredAcademyIds],
  );

  const filteredActiveUsers = useMemo(
    () => filteredUsers.filter((user) => user.status === 'active'),
    [filteredUsers],
  );

  const totalAcademies = filteredRows.length;
  const activeAcademies = filteredRows.filter((academyRow) => academyRow.status === 'active').length;
  const inactiveAcademies = filteredRows.filter((academyRow) => academyRow.status === 'inactive').length;
  const suspendedAcademies = filteredRows.filter((academyRow) => academyRow.status === 'suspended').length;
  const globalStudents = filteredRows.reduce((sum, academyRow) => sum + academyRow.activeStudents, 0);
  const globalUsers = filteredRows.reduce((sum, academyRow) => sum + academyRow.totalUsers, 0);
  const globalLeaders = filteredRows.reduce((sum, academyRow) => sum + academyRow.leaderCount, 0);
  const globalMasterBlack = filteredRows.reduce((sum, academyRow) => sum + academyRow.masterBlackCount, 0);
  const averageAttendance = totalAcademies > 0
    ? Math.round(filteredRows.reduce((sum, academyRow) => sum + academyRow.averageAttendance, 0) / totalAcademies)
    : 0;
  const academiesInAttention = filteredRows.filter((academyRow) => academyRow.attentionReasons.length > 0).length;
  const activeShare = percentOf(activeAcademies, totalAcademies);
  const inactiveShare = percentOf(inactiveAcademies, totalAcademies);
  const suspendedShare = percentOf(suspendedAcademies, totalAcademies);

  const topAcademies = useMemo(
    () => [...filteredRows]
      .sort((left, right) => right.activeStudents - left.activeStudents || right.averageAttendance - left.averageAttendance)
      .slice(0, 5),
    [filteredRows],
  );

  const roleBreakdown = useMemo(() => roleBreakdownConfig.map((entry) => {
    const total = filteredActiveUsers.filter((user) => user.role === entry.role).length;
    return {
      ...entry,
      label: t(entry.label),
      total,
      share: percentOf(total, filteredActiveUsers.length),
    };
  }), [filteredActiveUsers]);

  const beltBreakdown = useMemo(() => {
    const activeStudents = filteredActiveUsers.filter((user) => user.role === 'student');

    return beltBreakdownConfig.map((belt) => {
      const total = activeStudents.filter((user) => normalizeBelt(user.belt) === belt.key).length;

      return {
        ...belt,
        label: t(belt.label),
        total,
        share: percentOf(total, activeStudents.length),
      };
    });
  }, [filteredActiveUsers]);

  const attentionRows = useMemo(
    () => [...filteredRows]
      .filter((academyRow) => academyRow.attentionReasons.length > 0)
      .sort((left, right) => right.attentionReasons.length - left.attentionReasons.length || right.activeStudents - left.activeStudents)
      .slice(0, 4),
    [filteredRows],
  );

  const focusAcademyRow = selectedAcademyId
    ? (
      academyRows.find((academyRow) => academyRow.id === (academy?.id ?? selectedAcademyId))
      ?? null
    )
    : null;

  const focusActiveStudents = academyUsers.filter((user) => user.role === 'student' && user.status === 'active').length;
  const focusLeaders = academyUsers.filter((user) => user.role !== 'student' && user.status === 'active').length;
  const focusInstructors = useMemo(
    () => academyUsers.filter((user) => (user.role === 'professor' || user.role === 'superadmin') && user.status === 'active'),
    [academyUsers],
  );
  const focusActiveClasses = classes.filter((item) => item.status === 'active').length;
  const focusScheduledClasses = classes.filter((item) => item.status === 'scheduled').length;
  const focusOpenCompetitions = competitions.filter((item) => item.status === 'published').length;
  const focusFinishedCompetitions = competitions.filter((item) => item.status === 'finished').length;

  // Estatísticas da unidade em foco: a mesma conta da aba Academia do Head Coach
  // (unitStatistics.ts), a partir das presenças reais da janela escolhida.
  const focusStatistics = useMemo<UnitStatistics | null>(() => (
    selectedAcademyId
      ? computeUnitStatistics({
        academyId: selectedAcademyId,
        timeZone: academy?.timezone,
        attendances,
        classes,
        users: academyUsers,
        period: focusPeriod,
      })
      : null
  ), [attendances, classes, academyUsers, academy?.timezone, focusPeriod, selectedAcademyId]);
  // Explica POR QUE um card está vazio. Reaproveitado no desktop e no mobile.
  const focusEmptyLabel = describeUnitStatisticsEmpty(focusStatistics, attendancesError);
  const focusHasNoAttendances = !!focusStatistics && focusStatistics.totalAttendances === 0;

  // Mesmo seletor renderizado no painel desktop e no bloco mobile.
  const focusPeriodChips = (
    <div className="app-chip-row" role="group" aria-label={t('Periodo das estatisticas')}>
      {FOCUS_PERIOD_OPTIONS.map((option) => (
        <button
          key={option.value}
          type="button"
          onClick={() => onFocusPeriodChange(option.value)}
          className={`app-chip ${focusPeriod === option.value ? 'is-active' : ''}`}
        >
          {t(option.label)}
        </button>
      ))}
    </div>
  );

  const activeStudentBase = filteredActiveUsers.filter((user) => user.role === 'student').length;
  const overviewKpis = [
    {
      label: t('Academias'),
      value: formatNumber(totalAcademies),
      note: t('{count} ativas', { count: formatNumber(activeAcademies) }),
    },
    {
      label: t('Alunos ativos'),
      value: formatNumber(globalStudents),
      note: t('{count} usuarios', { count: formatNumber(globalUsers) }),
    },
    {
      label: t('Liderancas'),
      value: formatNumber(globalLeaders),
      note: t('{count} master black', { count: formatNumber(globalMasterBlack) }),
    },
    {
      label: t('Presenca media'),
      value: formatNumber(averageAttendance),
      note: t('{count} em atencao', { count: formatNumber(academiesInAttention) }),
    },
  ];
  const focusStats = focusAcademyRow
    ? [
      { label: t('Alunos ativos'), value: formatNumber(focusActiveStudents) },
      { label: t('Liderancas'), value: formatNumber(focusLeaders) },
      { label: t('Aulas ao vivo'), value: formatNumber(focusActiveClasses) },
      { label: t('Competicoes abertas'), value: formatNumber(focusOpenCompetitions) },
    ]
    : [];
  const focusOperationalRows = focusAcademyRow
    ? [
      { label: t('Presenca media'), value: formatNumber(focusAcademyRow.averageAttendance) },
      { label: t('Aulas agendadas'), value: formatNumber(focusScheduledClasses) },
      { label: t('Competicoes concluidas'), value: formatNumber(focusFinishedCompetitions) },
      { label: t('Ultima atividade'), value: focusAcademyRow.lastActivityLabel },
    ]
    : [];

  const totalRowsForRing = Math.max(totalAcademies, 1);
  const activeDegrees = (activeAcademies / totalRowsForRing) * 360;
  const inactiveDegrees = activeDegrees + ((inactiveAcademies / totalRowsForRing) * 360);
  const suspendedDegrees = inactiveDegrees + ((suspendedAcademies / totalRowsForRing) * 360);
  const healthBadgeClass = academiesInAttention > 0 ? 'app-badge app-badge--danger' : 'app-badge app-badge--success';
  const healthBadgeLabel = academiesInAttention > 0
    ? t('{count} em atencao', { count: formatNumber(academiesInAttention) })
    : t('Operacao estavel');
  const healthHeadline = totalAcademies === 0
    ? t('Sem academias no recorte')
    : suspendedAcademies > 0
      ? t('Rede pede acao imediata em pontos criticos')
      : activeShare >= 85
        ? t('Rede operando com alta estabilidade')
        : t('Rede em transicao operacional');
  const healthCopy = totalAcademies === 0
    ? t('Ajuste os filtros para reconstruir o panorama da rede.')
    : `${t('{active} de {total} academias seguem ativas no recorte atual.', { active: formatNumber(activeAcademies), total: formatNumber(totalAcademies) })} ${academiesInAttention > 0 ? t('{count} aparecem no radar de atencao.', { count: formatNumber(academiesInAttention) }) : t('Nenhuma academia entrou no radar de atencao.')}`;
  const healthSummaryCards = [
    {
      key: 'coverage',
      label: t('Cobertura ativa'),
      value: `${activeShare}%`,
      toneClass: 'superadmin-health-pill--success',
    },
    {
      key: 'attention',
      label: t('Radar de atencao'),
      value: formatNumber(academiesInAttention),
      toneClass: academiesInAttention > 0 ? 'superadmin-health-pill--danger' : 'superadmin-health-pill--success',
    },
    {
      key: 'out-of-flow',
      label: t('Fora do fluxo'),
      value: formatNumber(inactiveAcademies + suspendedAcademies),
      toneClass: inactiveAcademies + suspendedAcademies > 0 ? 'superadmin-health-pill--gold' : 'superadmin-health-pill--muted',
    },
  ];
  const operationalStatusCards = [
    {
      key: 'active',
      label: t('Ativas'),
      count: activeAcademies,
      share: activeShare,
      note: t('Operando no recorte atual'),
      badgeClass: 'app-badge app-badge--success',
      toneClass: 'superadmin-status-card--success',
    },
    {
      key: 'inactive',
      label: t('Inativas'),
      count: inactiveAcademies,
      share: inactiveShare,
      note: t('Fora da rotina principal'),
      badgeClass: 'app-badge app-badge--muted',
      toneClass: 'superadmin-status-card--muted',
    },
    {
      key: 'suspended',
      label: t('Suspensas'),
      count: suspendedAcademies,
      share: suspendedShare,
      note: t('Pedem acao imediata'),
      badgeClass: 'app-badge app-badge--danger',
      toneClass: 'superadmin-status-card--danger',
    },
  ];

  const referenceDate = new Date();
  const monthStart = new Date(referenceDate.getFullYear(), referenceDate.getMonth(), 1);
  const monthEnd = new Date(referenceDate.getFullYear(), referenceDate.getMonth() + 1, 0);
  const formatDay = (date: Date) => date.toLocaleDateString(getLocale());
  const monthRangeLabel = `${formatDay(monthStart)} - ${formatDay(monthEnd)}`;

  const desktopKpis = [
    {
      key: t('academias'),
      label: t('Academias'),
      value: formatNumber(totalAcademies),
      note: t('{count} ativas', { count: formatNumber(activeAcademies) }),
      icon: Building2,
    },
    {
      key: t('alunos'),
      label: t('Alunos ativos'),
      value: formatNumber(globalStudents),
      note: t('{count} usuarios no total', { count: formatNumber(globalUsers) }),
      icon: Users,
    },
    {
      key: 'liderancas',
      label: t('Liderancas'),
      value: formatNumber(globalLeaders),
      note: t('{count} master black', { count: formatNumber(globalMasterBlack) }),
      icon: ShieldCheck,
    },
    {
      key: 'presenca',
      label: t('Presenca media'),
      value: formatNumber(averageAttendance),
      note: t('Media consolidada da rede'),
      icon: TrendingUp,
    },
  ];

  const outOfFlowAcademies = inactiveAcademies + suspendedAcademies;
  const healthLegend = [
    {
      key: 'active',
      label: t('Ativas'),
      color: 'var(--success)',
      detail: t('{count} academias', { count: formatNumber(activeAcademies) }),
      share: activeShare,
    },
    {
      key: 'inactive',
      label: t('Inativas'),
      color: 'rgba(127, 127, 147, 0.55)',
      detail: t('{count} academias', { count: formatNumber(outOfFlowAcademies) }),
      share: percentOf(outOfFlowAcademies, totalAcademies),
    },
    {
      key: 'attention',
      label: t('Em atencao'),
      color: '#e8af48',
      detail: t('{count} academias', { count: formatNumber(academiesInAttention) }),
      share: percentOf(academiesInAttention, totalAcademies),
    },
  ];
  const healthRingGradient = `conic-gradient(var(--success) 0deg ${activeShare * 3.6}deg, rgba(127, 127, 147, 0.16) ${activeShare * 3.6}deg 360deg)`;

  let beltRingCursor = 0;
  const beltRingSegments = beltBreakdown
    .filter((entry) => entry.total > 0)
    .map((entry) => {
      const segmentStart = beltRingCursor * 3.6;
      beltRingCursor += entry.share;
      return `${entry.color} ${segmentStart}deg ${beltRingCursor * 3.6}deg`;
    });
  const beltRingGradient = beltRingSegments.length > 0
    ? `conic-gradient(${beltRingSegments.join(', ')}, rgba(127, 127, 147, 0.16) ${beltRingCursor * 3.6}deg 360deg)`
    : 'conic-gradient(rgba(127, 127, 147, 0.16) 0deg 360deg)';

  const performanceRows = [...filteredRows]
    .sort((left, right) => right.activeStudents - left.activeStudents || right.averageAttendance - left.averageAttendance)
    .slice(0, 5);

  const podiumRanked = topAcademies.slice(0, 3).map((academyRow, index) => ({
    ...academyRow,
    rank: index + 1,
  }));
  const podiumOrder = [podiumRanked[1], podiumRanked[0], podiumRanked[2]].filter(Boolean) as Array<
    AcademyRow & { rank: number }
  >;

  const recentActivities = [...academyRows]
    .filter((academyRow) => academyRow.lastActivityAt)
    .sort((left, right) => (right.lastActivityAt?.getTime() ?? 0) - (left.lastActivityAt?.getTime() ?? 0))
    .slice(0, 4)
    .map((academyRow) => ({
      id: academyRow.id,
      title: academyRow.name,
      desc: academyRow.attentionReasons[0] ?? t('Operacao dentro do padrao'),
      time: academyRow.lastActivityLabel,
      tone: academyRow.attentionReasons.length > 0 ? 'is-warn' : 'is-ok',
    }));

  // ─── Redesign: blocos novos (dados reais que a Central ja carrega) ─────────
  const shell = useRedesignShell();
  const [customizeOpen, setCustomizeOpen] = useState(false);
  const [tvMode, setTvMode] = useState(false);
  const [blocksVisible, setBlocksVisible] = useState<Record<string, boolean>>(() => {
    try {
      return JSON.parse(window.localStorage.getItem('lv-sa-blocks') ?? '{}') as Record<string, boolean>;
    } catch {
      return {};
    }
  });
  const isBlockOn = (key: string) => blocksVisible[key] !== false;
  const updateBlocks = useCallback((next: Record<string, boolean>) => {
    setBlocksVisible(next);
    try {
      window.localStorage.setItem('lv-sa-blocks', JSON.stringify(next));
    } catch {
      // Sem armazenamento (janela privada): a escolha vale so ate recarregar.
    }
  }, []);
  const [compareSort, setCompareSort] = useState<{ key: 'name' | 'students' | 'attendance' | 'participation'; dir: 1 | -1 }>({ key: 'students', dir: -1 });

  useEffect(() => {
    document.body.classList.toggle('sa-tv', tvMode);
    return () => document.body.classList.remove('sa-tv');
  }, [tvMode]);
  useEffect(() => {
    if (!tvMode) return undefined;
    const onChange = () => { if (!document.fullscreenElement) setTvMode(false); };
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') setTvMode(false); };
    document.addEventListener('fullscreenchange', onChange);
    window.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('fullscreenchange', onChange);
      window.removeEventListener('keydown', onKey);
    };
  }, [tvMode]);
  const toggleTv = () => {
    if (!tvMode) {
      try {
        void document.documentElement.requestFullscreen?.()?.catch(() => undefined);
      } catch {
        // Sem tela cheia: o modo TV segue em janela.
      }
      setTvMode(true);
      return;
    }
    try {
      if (document.fullscreenElement) void document.exitFullscreen();
    } catch {
      // Ignorar.
    }
    setTvMode(false);
  };

  const radarRows = useMemo<RadarRow[]>(() => filteredRows
    .filter((row) => row.attentionReasons.length > 0)
    .map((row) => ({
      id: row.id,
      name: row.name,
      reasons: row.attentionReasons,
      severity: (row.leaderCount === 0 || row.status !== 'active' || row.attentionReasons.length > 1 ? 'high' : 'mid') as RadarRow['severity'],
    }))
    .sort((left, right) => (left.severity === right.severity ? right.reasons.length - left.reasons.length : left.severity === 'high' ? -1 : 1)),
  [filteredRows]);

  const studentHealth = useMemo(() => {
    const academyNameById = new Map(academies.map((entry) => [entry.id, entry.name]));
    let active = 0;
    let risk = 0;
    let inactive = 0;
    const away: Array<HealthPerson & { sortDays: number }> = [];
    filteredUsers.forEach((user) => {
      if (user.role !== 'student' || user.status !== 'active') return;
      const days = getDaysSince(safeToDate(user.lastAttendanceAt) ?? null);
      if (days === null || days > 30) {
        inactive += 1;
        return;
      }
      if (days >= 14) {
        risk += 1;
        away.push({
          id: user.id,
          name: user.displayName,
          academyName: academyNameById.get(user.academyId) ?? '',
          days,
          sortDays: days,
          whatsappHref: buildWhatsAppLink(
            user.phone,
            t('E aí, {name}! Sentimos sua falta no tatame. Bora voltar a treinar essa semana?', { name: user.firstName || user.displayName }),
          ) || undefined,
        });
        return;
      }
      active += 1;
    });
    away.sort((left, right) => right.sortDays - left.sortDays);
    return { active, risk, inactive, people: away.slice(0, 4) as HealthPerson[] };
  }, [academies, filteredUsers]);

  const achievements = useMemo<Achievement[]>(() => {
    const blackBelts = filteredActiveUsers.filter((user) => normalizeBelt(user.belt) === 'preta').length;
    const totalAttendances = filteredUsers.reduce((sum, user) => sum + (user.attendanceCount ?? 0), 0);
    return [
      { key: 'students-500', label: t('500 alunos ativos'), icon: 'users', cur: globalStudents, goal: 500 },
      { key: 'students-1000', label: t('1.000 alunos ativos'), icon: 'users', cur: globalStudents, goal: 1000 },
      { key: 'academies-5', label: t('5 academias'), icon: 'building', cur: totalAcademies, goal: 5 },
      { key: 'academies-10', label: t('10 academias'), icon: 'building', cur: totalAcademies, goal: 10 },
      { key: 'black-50', label: t('50 faixas pretas'), icon: 'award', cur: blackBelts, goal: 50 },
      { key: 'attendances-100k', label: t('100 mil presenças'), icon: 'flame', cur: totalAttendances, goal: 100000 },
    ];
  }, [filteredActiveUsers, filteredUsers, globalStudents, totalAcademies]);

  const upcomingEvents = useMemo<EventRow[]>(() => {
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const academyNameById = new Map(academies.map((entry) => [entry.id, entry.name]));
    return competitions
      .filter((entry) => entry.status === 'published')
      .map((entry) => ({ entry, date: safeToDate(entry.startDate) }))
      .filter((item): item is { entry: FirestoreEntity<CompetitionRecord>; date: Date } => Boolean(item.date) && (item.date as Date).getTime() >= today.getTime())
      .sort((left, right) => left.date.getTime() - right.date.getTime())
      .slice(0, 4)
      .map(({ entry, date }) => ({ id: entry.id, name: entry.name, academyName: academyNameById.get(entry.academyId) ?? '', date }));
  }, [academies, competitions]);

  const compareRows = useMemo(() => {
    const { key, dir } = compareSort;
    return [...filteredRows].sort((left, right) => {
      if (key === 'name') return left.name.localeCompare(right.name) * dir;
      if (key === 'attendance') return (left.averageAttendance - right.averageAttendance) * dir;
      if (key === 'participation') {
        const a = participationByAcademy.get(left.id)?.percentage ?? 0;
        const b = participationByAcademy.get(right.id)?.percentage ?? 0;
        return (a - b) * dir;
      }
      return (left.activeStudents - right.activeStudents) * dir;
    });
  }, [compareSort, filteredRows, participationByAcademy]);

  const participationTotals = useMemo(() => {
    let participating = 0;
    let active = 0;
    participationByAcademy.forEach((entry) => {
      participating += entry.participatingStudents;
      active += entry.activeStudents;
    });
    return { participating, active, percentage: active > 0 ? Math.round((participating / active) * 100) : 0 };
  }, [participationByAcademy]);

  const customizeBlocks: CustomizeBlock[] = [
    { key: 'insight', label: t('Resumo da rede'), hint: t('Texto com o retrato do momento') },
    { key: 'radar', label: t('Radar de atenção'), hint: t('Unidades que pedem ação, com o motivo') },
    { key: 'activity', label: t('Atividades recentes'), hint: t('Última atividade de cada unidade') },
    { key: 'health', label: t('Saúde da rede'), hint: t('Academias ativas, inativas e em atenção') },
    { key: 'belts', label: t('Distribuição por faixa'), hint: t('Alunos ativos por faixa') },
    { key: 'students', label: t('Saúde dos alunos'), hint: t('Ativos, em risco e quem mais sumiu') },
    { key: 'ranking', label: t('Ranking de academias'), hint: t('Pódio por presença média') },
    { key: 'achievements', label: t('Conquistas da rede'), hint: t('Marcos alcançados, com confete') },
    { key: 'compare', label: t('Comparar academias'), hint: t('Tabela ordenável com participação') },
    { key: 'side', label: t('Painel lateral'), hint: t('Ações rápidas, calendário e eventos') },
  ];

  if (editingInstructor) {
    return (
      <InstructorEditModal
        instructor={editingInstructor}
        onClose={() => setEditingInstructor(null)}
        onSave={async (payload) => {
          await onUpdateInstructor(payload);
          setEditingInstructor(null);
        }}
      />
    );
  }

  return (
    <div className="view-shell superadmin-dashboard">
      {/* ── MOBILE LAYOUT ── escondido no desktop via CSS */}
      <div className="superadmin-mobile-layout">

        {/* Header */}
        <div className="sa-mob-header">
          <div className="sa-mob-header__avatar">SA</div>
          <div className="sa-mob-header__copy">
            <p className="sa-mob-header__eyebrow">{t('Superadmin')}</p>
            <h1 className="sa-mob-header__title">
              {focusAcademyRow ? focusAcademyRow.name : t('Rede inteira')}
            </h1>
          </div>
          <div className="sa-mob-status-pill">
            <span className="sa-mob-status-pill__dot" />
            {t('Leitura consolidada · {count} academias', { count: formatNumber(totalAcademies) })}
          </div>
        </div>

        {/* Estatísticas da unidade em foco (mobile) */}
        {focusAcademyRow && focusStatistics ? (
          <>
            <div className="sa-mob-section">
              <p className="sa-mob-section__label">{t('Estatísticas · {name}', { name: focusAcademyRow.name })}</p>
              {focusPeriodChips}
              <p className="sa-mob-section__hint">
                {focusStatistics.periodLabel}
                {focusStatistics.usesClassCounterFallback ? ` · ${t('via contador da aula')}` : ''}
              </p>
              {focusStatistics.timeZoneWarning ? (
                <p className="sa-warning-note">{focusStatistics.timeZoneWarning}</p>
              ) : null}
              <div className="sa-mob-kpi-grid">
                <div className="sa-mob-kpi-tile">
                  <p className="sa-mob-kpi-tile__label">{t('Presenças')}</p>
                  <p className="sa-mob-kpi-tile__value">{formatNumber(focusStatistics.totalAttendances)}</p>
                  <p className="sa-mob-kpi-tile__sublabel">{t('{count} aulas', { count: formatNumber(focusStatistics.finishedClassCount) })}</p>
                </div>
                <div className="sa-mob-kpi-tile">
                  <p className="sa-mob-kpi-tile__label">{t('Ocupação')}</p>
                  <p className="sa-mob-kpi-tile__value">{focusStatistics.occupancyRate}%</p>
                  <p className="sa-mob-kpi-tile__sublabel">{t('média')}</p>
                </div>
                <div className="sa-mob-kpi-tile">
                  <p className="sa-mob-kpi-tile__label">{t('Média/aula')}</p>
                  <p className="sa-mob-kpi-tile__value">{formatNumber(focusStatistics.avgPerClass)}</p>
                  <p className="sa-mob-kpi-tile__sublabel">{t('alunos')}</p>
                </div>
                <div className={`sa-mob-kpi-tile ${focusStatistics.atRiskStudents > 0 ? 'sa-mob-kpi-tile--danger' : ''}`}>
                  <p className="sa-mob-kpi-tile__label">{t('Em risco')}</p>
                  <p className="sa-mob-kpi-tile__value">{formatNumber(focusStatistics.atRiskStudents)}</p>
                  <p className="sa-mob-kpi-tile__sublabel">{t('alunos')}</p>
                </div>
              </div>
            </div>

            <div className="sa-mob-section">
              <p className="sa-mob-section__label">
                {t('Dias mais frequentados')}{focusStatistics.peakWeekday ? ` · ${t('pico {label}', { label: focusStatistics.peakWeekday.label })}` : ''}
              </p>
              {focusHasNoAttendances ? <p className="sa-mob-section__hint">{focusEmptyLabel}</p> : null}
              <FocusBarList
                emptyLabel={focusEmptyLabel}
                items={focusStatistics.byWeekday.map((bucket) => ({
                  key: bucket.key,
                  label: bucket.label,
                  value: bucket.attendances,
                  caption: t('{count} aulas', { count: formatNumber(bucket.classCount) }),
                }))}
              />
            </div>

            <div className="sa-mob-section">
              <p className="sa-mob-section__label">
                {t('Horários de pico')}{focusStatistics.peakHour ? ` · ${focusStatistics.peakHour.label}` : ''}
              </p>
              <FocusBarList
                emptyLabel={focusEmptyLabel}
                items={focusStatistics.byHour.slice(0, 6).map((bucket) => ({
                  key: bucket.key,
                  label: bucket.label,
                  value: bucket.attendances,
                  caption: t('{count} aulas', { count: formatNumber(bucket.classCount) }),
                }))}
              />
            </div>

            <div className="sa-mob-section">
              <p className="sa-mob-section__label">{t('Professores mais ativos')}</p>
              {focusStatistics.professors.length > 0 ? (
                <div className="superadmin-detail-list">
                  {focusStatistics.professors.slice(0, 6).map((professor) => (
                    <div key={professor.id} className="superadmin-detail-row">
                      <span>{professor.name}</span>
                      <strong>{t('{classes} aulas · {attendances} pres.', { classes: formatNumber(professor.classCount), attendances: formatNumber(professor.totalAttendances) })}</strong>
                    </div>
                  ))}
                </div>
              ) : (
                <div className="app-empty">{focusEmptyLabel}</div>
              )}
            </div>

            <div className="sa-mob-section">
              <p className="sa-mob-section__label">{t('Faixas da unidade')}</p>
              <div className="sa-mob-belt-grid">
                {focusStatistics.belts.map((entry) => (
                  <div key={entry.key} className="sa-mob-belt-item">
                    <span className="sa-mob-belt-dot" style={{ backgroundColor: entry.color }} />
                    <strong className="sa-mob-belt-count">{formatNumber(entry.total)}</strong>
                    <p className="sa-mob-belt-name">{entry.label}</p>
                  </div>
                ))}
              </div>
            </div>

            {focusStatistics.monthlyTrend.length > 0 ? (
              <div className="sa-mob-section">
                <p className="sa-mob-section__label">{t('Tendência mensal')}</p>
                <FocusBarList
                  emptyLabel={focusEmptyLabel}
                  items={focusStatistics.monthlyTrend.map((bucket) => ({
                    key: bucket.key,
                    label: bucket.label,
                    value: bucket.attendances,
                  }))}
                />
              </div>
            ) : null}

            <div className="sa-mob-section">
              <p className="sa-mob-section__label">{t('Top frequentadores')}</p>
              {focusPeriodChips}
              <p className="sa-mob-section__hint">{focusStatistics.periodLabel}</p>
              {focusStatistics.topStudents.length > 0 ? (
                <div className="superadmin-detail-list">
                  {focusStatistics.topStudents.map((student) => (
                    <div key={student.id} className="superadmin-detail-row">
                      <span>{student.name}</span>
                      <strong>{t('{count} presenças', { count: formatNumber(student.attendanceCount) })}</strong>
                    </div>
                  ))}
                </div>
              ) : (
                <div className="app-empty">{t('Sem presenças registradas neste período.')}</div>
              )}
            </div>
          </>
        ) : null}

        {/* KPI 2×2 */}
        <div className="sa-mob-kpi-grid">
          <div className="sa-mob-kpi-tile">
            <p className="sa-mob-kpi-tile__label">{t('Academias')}</p>
            <p className="sa-mob-kpi-tile__value">{formatNumber(totalAcademies)}</p>
            <p className="sa-mob-kpi-tile__sublabel">{t('{count} ativas', { count: formatNumber(activeAcademies) })}</p>
          </div>
          <div className={`sa-mob-kpi-tile ${academiesInAttention > 0 ? 'sa-mob-kpi-tile--danger' : ''}`}>
            <p className="sa-mob-kpi-tile__label">{t('Em atenção')}</p>
            <p className="sa-mob-kpi-tile__value">{formatNumber(academiesInAttention)}</p>
            <p className="sa-mob-kpi-tile__sublabel">{t('academias')}</p>
          </div>
          <div className="sa-mob-kpi-tile">
            <p className="sa-mob-kpi-tile__label">{t('Alunos ativos')}</p>
            <p className="sa-mob-kpi-tile__value">{formatNumber(globalStudents)}</p>
            <p className="sa-mob-kpi-tile__sublabel">{t('{count} usuários', { count: formatNumber(globalUsers) })}</p>
          </div>
          <div className="sa-mob-kpi-tile">
            <p className="sa-mob-kpi-tile__label">{t('Lideranças')}</p>
            <p className="sa-mob-kpi-tile__value">{formatNumber(globalLeaders)}</p>
            <p className="sa-mob-kpi-tile__sublabel">{t('{count} master black', { count: formatNumber(globalMasterBlack) })}</p>
          </div>
        </div>

        {/* Hero dark — cobertura da rede */}
        <div className="sa-mob-health-card">
          <div className="sa-mob-health-card__left">
            <p className="sa-mob-health-card__percent">{activeShare}%</p>
            <p className="sa-mob-health-card__label">{t('Cobertura ativa')}</p>
            <p className="sa-mob-health-card__sub">
              {t('{active} de {total} academias', { active: formatNumber(activeAcademies), total: formatNumber(totalAcademies) })}
            </p>
          </div>
          <div className="sa-mob-health-card__ring">
            <svg viewBox="0 0 80 80" aria-hidden="true" className="sa-mob-ring-svg">
              <circle cx="40" cy="40" r="32" className="sa-mob-ring-track" />
              <circle
                cx="40" cy="40" r="32"
                className="sa-mob-ring-progress"
                style={{ strokeDashoffset: 201 - (activeShare / 100) * 201 }}
              />
            </svg>
          </div>
        </div>

        {/* Radar de atenção — condicional */}
        {attentionRows.length > 0 && (
          <div className="sa-mob-section">
            <p className="sa-mob-section__label">{t('Radar de atenção')}</p>
            <div className="sa-mob-alert-list">
              {attentionRows.map((academyRow) => (
                <div key={academyRow.id} className="sa-mob-alert-item">
                  <div className="sa-mob-alert-item__body">
                    <p className="sa-mob-alert-item__name">{academyRow.name}</p>
                    <p className="sa-mob-alert-item__desc">
                      {academyRow.attentionReasons[0]}
                      {academyRow.attentionReasons.length > 1
                        ? ` +${t('{count} sinal', { count: academyRow.attentionReasons.length - 1 })}`
                        : ''}
                    </p>
                  </div>
                  <span className="sa-mob-alert-badge">
                    {formatNumber(academyRow.attentionReasons.length)}
                  </span>
                </div>
              ))}
            </div>
          </div>
        )}

        <DailyTrainingChart data={dailyTraining} />

        {/* Lista de academias */}
        <div className="sa-mob-section">
          <p className="sa-mob-section__label">{t('Academias da rede')}</p>
          <div className="sa-mob-academy-list">
            {filteredRows.map((academyRow) => (
              <div
                key={academyRow.id}
                className="sa-mob-academy-row"
                role="button"
                tabIndex={0}
                onClick={() => onEnterAcademy(academyRow.id)}
              >
                <span className={`sa-mob-dot ${academyRow.status === 'active' ? 'sa-mob-dot--active' : 'sa-mob-dot--risk'}`} />
                <div className="sa-mob-academy-row__body">
                  <p className="sa-mob-academy-row__name">{academyRow.name}</p>
                </div>
                <span className="sa-mob-academy-row__meta">
                  {t('{count} alunos', { count: formatNumber(academyRow.activeStudents) })}
                </span>
                <span className="sa-mob-academy-row__chevron" aria-hidden="true">›</span>
              </div>
            ))}
          </div>
        </div>

        {/* Faixas da base ativa */}
        <div className="sa-mob-section">
          <p className="sa-mob-section__label">{t('Faixas da base ativa')}</p>
          <div className="sa-mob-belt-grid">
            {beltBreakdown.map((entry) => (
              <div key={entry.key} className="sa-mob-belt-item">
                <span className="sa-mob-belt-dot" style={{ backgroundColor: entry.color }} />
                <strong className="sa-mob-belt-count">{formatNumber(entry.total)}</strong>
                <p className="sa-mob-belt-name">{entry.label}</p>
              </div>
            ))}
          </div>
        </div>

      </div>

      {/* ── DESKTOP LAYOUT ── escondido no mobile via CSS */}
      <div className="superadmin-desktop sa-x">
        <header className="sa-desk-header sa-x-toolbar">
          <p className="sa-x-toolbar__lead">
            <strong>{t('Visão geral')}</strong> · {t('Acompanhe o desempenho da sua rede em tempo real.')}
          </p>
          <div className="sa-desk-header__actions">
            <div className="sa-date-pill">
              <CalendarDays size={16} />
              <span>{monthRangeLabel}</span>
            </div>
            <button type="button" className="sa-x-iconbtn" onClick={() => setCustomizeOpen(true)} aria-label={t('Personalizar painel')} title={t('Personalizar painel')}>
              <SlidersHorizontal size={18} aria-hidden="true" />
            </button>
            <button type="button" className="sa-x-iconbtn" onClick={toggleTv} aria-label={tvMode ? t('Sair do modo TV') : t('Modo TV')} title={tvMode ? t('Sair do modo TV') : t('Modo TV')}>
              {tvMode ? <Minimize2 size={18} aria-hidden="true" /> : <Maximize2 size={18} aria-hidden="true" />}
            </button>
            {focusAcademyRow ? (
              <button type="button" onClick={onClearFocus} className="sa-clear-focus">
                {t('Ver rede inteira')}
              </button>
            ) : null}
          </div>
        </header>

        <div className="sa-x-page">
          <div className="sa-x-main">
            {isBlockOn('insight') ? (
              <div className="sa-x-notv">
                <SaInsight onRadar={radarRows.length ? () => document.getElementById('sa-radar')?.scrollIntoView({ behavior: 'smooth', block: 'center' }) : undefined}>
                  {totalAcademies === 0
                    ? t('Nenhuma academia neste recorte. Ajuste os filtros para ver o panorama da rede.')
                    : (
                      <>
                        {richText(t('Sua rede tem {active} de {total} academias ativas, com {students} alunos ativos.'), {
                          active: formatCount(activeAcademies),
                          total: formatCount(totalAcademies),
                          students: formatCount(globalStudents),
                        })}{' '}
                        {participationRecords !== null && !participationError && participationTotals.active > 0 ? (
                          <>{richText(t('Nos últimos 3 dias, {percent} deles treinaram.'), { percent: `${participationTotals.percentage}%` })}{' '}</>
                        ) : null}
                        <b>
                          {academiesInAttention === 0
                            ? t('Nenhuma unidade pede atenção.')
                            : academiesInAttention === 1
                              ? t('1 unidade pede atenção.')
                              : t('{count} unidades pedem atenção.', { count: formatNumber(academiesInAttention) })}
                        </b>
                      </>
                    )}
                </SaInsight>
              </div>
            ) : null}

            <div className="sa-kpi-row">
              {desktopKpis.map((kpi) => {
                const KpiIcon = kpi.icon;
                return (
                  <article key={kpi.key} className="sa-kpi-card">
                    <span className="sa-kpi-card__icon">
                      <KpiIcon size={20} />
                    </span>
                    <div className="sa-kpi-card__body">
                      <p className="sa-kpi-card__label">{kpi.label}</p>
                      <p className="sa-kpi-card__value">{kpi.value}</p>
                      <p className="sa-kpi-card__note">{kpi.note}</p>
                    </div>
                  </article>
                );
              })}
              <article className={`sa-kpi-card sa-kpi-card--alert ${academiesInAttention > 0 ? 'is-active' : ''}`}>
                <span className="sa-kpi-card__icon">
                  <AlertTriangle size={20} />
                </span>
                <div className="sa-kpi-card__body">
                  <p className="sa-kpi-card__label">{t('Atenção')}</p>
                  <p className="sa-kpi-card__value">{formatNumber(academiesInAttention)}</p>
                  <p className="sa-kpi-card__note">{t('Requerem atenção')}</p>
                </div>
              </article>
            </div>

            <div className="sa-x-row sa-x-row--chart">
              <DailyTrainingChart data={dailyTraining} />
              <div className="sa-x-notv">
                <SaFocusSpotlight
                  focus={focusAcademyRow ? {
                    id: focusAcademyRow.id,
                    name: focusAcademyRow.name,
                    initials: focusAcademyRow.name.replace(/^level\s+/i, '').split(' ').slice(0, 2).map((part) => part[0]).join('').toUpperCase(),
                    subtitle: focusAcademyRow.lastActivityLabel,
                    stats: [
                      { label: t('Alunos ativos'), value: formatNumber(focusActiveStudents) },
                      { label: t('Lideranças'), value: formatNumber(focusLeaders) },
                      { label: t('Aulas ao vivo'), value: formatNumber(focusActiveClasses) },
                      { label: t('Presença média'), value: formatNumber(focusAcademyRow.averageAttendance) },
                    ],
                  } : null}
                  choices={[...filteredRows].sort((left, right) => right.activeStudents - left.activeStudents).map((row) => ({ id: row.id, name: row.name, students: row.activeStudents }))}
                  onPick={onEnterAcademy}
                  onClear={onClearFocus}
                />
              </div>
            </div>

            {isBlockOn('radar') ? (
              <div className="sa-x-notv">
                <SaRadar rows={radarRows} sectionId="sa-radar" onOpen={onEnterAcademy} />
              </div>
            ) : null}

            <div className="sa-x-row sa-x-row--even">
              {isBlockOn('activity') ? (
                <article className="sa-card">
                  <div className="sa-card__head">
                    <h3 className="sa-card__title">{t('Atividades recentes')}</h3>
                  </div>
                  {recentActivities.length > 0 ? (
                    <ul className="sa-activity-list">
                      {recentActivities.map((item) => (
                        <li key={item.id} className="sa-activity-item">
                          <span className={`sa-activity-item__icon ${item.tone}`}>
                            <Activity size={15} />
                          </span>
                          <div className="sa-activity-item__copy">
                            <p className="sa-activity-item__title">{item.title}</p>
                            <p className="sa-activity-item__desc">{item.desc}</p>
                          </div>
                          <span className="sa-activity-item__time">{item.time}</span>
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <div className="app-empty">{t('Nenhuma atividade recente registrada.')}</div>
                  )}
                </article>
              ) : null}

              {isBlockOn('health') ? (
                <article className="sa-card sa-x-notv">
                  <div className="sa-card__head">
                    <h3 className="sa-card__title">{t('Saúde da rede')}</h3>
                  </div>
                  <div className="sa-health">
                    <div className="sa-donut" style={{ background: healthRingGradient }}>
                      <div className="sa-donut__core">
                        <strong>{activeShare}%</strong>
                        <span>{academiesInAttention > 0 ? t('Em atenção') : t('Saudável')}</span>
                      </div>
                    </div>
                    <ul className="sa-legend">
                      {healthLegend.map((item) => (
                        <li key={item.key} className="sa-legend__item">
                          <span className="sa-legend__dot" style={{ background: item.color }} />
                          <div className="sa-legend__copy">
                            <span className="sa-legend__label">{item.label}</span>
                            <span className="sa-legend__detail">{item.detail}</span>
                          </div>
                          <strong className="sa-legend__value">{item.share}%</strong>
                        </li>
                      ))}
                    </ul>
                  </div>
                </article>
              ) : null}
            </div>

            <div className="sa-x-row sa-x-row--even sa-x-notv">
              {isBlockOn('belts') ? (
                <article className="sa-card">
                  <div className="sa-card__head">
                    <h3 className="sa-card__title">{t('Distribuição por faixa')}</h3>
                  </div>
                  <div className="sa-health">
                    <div className="sa-donut" style={{ background: beltRingGradient }}>
                      <div className="sa-donut__core">
                        <strong>{formatNumber(activeStudentBase)}</strong>
                        <span>{t('Alunos')}</span>
                      </div>
                    </div>
                    <ul className="sa-legend sa-legend--compact">
                      {beltBreakdown.map((entry) => (
                        <li key={entry.key} className="sa-legend__item">
                          <span className="sa-legend__dot" style={{ background: entry.color }} />
                          <span className="sa-legend__label">{entry.label}</span>
                          <span className="sa-legend__inline">
                            {formatNumber(entry.total)} ({entry.share}%)
                          </span>
                        </li>
                      ))}
                    </ul>
                  </div>
                </article>
              ) : null}

              {isBlockOn('students') ? (
                <SaStudentHealth active={studentHealth.active} risk={studentHealth.risk} inactive={studentHealth.inactive} people={studentHealth.people} />
              ) : null}
            </div>

            <div className="sa-x-row sa-x-row--even">
              {isBlockOn('ranking') ? (
                <article className="sa-card">
                  <div className="sa-card__head">
                    <h3 className="sa-card__title">{t('Ranking de academias')}</h3>
                  </div>
                  {podiumOrder.length > 0 ? (
                    <div className="sa-podium">
                      {podiumOrder.map((item) => (
                        <div
                          key={item.id}
                          className={`sa-podium__card sa-podium__card--rank-${item.rank}`}
                          role="button"
                          tabIndex={0}
                          onClick={() => onEnterAcademy(item.id)}
                          onKeyDown={(event) => event.key === 'Enter' && onEnterAcademy(item.id)}
                        >
                          <span className="sa-podium__rank">{item.rank}</span>
                          <p className="sa-podium__name">{item.name}</p>
                          <p className="sa-podium__metric">{formatNumber(item.averageAttendance)}</p>
                          <p className="sa-podium__metric-label">{t('Presença média')}</p>
                          <p className="sa-podium__students">{formatNumber(item.activeStudents)}</p>
                          <p className="sa-podium__students-label">{t('Alunos ativos')}</p>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <div className="app-empty">{t('Sem academias suficientes para o ranking.')}</div>
                  )}
                </article>
              ) : null}

              {isBlockOn('achievements') ? (
                <div className="sa-x-notv"><SaAchievements items={achievements} /></div>
              ) : null}
            </div>

            {isBlockOn('compare') ? (
              <article className="sa-card sa-x-notv">
                <div className="sa-card__head">
                  <h3 className="sa-card__title">{t('Comparar academias')}</h3>
                </div>
                <p className="sa-participation-note">
                  {t('Últimas 72 horas. Cada aluno ativo com presença conta uma vez.')}
                </p>
                {participationError && <p role="alert" className="sa-participation-note">
                  {t('Não foi possível carregar a participação. Tente recarregar a página.')}
                </p>}
                {compareRows.length > 0 ? (
                  <div className="sa-x-tablewrap">
                    <table className="sa-table sa-x-table">
                      <thead>
                        <tr>
                          {([
                            ['name', t('Academia')],
                            ['students', t('Alunos ativos')],
                            ['attendance', t('Presença média')],
                            ['participation', t('Participação nos últimos 3 dias')],
                          ] as const).map(([key, label]) => (
                            <th key={key} aria-sort={compareSort.key === key ? (compareSort.dir === 1 ? 'ascending' : 'descending') : 'none'}>
                              <button
                                type="button"
                                className="sa-x-sort"
                                onClick={() => setCompareSort((current) => ({ key, dir: current.key === key ? (current.dir === 1 ? -1 : 1) : (key === 'name' ? 1 : -1) }))}
                              >
                                {label}
                              </button>
                            </th>
                          ))}
                          <th>{t('Status')}</th>
                        </tr>
                      </thead>
                      <tbody>
                        {compareRows.map((row) => {
                          const participation = participationByAcademy.get(row.id)!;
                          const ready = participationRecords !== null && !participationError;
                          return (
                            <tr
                              key={row.id}
                              role="button"
                              tabIndex={0}
                              onClick={() => onEnterAcademy(row.id)}
                              onKeyDown={(event) => event.key === 'Enter' && onEnterAcademy(row.id)}
                            >
                              <td className="sa-table__name">{row.name}</td>
                              <td>{formatNumber(row.activeStudents)}</td>
                              <td>{formatNumber(row.averageAttendance)}</td>
                              <td>
                                <div className="sa-participation">
                                  <strong>{!ready ? (participationError ? t('Indisponível') : t('Carregando…'))
                                    : row.activeStudents === 0 ? '—' : `${participation.percentage}%`}</strong>
                                  {ready && row.activeStudents > 0 ? (
                                    <span className="sa-x-meter"><i style={{ width: `${participation.percentage}%` }} /></span>
                                  ) : null}
                                </div>
                              </td>
                              <td>
                                <span className={`sa-x-pill ${row.attentionReasons.length > 0 ? 'is-warn' : 'is-good'}`}>
                                  {row.attentionReasons.length > 0 ? t('Atenção') : t('Estável')}
                                </span>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                ) : (
                  <div className="app-empty">{t('Nenhuma academia disponível neste recorte.')}</div>
                )}
              </article>
            ) : null}

        {focusAcademyRow ? (
          <article className="sa-card sa-card--focus">
            <div className="sa-card__head">
              <div className="flex items-center gap-3">
                <span className="sa-kpi-card__icon">
                  <Building2 size={18} />
                </span>
                <div>
                  <p className="app-section-label">{t('Academia em foco')}</p>
                  <h3 className="sa-card__title">{focusAcademyRow.name}</h3>
                </div>
              </div>
              <span className={getStatusBadgeClass(focusAcademyRow.status)}>
                {getStatusLabel(focusAcademyRow.status)}
              </span>
            </div>

            <div className="superadmin-chip-row superadmin-focus-panel__chips">
              <span className="app-badge app-badge--muted">{focusAcademyRow.timezone}</span>
              <span className="app-badge app-badge--gold">{focusAcademyRow.lastActivityLabel}</span>
              {focusAcademyRow.attentionReasons.length > 0 ? (
                <span className="app-badge app-badge--danger">
                  {t('{count} sinais ativos', { count: formatNumber(focusAcademyRow.attentionReasons.length) })}
                </span>
              ) : (
                <span className="app-badge app-badge--success">{t('Operação estável')}</span>
              )}
            </div>

            <div className="superadmin-focus-stats">
              {focusStats.map((metric, index) => (
                <div key={`${metric.label}-${index}`} className="superadmin-mini-stat">
                  <span>{metric.label}</span>
                  <strong>{metric.value}</strong>
                </div>
              ))}
            </div>

            <div className="superadmin-focus-panel__grid">
              <div className="superadmin-subsection">
                <div className="superadmin-subsection__header">
                  <div className="flex items-center gap-2">
                    <Activity size={16} />
                    <strong>{t('Resumo operacional')}</strong>
                  </div>
                  <span>{focusAcademyRow.timezone}</span>
                </div>
                <div className="superadmin-detail-list">
                  {focusOperationalRows.map((row, index) => (
                    <div key={`${row.label}-${index}`} className="superadmin-detail-row">
                      <span>{row.label}</span>
                      <strong>{row.value}</strong>
                    </div>
                  ))}
                </div>
              </div>

              <div className="superadmin-subsection">
                <div className="superadmin-subsection__header">
                  <div className="flex items-center gap-2">
                    <ShieldCheck size={16} />
                    <strong>{t('Instrutores da unidade')}</strong>
                  </div>
                  <span>{focusInstructors.length}</span>
                </div>
                {focusInstructors.length > 0 ? (
                  <div className="superadmin-detail-list">
                    {focusInstructors.map((instructor) => (
                      <div
                        key={instructor.id}
                        className="superadmin-detail-row superadmin-detail-row--clickable"
                        role="button"
                        tabIndex={0}
                        onClick={() => setEditingInstructor(instructor)}
                        onKeyDown={(event) => event.key === 'Enter' && setEditingInstructor(instructor)}
                      >
                        <div>
                          <p className="text-sm font-bold">{instructor.displayName}</p>
                          <p className="text-xs text-[color:var(--text-soft)]">{instructor.email}</p>
                        </div>
                        <span className="app-badge app-badge--gold">
                          {academy?.headCoachUserId === instructor.id && instructor.role === 'professor' ? t('Head Coach') : t('Instrutor')}
                        </span>
                      </div>
                    ))}
                  </div>
                ) : (
                  <div className="app-empty">{t('Nenhum instrutor ativo nesta unidade.')}</div>
                )}
              </div>
            </div>
          </article>
        ) : null}

        {focusAcademyRow && focusStatistics ? (
          <>
            <div className="sa-focus-period">
              <div>
                <p className="app-section-label">{t('Período das estatísticas')}</p>
                <p className="sa-focus-period__hint">
                  {focusStatistics.periodLabel}
                  {focusStatistics.usesClassCounterFallback ? ` · ${t('via contador da aula')}` : ''}
                </p>
                {focusStatistics.timeZoneWarning ? (
                  <p className="sa-warning-note">{focusStatistics.timeZoneWarning}</p>
                ) : null}
              </div>
              {focusPeriodChips}
            </div>

            <div className="sa-row sa-row--triple">
              <article className="sa-card">
                <div className="sa-card__head">
                  <h3 className="sa-card__title">{t('Dias mais frequentados')}</h3>
                  <span className="app-badge app-badge--muted">
                    {focusStatistics.peakWeekday
                      ? t('Pico: {label}', { label: focusStatistics.peakWeekday.label })
                      : t('{count} aulas', { count: formatNumber(focusStatistics.finishedClassCount) })}
                  </span>
                </div>
                {focusHasNoAttendances ? <p className="sa-focus-period__hint">{focusEmptyLabel}</p> : null}
                <FocusBarList
                  emptyLabel={focusEmptyLabel}
                  items={focusStatistics.byWeekday.map((bucket) => ({
                    key: bucket.key,
                    label: bucket.label,
                    value: bucket.attendances,
                    caption: t('{count} aulas', { count: formatNumber(bucket.classCount) }),
                  }))}
                />
              </article>

              <article className="sa-card">
                <div className="sa-card__head">
                  <h3 className="sa-card__title">{t('Horários de pico')}</h3>
                  <span className="app-badge app-badge--muted">
                    {focusStatistics.peakHour
                      ? t('Pico: {label}', { label: focusStatistics.peakHour.label })
                      : t('{count} aulas', { count: formatNumber(focusStatistics.finishedClassCount) })}
                  </span>
                </div>
                <FocusBarList
                  emptyLabel={focusEmptyLabel}
                  items={focusStatistics.byHour.slice(0, 8).map((bucket) => ({
                    key: bucket.key,
                    label: bucket.label,
                    value: bucket.attendances,
                    caption: t('{count} aulas', { count: formatNumber(bucket.classCount) }),
                  }))}
                />
              </article>

              <article className="sa-card">
                <div className="sa-card__head">
                  <h3 className="sa-card__title">{t('Tendência mensal')}</h3>
                  <TrendingUp size={16} />
                </div>
                <FocusBarList
                  emptyLabel={focusEmptyLabel}
                  items={focusStatistics.monthlyTrend.map((bucket) => ({
                    key: bucket.key,
                    label: bucket.label,
                    value: bucket.attendances,
                  }))}
                />
              </article>
            </div>

            <div className="sa-row sa-row--duo">
              <article className="sa-card">
                <div className="sa-card__head">
                  <h3 className="sa-card__title">{t('Professores mais ativos')}</h3>
                  <span className="app-badge app-badge--gold">{formatNumber(focusStatistics.professors.length)}</span>
                </div>
                {focusStatistics.professors.length > 0 ? (
                  <table className="sa-table">
                    <thead>
                      <tr>
                        <th>{t('Professor')}</th>
                        <th>{t('Aulas')}</th>
                        <th>{t('Presenças')}</th>
                        <th>{t('Média')}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {focusStatistics.professors.slice(0, 8).map((professor) => (
                        <tr key={professor.id}>
                          <td className="sa-table__name">{professor.name}</td>
                          <td>{formatNumber(professor.classCount)}</td>
                          <td>{formatNumber(professor.totalAttendances)}</td>
                          <td>{formatNumber(professor.avgPerClass)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                ) : (
                  <div className="app-empty">{t('Nenhuma aula realizada com professor registrado.')}</div>
                )}
              </article>

              <article className="sa-card">
                <div className="sa-card__head">
                  <h3 className="sa-card__title">{t('Aulas e ocupação')}</h3>
                  <BarChart3 size={16} />
                </div>
                <div className="superadmin-focus-stats">
                  <div className="superadmin-mini-stat">
                    <span>{t('Ocupação média')}</span>
                    <strong>{focusStatistics.occupancyRate}%</strong>
                  </div>
                  <div className="superadmin-mini-stat">
                    <span>{t('Presença média/aula')}</span>
                    <strong>{formatNumber(focusStatistics.avgPerClass)}</strong>
                  </div>
                  <div className="superadmin-mini-stat">
                    <span>{t('Aulas realizadas')}</span>
                    <strong>{formatNumber(focusStatistics.finishedClassCount)}</strong>
                  </div>
                  <div className="superadmin-mini-stat">
                    <span>{t('Cancelamento')}</span>
                    <strong>{focusStatistics.cancellationRate}%</strong>
                  </div>
                </div>
                <div className="superadmin-detail-list">
                  <div className="superadmin-detail-row">
                    <span>{t('Presenças totais')}</span>
                    <strong>{formatNumber(focusStatistics.totalAttendances)}</strong>
                  </div>
                  <div className="superadmin-detail-row">
                    <span>{t('Agendadas / Ao vivo')}</span>
                    <strong>
                      {formatNumber(focusStatistics.classStatusCounts.scheduled)} / {formatNumber(focusStatistics.classStatusCounts.active)}
                    </strong>
                  </div>
                  <div className="superadmin-detail-row">
                    <span>{t('Canceladas')}</span>
                    <strong>{formatNumber(focusStatistics.classStatusCounts.cancelled)}</strong>
                  </div>
                  <div className="superadmin-detail-row">
                    <span>{t('Tatame mais usado')}</span>
                    <strong>
                      {focusStatistics.topTatame
                        ? `${focusStatistics.topTatame.name} (${formatNumber(focusStatistics.topTatame.classCount)})`
                        : '—'}
                    </strong>
                  </div>
                </div>
              </article>
            </div>

            <div className="sa-row sa-row--duo">
              <article className="sa-card">
                <div className="sa-card__head">
                  <h3 className="sa-card__title">{t('Faixas da unidade')}</h3>
                </div>
                <div className="sa-health">
                  <div className="sa-donut" style={{ background: focusStatistics.beltRingGradient }}>
                    <div className="sa-donut__core">
                      <strong>{formatNumber(focusStatistics.activeStudents)}</strong>
                      <span>{t('Alunos')}</span>
                    </div>
                  </div>
                  <ul className="sa-legend sa-legend--compact">
                    {focusStatistics.belts.map((belt) => (
                      <li key={belt.key} className="sa-legend__item">
                        <span className="sa-legend__dot" style={{ background: belt.color }} />
                        <span className="sa-legend__label">{belt.label}</span>
                        <span className="sa-legend__inline">
                          {formatNumber(belt.total)} ({belt.share}%)
                        </span>
                      </li>
                    ))}
                  </ul>
                </div>
              </article>

              <article className="sa-card">
                <div className="sa-card__head">
                  <h3 className="sa-card__title">{t('Alunos da unidade')}</h3>
                  <Users size={16} />
                </div>
                <div className="superadmin-focus-stats">
                  <div className="superadmin-mini-stat">
                    <span>{t('Ativos')}</span>
                    <strong>{formatNumber(focusStatistics.activeStudents)}</strong>
                  </div>
                  <div className="superadmin-mini-stat">
                    <span>{t('Novos (30d)')}</span>
                    <strong>{formatNumber(focusStatistics.newStudents)}</strong>
                  </div>
                  <div className="superadmin-mini-stat">
                    <span>{t('Em risco')}</span>
                    <strong>{formatNumber(focusStatistics.atRiskStudents)}</strong>
                  </div>
                  <div className="superadmin-mini-stat">
                    <span>{t('Convidados')}</span>
                    <strong>{formatNumber(focusStatistics.invitedStudents)}</strong>
                  </div>
                </div>
                <div className="sa-card__subhead">
                  <strong>{t('Top frequentadores')}</strong>
                  <span className="app-badge app-badge--muted">{focusStatistics.periodLabel}</span>
                </div>
                {focusStatistics.topStudents.length > 0 ? (
                  <div className="superadmin-detail-list">
                    {focusStatistics.topStudents.map((student) => (
                      <div key={student.id} className="superadmin-detail-row">
                        <span>{student.name}</span>
                        <strong>{t('{count} presenças', { count: formatNumber(student.attendanceCount) })}</strong>
                      </div>
                    ))}
                  </div>
                ) : (
                  <div className="app-empty">{t('Sem presenças registradas neste período.')}</div>
                )}
              </article>
            </div>
          </>
        ) : null}
          </div>

          {isBlockOn('side') ? (
            <div className="sa-x-sidewrap sa-x-notv">
              <SaSidePanel
                userName={shell.firstName}
                onNewAcademy={() => shell.navigate('management')}
                onNewNotice={() => shell.navigate('notifications')}
                onReport={() => shell.navigate('controle-total')}
                events={upcomingEvents}
              />
            </div>
          ) : null}
        </div>
      </div>

      <SaCustomizeDrawer
        open={customizeOpen}
        blocks={customizeBlocks}
        visible={blocksVisible}
        onToggle={(key) => updateBlocks({ ...blocksVisible, [key]: blocksVisible[key] === false })}
        onAll={(on) => updateBlocks(Object.fromEntries(customizeBlocks.map((block) => [block.key, on])))}
        onClose={() => setCustomizeOpen(false)}
      />

    </div>
  );
};

export default SuperadminDashboardView;
