import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { calculateRecentParticipation, PARTICIPATION_WINDOW_MS } from '../attendanceUtils';
import { subscribeToRecentParticipation } from '../services/firebase/data';
import { getBeltMeta } from '../beltCatalog';
import {
  FOCUS_PERIOD_OPTIONS,
  MONTH_WEEK_HEADER,
  resolveFocusPeriod,
  type FocusPeriodPreset,
} from '../calendarUtils';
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
  /**
   * 'network' (padrao): Central do superadmin, a rede inteira.
   * 'unit': Central da unidade do Head Coach — travada numa unidade, sem os blocos de rede
   * (comparar/ranking/radar de academias) e sem a consulta global de participacao.
   */
  scope?: 'network' | 'unit';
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

const beltBreakdownConfig = [
  { key: 'branca', label: 'Branca', color: 'rgba(236, 239, 246, 0.92)' },
  { key: 'azul', label: 'Azul', color: 'rgba(90, 144, 255, 0.92)' },
  { key: 'roxa', label: 'Roxa', color: 'rgba(148, 92, 255, 0.9)' },
  { key: 'marrom', label: 'Marrom', color: 'rgba(172, 109, 72, 0.9)' },
  { key: 'preta', label: 'Preta', color: 'rgba(42, 44, 51, 0.95)' },
  { key: 'kids', label: 'Kids', color: 'rgba(120, 199, 115, 0.92)' },
  { key: 'outras', label: 'Outras', color: 'rgba(196, 151, 70, 0.85)' },
] as const;

function isMasterBlack(user: FirestoreEntity<UserRecord>) {
  const belt = user.belt.trim().toLowerCase();
  const isBlack = belt === 'black' || belt === 'preta';
  const isLeader = user.role === 'professor' || user.role === 'superadmin';
  return isBlack && isLeader;
}

function formatNumber(value: number) {
  return value.toLocaleString(getLocale());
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

function percentOf(value: number, total: number) {
  if (total <= 0) {
    return 0;
  }

  return Math.round((value / total) * 100);
}

function normalizeBelt(belt: string) {
  const normalized = belt.trim().toLowerCase();
  const meta = getBeltMeta(normalized);

  if (meta.track === 'kids' && normalized !== 'white' && normalized !== 'branca') {
    return 'kids';
  }

  switch (normalized) {
    case 'white':
    case 'branca':
      return 'branca';
    case 'blue':
    case 'azul':
      return 'azul';
    case 'purple':
    case 'roxa':
      return 'roxa';
    case 'brown':
    case 'marrom':
      return 'marrom';
    case 'black':
    case 'preta':
      return 'preta';
    default:
      return 'outras';
  }
}

function safeToDate(value: { toDate?: () => Date; seconds?: number } | null | undefined): Date | undefined {
  if (!value) return undefined;
  if (typeof value.toDate === 'function') return value.toDate();
  if (typeof value.seconds === 'number') return new Date(value.seconds * 1000);
  return undefined;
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

function getDaysSince(date: Date | null) {
  if (!date) {
    return null;
  }

  const difference = Date.now() - date.getTime();
  return Math.max(0, Math.floor(difference / (1000 * 60 * 60 * 24)));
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

const WEEKDAY_SHORT_TO_INDEX: Record<string, number> = {
  Mon: 0,
  Tue: 1,
  Wed: 2,
  Thu: 3,
  Fri: 4,
  Sat: 5,
  Sun: 6,
};

const MONTH_LABELS_PT = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'] as const;

const DEFAULT_TIME_ZONE = 'America/Sao_Paulo';

interface ZonedParts {
  weekdayIndex: number;
  hour: number;
  monthKey: string;
  monthLabel: string;
}

function buildZonedFormatter(timeZone: string): Intl.DateTimeFormat {
  return new Intl.DateTimeFormat('en-US', {
    timeZone,
    weekday: 'short',
    hour: '2-digit',
    hour12: false,
    year: 'numeric',
    month: '2-digit',
  });
}

interface ResolvedTimeZone {
  formatter: Intl.DateTimeFormat;
  timeZone: string;
  requested: string;
  isValid: boolean;
}

// `academy.timezone` e texto livre: valores como "Brasilia", "GMT-3" ou "BRT" fazem o
// Intl.DateTimeFormat lancar RangeError. Antes isso derrubava a conversao de TODA aula em
// silencio — dias/horarios/tendencia ficavam zerados mesmo com centenas de aulas. Agora
// validamos uma vez, caimos para America/Sao_Paulo e avisamos na tela.
function resolveTimeZone(candidate: string | undefined): ResolvedTimeZone {
  const requested = (candidate ?? '').trim();

  if (requested) {
    try {
      return { formatter: buildZonedFormatter(requested), timeZone: requested, requested, isValid: true };
    } catch {
      // valor invalido — segue para o padrao
    }
  }

  return {
    formatter: buildZonedFormatter(DEFAULT_TIME_ZONE),
    timeZone: DEFAULT_TIME_ZONE,
    requested,
    isValid: !requested,
  };
}

// Deriva dia-da-semana (0=Seg..6=Dom), hora e mês de uma data NA TIMEZONE da academia.
// Usa Intl.DateTimeFormat porque getDay()/getHours() usariam o fuso do navegador.
// Recebe o formatter pronto: são centenas de aulas por cálculo, uma instância só.
function getZonedParts(date: Date, formatter: Intl.DateTimeFormat): ZonedParts | null {
  try {
    const parts = formatter.formatToParts(date);

    const lookup = (type: string) => parts.find((part) => part.type === type)?.value ?? '';
    const weekdayIndex = WEEKDAY_SHORT_TO_INDEX[lookup('weekday')] ?? -1;
    const hour = Number.parseInt(lookup('hour'), 10) % 24;
    const monthValue = lookup('month');
    const yearValue = lookup('year');
    const monthNumber = Number.parseInt(monthValue, 10);

    if (weekdayIndex < 0 || Number.isNaN(hour) || Number.isNaN(monthNumber)) {
      return null;
    }

    return {
      weekdayIndex,
      hour,
      monthKey: `${yearValue}-${monthValue}`,
      monthLabel: `${t(MONTH_LABELS_PT[monthNumber - 1] ?? '')}/${yearValue.slice(-2)}`,
    };
  } catch {
    return null;
  }
}

interface FocusBar {
  key: string;
  label: string;
  attendances: number;
  classCount: number;
}

interface FocusProfessor {
  id: string;
  name: string;
  classCount: number;
  totalAttendances: number;
  avgPerClass: number;
}

interface FocusBeltSlice {
  key: string;
  label: string;
  color: string;
  total: number;
  share: number;
}

interface FocusTopStudent {
  id: string;
  name: string;
  attendanceCount: number;
}

interface FocusStatistics {
  finishedClassCount: number;
  totalAttendances: number;
  avgPerClass: number;
  occupancyRate: number;
  cancellationRate: number;
  byWeekday: FocusBar[];
  peakWeekday: FocusBar | null;
  byHour: FocusBar[];
  peakHour: FocusBar | null;
  monthlyTrend: Array<{ key: string; label: string; attendances: number }>;
  professors: FocusProfessor[];
  topProfessor: FocusProfessor | null;
  classStatusCounts: { scheduled: number; active: number; finished: number; cancelled: number };
  topTatame: { name: string; classCount: number } | null;
  belts: FocusBeltSlice[];
  beltRingGradient: string;
  activeStudents: number;
  invitedStudents: number;
  suspendedStudents: number;
  newStudents: number;
  atRiskStudents: number;
  topStudents: FocusTopStudent[];
  periodLabel: string;
  // true quando nao ha documentos de presenca carregados no periodo e os numeros
  // vieram do contador desnormalizado da aula (currentAttendanceCount).
  usesClassCounterFallback: boolean;
  // Diagnostico do estado vazio: quantas aulas a unidade tem no total (sem filtro de
  // periodo) e quantas entraram no periodo escolhido.
  loadedClassCount: number;
  // Preenchido quando `academy.timezone` nao e um fuso IANA valido.
  timeZoneWarning: string | null;
  // Presencas que os proprios perfis dos alunos declaram — independe da consulta de
  // presencas, entao serve para distinguir "sem check-in" de "nao carregou".
  profileAttendanceTotal: number;
}

// Lista de barras horizontais reaproveitada por desktop e mobile.
const FocusBarList: React.FC<{
  items: Array<{ key: string; label: string; value: number; caption?: string }>;
  emptyLabel: string;
}> = ({ items, emptyLabel }) => {
  if (items.length === 0) {
    return <div className="app-empty">{emptyLabel}</div>;
  }

  const max = items.reduce((largest, item) => Math.max(largest, item.value), 0);

  return (
    <div className="superadmin-bar-list">
      {items.map((item) => (
        <div key={item.key} className="superadmin-bar-item">
          <div className="superadmin-bar-item__header">
            <span>{item.label}</span>
            <strong>{formatNumber(item.value)}</strong>
          </div>
          <div className="superadmin-bar superadmin-bar--thin">
            <span style={{ width: `${max > 0 ? Math.max(6, Math.round((item.value / max) * 100)) : 0}%` }} />
          </div>
          {item.caption ? <p className="superadmin-bar-item__footer">{item.caption}</p> : null}
        </div>
      ))}
    </div>
  );
};

const SuperadminDashboardView: React.FC<SuperadminDashboardViewProps> = ({
  scope = 'network',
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
  const isUnitScope = scope === 'unit';
  useEffect(() => {
    const timer = window.setInterval(() => setParticipationNow(Date.now()), 60_000);
    return () => window.clearInterval(timer);
  }, []);
  useEffect(() => {
    setParticipationRecords(null);
    setParticipationError(false);
    // A participacao da rede e uma consulta global de presencas (so o superadmin le). Na
    // Central da unidade ela nao aparece (so alimenta o resumo e a comparacao de academias).
    if (isUnitScope) {
      setParticipationRecords([]);
      return undefined;
    }
    return subscribeToRecentParticipation(
      new Date(participationHour * 3_600_000 - PARTICIPATION_WINDOW_MS),
      setParticipationRecords,
      () => setParticipationError(true),
    );
  }, [isUnitScope, participationHour]);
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
      ? Math.round(activeStudents.reduce((sum, entry) => sum + (entry.attendanceCount ?? 0), 0) / activeStudents.length)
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

  const focusPeriodRange = useMemo(() => resolveFocusPeriod(focusPeriod), [focusPeriod]);

  // Estatísticas detalhadas da unidade em foco — calculadas no cliente a partir das
  // presenças reais (coleção `attendances`) da janela em foco, com as aulas entrando
  // como fonte de horário/professor/tatame.
  const focusStatistics = useMemo<FocusStatistics | null>(() => {
    if (!selectedAcademyId) {
      return null;
    }

    const zone = resolveTimeZone(academy?.timezone);
    const nowMillis = Date.now();
    const classById = new Map(classes.map((item) => [item.id, item]));

    // Data de referência da presença: o horário da aula (melhor para "horários de pico");
    // quando a aula não está carregada, o próprio check-in.
    const periodAttendances = attendances
      .filter((entry) => entry.academyId === selectedAcademyId && entry.countsAsAttendance !== false)
      .map((entry) => {
        const lesson = classById.get(entry.classId);
        const referenceDate = safeToDate(lesson?.scheduledStart)
          ?? safeToDate(entry.checkedInAt)
          ?? safeToDate(entry.createdAt)
          ?? null;
        return { entry, referenceDate };
      })
      .filter((item): item is { entry: FirestoreEntity<AttendanceRecord>; referenceDate: Date } => {
        if (!item.referenceDate) {
          return false;
        }
        const millis = item.referenceDate.getTime();
        return millis >= focusPeriodRange.startMillis && millis <= focusPeriodRange.endMillis;
      });

    const attendanceCountByClassId = new Map<string, number>();
    periodAttendances.forEach(({ entry }) => {
      attendanceCountByClassId.set(entry.classId, (attendanceCountByClassId.get(entry.classId) ?? 0) + 1);
    });

    // Uma aula entra nas estatísticas quando foi de fato REALIZADA dentro do período:
    // finalizada, em andamento, com check-ins, ou simplesmente porque o horário dela já
    // passou — muitos professores nunca clicam em "Finalizar", e antes essas unidades
    // viam dias, horários e tendência zerados.
    const heldClasses = classes.filter((item) => {
      if (item.status === 'cancelled') {
        return false;
      }

      const start = safeToDate(item.scheduledStart);
      const startMillis = start ? start.getTime() : null;

      if (startMillis === null) {
        return (attendanceCountByClassId.get(item.id) ?? 0) > 0;
      }

      if (startMillis < focusPeriodRange.startMillis || startMillis > focusPeriodRange.endMillis) {
        return false;
      }

      return item.status === 'finished'
        || item.status === 'active'
        || (attendanceCountByClassId.get(item.id) ?? 0) > 0
        || (item.currentAttendanceCount ?? 0) > 0
        || startMillis < nowMillis;
    });

    // Sem nenhum documento de presença no período (ainda carregando, ou base antiga sem
    // check-in registrado) caímos no contador desnormalizado da aula para não regredir.
    const usesClassCounterFallback = periodAttendances.length === 0;
    const attendancesForClass = (item: FirestoreEntity<ClassRecord>) => (
      usesClassCounterFallback
        ? (item.currentAttendanceCount ?? 0)
        : (attendanceCountByClassId.get(item.id) ?? 0)
    );

    const weekdayBuckets = MONTH_WEEK_HEADER.map((label) => ({ label: t(label), attendances: 0, classCount: 0 }));
    const hourBuckets = new Map<number, { attendances: number; classCount: number }>();
    const monthBuckets = new Map<string, { label: string; attendances: number }>();
    const professorBuckets = new Map<string, FocusProfessor>();
    const tatameBuckets = new Map<string, number>();

    heldClasses.forEach((item) => {
      const start = safeToDate(item.scheduledStart);

      if (start) {
        const zoned = getZonedParts(start, zone.formatter);
        if (zoned) {
          const fallbackAttendances = usesClassCounterFallback ? (item.currentAttendanceCount ?? 0) : 0;

          weekdayBuckets[zoned.weekdayIndex].classCount += 1;
          weekdayBuckets[zoned.weekdayIndex].attendances += fallbackAttendances;

          const hourBucket = hourBuckets.get(zoned.hour) ?? { attendances: 0, classCount: 0 };
          hourBucket.classCount += 1;
          hourBucket.attendances += fallbackAttendances;
          hourBuckets.set(zoned.hour, hourBucket);

          const monthBucket = monthBuckets.get(zoned.monthKey) ?? { label: zoned.monthLabel, attendances: 0 };
          monthBucket.attendances += fallbackAttendances;
          monthBuckets.set(zoned.monthKey, monthBucket);
        }
      }

      const professorId = item.professorId || 'desconhecido';
      const resolvedName = item.professorName
        || academyUsers.find((user) => user.id === item.professorId)?.displayName
        || t('Professor');
      const professorBucket = professorBuckets.get(professorId)
        ?? { id: professorId, name: resolvedName, classCount: 0, totalAttendances: 0, avgPerClass: 0 };
      professorBucket.classCount += 1;
      professorBucket.totalAttendances += attendancesForClass(item);
      professorBuckets.set(professorId, professorBucket);

      const tatame = (item.tatame || '').trim();
      if (tatame) {
        tatameBuckets.set(tatame, (tatameBuckets.get(tatame) ?? 0) + 1);
      }
    });

    periodAttendances.forEach(({ referenceDate }) => {
      const zoned = getZonedParts(referenceDate, zone.formatter);
      if (!zoned) {
        return;
      }

      weekdayBuckets[zoned.weekdayIndex].attendances += 1;

      const hourBucket = hourBuckets.get(zoned.hour) ?? { attendances: 0, classCount: 0 };
      hourBucket.attendances += 1;
      hourBuckets.set(zoned.hour, hourBucket);

      const monthBucket = monthBuckets.get(zoned.monthKey) ?? { label: zoned.monthLabel, attendances: 0 };
      monthBucket.attendances += 1;
      monthBuckets.set(zoned.monthKey, monthBucket);
    });

    const byWeekday: FocusBar[] = weekdayBuckets.map((bucket, index) => ({
      key: String(index),
      label: bucket.label,
      attendances: bucket.attendances,
      classCount: bucket.classCount,
    }));
    const peakWeekday = [...byWeekday]
      .filter((bucket) => bucket.classCount > 0)
      .sort((left, right) => right.attendances - left.attendances)[0] ?? null;

    const byHour: FocusBar[] = [...hourBuckets.entries()]
      .sort((left, right) => right[1].attendances - left[1].attendances)
      .map(([hour, value]) => ({
        key: String(hour),
        label: `${String(hour).padStart(2, '0')}h`,
        attendances: value.attendances,
        classCount: value.classCount,
      }));
    const peakHour = byHour[0] ?? null;

    const monthlyTrend = [...monthBuckets.entries()]
      .sort((left, right) => left[0].localeCompare(right[0]))
      .slice(-12)
      .map(([key, value]) => ({ key, label: value.label, attendances: value.attendances }));

    const professors = [...professorBuckets.values()]
      .map((professor) => ({
        ...professor,
        avgPerClass: professor.classCount > 0 ? Math.round(professor.totalAttendances / professor.classCount) : 0,
      }))
      .sort((left, right) => right.classCount - left.classCount || right.totalAttendances - left.totalAttendances);

    const classStatusCounts = {
      scheduled: classes.filter((item) => item.status === 'scheduled').length,
      active: classes.filter((item) => item.status === 'active').length,
      finished: classes.filter((item) => item.status === 'finished').length,
      cancelled: classes.filter((item) => item.status === 'cancelled').length,
    };
    const cancellationDenominator = classStatusCounts.finished + classStatusCounts.cancelled;
    const cancellationRate = cancellationDenominator > 0
      ? Math.round((classStatusCounts.cancelled / cancellationDenominator) * 100)
      : 0;

    const occupancyClasses = heldClasses.filter((item) => (item.capacity ?? 0) > 0);
    const occupancyRate = occupancyClasses.length > 0
      ? Math.round(
        (occupancyClasses.reduce(
          (sum, item) => sum + Math.min(1, attendancesForClass(item) / (item.capacity || 1)),
          0,
        ) / occupancyClasses.length) * 100,
      )
      : 0;

    const totalAttendances = usesClassCounterFallback
      ? heldClasses.reduce((sum, item) => sum + (item.currentAttendanceCount ?? 0), 0)
      : periodAttendances.length;
    const avgPerClass = heldClasses.length > 0
      ? Math.round(totalAttendances / heldClasses.length)
      : 0;

    const topTatameEntry = [...tatameBuckets.entries()].sort((left, right) => right[1] - left[1])[0];
    const topTatame = topTatameEntry ? { name: topTatameEntry[0], classCount: topTatameEntry[1] } : null;

    const students = academyUsers.filter((user) => user.role === 'student');
    const activeStudentsList = students.filter((user) => user.status === 'active');

    let beltCursor = 0;
    const belts: FocusBeltSlice[] = beltBreakdownConfig.map((belt) => {
      const total = activeStudentsList.filter((user) => normalizeBelt(user.belt) === belt.key).length;
      return {
        key: belt.key,
        label: t(belt.label),
        color: belt.color,
        total,
        share: percentOf(total, activeStudentsList.length),
      };
    });
    const beltSegments = belts
      .filter((belt) => belt.total > 0)
      .map((belt) => {
        const segmentStart = beltCursor * 3.6;
        beltCursor += belt.share;
        return `${belt.color} ${segmentStart}deg ${beltCursor * 3.6}deg`;
      });
    const beltRingGradient = beltSegments.length > 0
      ? `conic-gradient(${beltSegments.join(', ')}, rgba(127, 127, 147, 0.16) ${beltCursor * 3.6}deg 360deg)`
      : 'conic-gradient(rgba(127, 127, 147, 0.16) 0deg 360deg)';

    const newStudents = students.filter((user) => {
      const daysSince = getDaysSince(safeToDate(user.createdAt) ?? null);
      return daysSince !== null && daysSince <= 30;
    }).length;
    const atRiskStudents = activeStudentsList.filter((user) => {
      const daysSince = getDaysSince(safeToDate(user.lastAttendanceAt) ?? null);
      return daysSince === null || daysSince > 21;
    }).length;
    // "Tudo" mantém o total oficial do aluno (inclui bônus manual). Nos demais períodos
    // o ranking vem das presenças da janela escolhida.
    const userById = new Map(academyUsers.map((user) => [user.id, user]));
    const attendanceCountByUserId = new Map<string, number>();
    periodAttendances.forEach(({ entry }) => {
      attendanceCountByUserId.set(entry.userId, (attendanceCountByUserId.get(entry.userId) ?? 0) + 1);
    });

    const topStudents: FocusTopStudent[] = focusPeriod === 'total' || usesClassCounterFallback
      ? [...activeStudentsList]
        .sort((left, right) => (right.attendanceCount ?? 0) - (left.attendanceCount ?? 0))
        .slice(0, 5)
        .map((user) => ({ id: user.id, name: user.displayName, attendanceCount: user.attendanceCount ?? 0 }))
      : [...attendanceCountByUserId.entries()]
        .filter(([userId]) => (userById.get(userId)?.role ?? 'student') === 'student')
        .sort((left, right) => right[1] - left[1])
        .slice(0, 5)
        .map(([userId, attendanceCount]) => ({
          id: userId,
          name: userById.get(userId)?.displayName ?? t('Aluno'),
          attendanceCount,
        }));

    return {
      finishedClassCount: heldClasses.length,
      totalAttendances,
      avgPerClass,
      occupancyRate,
      cancellationRate,
      byWeekday,
      peakWeekday,
      byHour,
      peakHour,
      monthlyTrend,
      professors,
      topProfessor: professors[0] ?? null,
      classStatusCounts,
      topTatame,
      belts,
      beltRingGradient,
      activeStudents: activeStudentsList.length,
      invitedStudents: students.filter((user) => user.status === 'invited').length,
      suspendedStudents: students.filter((user) => user.status === 'suspended').length,
      newStudents,
      atRiskStudents,
      topStudents,
      periodLabel: focusPeriodRange.label,
      usesClassCounterFallback,
      loadedClassCount: classes.length,
      timeZoneWarning: zone.isValid
        ? null
        : t('Fuso horário "{requested}" não é reconhecido — usando {zone}. Corrija em Gestão › Academia.', { requested: zone.requested, zone: zone.timeZone }),
      profileAttendanceTotal: activeStudentsList.reduce((sum, user) => sum + (user.attendanceCount ?? 0), 0),
    } satisfies FocusStatistics;
  }, [attendances, classes, academyUsers, academy?.timezone, focusPeriod, focusPeriodRange, selectedAcademyId]);
  // Explica POR QUE um card está vazio: sem aula cadastrada, sem aula no período escolhido,
  // ou aulas realizadas sem nenhuma presença lançada. Reaproveitado no desktop e no mobile.
  const focusEmptyLabel = !focusStatistics
    ? t('Sem dados.')
    : focusStatistics.loadedClassCount === 0
      ? t('Nenhuma aula cadastrada nesta unidade.')
      : focusStatistics.finishedClassCount === 0
        ? t('Nenhuma aula realizada em "{period}". A unidade tem {count} aulas no histórico — experimente um período maior.', { period: focusStatistics.periodLabel, count: formatNumber(focusStatistics.loadedClassCount) })
        : attendancesError
          ? t('Não foi possível carregar as presenças: {error}', { error: attendancesError })
          : focusStatistics.profileAttendanceTotal > 0
            // Os perfis somam presenças mas a consulta não trouxe nenhuma: o problema está no
            // acesso aos documentos (índice/regra/janela), não na ausência de check-in.
            ? t('{classes} aulas no período. Os alunos somam {total} presenças no perfil, mas nenhuma foi carregada — verifique os índices do Firestore.', { classes: formatNumber(focusStatistics.finishedClassCount), total: formatNumber(focusStatistics.profileAttendanceTotal) })
            : t('{classes} aulas realizadas no período, nenhum check-in registrado.', { classes: formatNumber(focusStatistics.finishedClassCount) });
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

  // Central da unidade: KPIs da propria unidade no lugar dos numeros da rede.
  const unitKpis = [
    {
      key: 'alunos',
      label: t('Alunos ativos'),
      value: formatNumber(globalStudents),
      note: t('{count} usuários', { count: formatNumber(globalUsers) }),
      icon: Users,
    },
    {
      key: 'liderancas',
      label: t('Lideranças'),
      value: formatNumber(globalLeaders),
      note: t('{count} master black', { count: formatNumber(globalMasterBlack) }),
      icon: ShieldCheck,
    },
    {
      key: 'presenca',
      label: t('Presença média'),
      value: formatNumber(averageAttendance),
      note: t('Média dos alunos ativos da unidade'),
      icon: TrendingUp,
    },
    {
      key: 'aulas',
      label: t('Aulas ao vivo'),
      value: formatNumber(focusActiveClasses),
      note: t('{count} aulas agendadas', { count: formatNumber(focusScheduledClasses) }),
      icon: CalendarDays,
    },
  ];
  const kpiCards = isUnitScope ? unitKpis : desktopKpis;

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
          <div className="sa-mob-header__avatar">{isUnitScope ? 'HC' : 'SA'}</div>
          <div className="sa-mob-header__copy">
            <p className="sa-mob-header__eyebrow">{isUnitScope ? t('Head Coach') : t('Superadmin')}</p>
            <h1 className="sa-mob-header__title">
              {focusAcademyRow ? focusAcademyRow.name : t('Rede inteira')}
            </h1>
          </div>
          <div className="sa-mob-status-pill">
            <span className="sa-mob-status-pill__dot" />
            {isUnitScope
              ? t('Central da sua unidade')
              : t('Leitura consolidada · {count} academias', { count: formatNumber(totalAcademies) })}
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

        {!isUnitScope ? (
          <>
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
          </>
        ) : null}

        <DailyTrainingChart data={dailyTraining} />

        {!isUnitScope ? (
          <>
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
          </>
        ) : null}

      </div>

      {/* ── DESKTOP LAYOUT ── escondido no mobile via CSS */}
      <div className="superadmin-desktop sa-x">
        <header className="sa-desk-header sa-x-toolbar">
          <p className="sa-x-toolbar__lead">
            <strong>{t('Visão geral')}</strong> · {isUnitScope
              ? t('Acompanhe o desempenho da sua unidade em tempo real.')
              : t('Acompanhe o desempenho da sua rede em tempo real.')}
          </p>
          <div className="sa-desk-header__actions">
            <div className="sa-date-pill">
              <CalendarDays size={16} />
              <span>{monthRangeLabel}</span>
            </div>
            {!isUnitScope ? (
              <button type="button" className="sa-x-iconbtn" onClick={() => setCustomizeOpen(true)} aria-label={t('Personalizar painel')} title={t('Personalizar painel')}>
                <SlidersHorizontal size={18} aria-hidden="true" />
              </button>
            ) : null}
            <button type="button" className="sa-x-iconbtn" onClick={toggleTv} aria-label={tvMode ? t('Sair do modo TV') : t('Modo TV')} title={tvMode ? t('Sair do modo TV') : t('Modo TV')}>
              {tvMode ? <Minimize2 size={18} aria-hidden="true" /> : <Maximize2 size={18} aria-hidden="true" />}
            </button>
            {focusAcademyRow && !isUnitScope ? (
              <button type="button" onClick={onClearFocus} className="sa-clear-focus">
                {t('Ver rede inteira')}
              </button>
            ) : null}
          </div>
        </header>

        <div className={`sa-x-page${isUnitScope ? ' sa-x-page--solo' : ''}`}>
          <div className="sa-x-main">
            {!isUnitScope && isBlockOn('insight') ? (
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

            <div className={`sa-kpi-row${isUnitScope ? ' sa-kpi-row--four' : ''}`}>
              {kpiCards.map((kpi) => {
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
              {!isUnitScope ? (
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
              ) : null}
            </div>

            <div className={`sa-x-row ${isUnitScope ? 'sa-x-row--solo' : 'sa-x-row--chart'}`}>
              <DailyTrainingChart data={dailyTraining} />
              {!isUnitScope ? (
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
              ) : null}
            </div>

            {!isUnitScope && isBlockOn('radar') ? (
              <div className="sa-x-notv">
                <SaRadar rows={radarRows} sectionId="sa-radar" onOpen={onEnterAcademy} />
              </div>
            ) : null}

            {!isUnitScope ? (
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
            ) : null}

            <div className={`sa-x-row ${isUnitScope ? 'sa-x-row--solo' : 'sa-x-row--even'} sa-x-notv`}>
              {!isUnitScope && isBlockOn('belts') ? (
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

              {isUnitScope || isBlockOn('students') ? (
                <SaStudentHealth active={studentHealth.active} risk={studentHealth.risk} inactive={studentHealth.inactive} people={studentHealth.people} />
              ) : null}
            </div>

            {!isUnitScope ? (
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
            ) : null}

            {!isUnitScope && isBlockOn('compare') ? (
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

          {!isUnitScope && isBlockOn('side') ? (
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
