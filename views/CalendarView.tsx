import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, CalendarDays, Camera, CheckCircle, ChevronDown, ChevronLeft, ChevronRight, CircleCheck, Clock3, MapPin, Pencil, Play, Plus, QrCode, RefreshCw, ShieldCheck, Sliders, StopCircle, Trash2, UserCheck, Users, X } from 'lucide-react';
import QRCodeSVG from 'react-qr-code';
import { resolveAttendanceDate } from '../attendanceUtils';
import { buildMonthGrid, CLASS_TYPE_LABELS, classTypeLabel, isClassVisibleForStudent, MONTH_WEEK_HEADER, sameCalendarDay, sameCalendarMonth, stripDate, toDateKey } from '../calendarUtils';
import ClassSessionCard from '../components/ClassSessionCard';
import CreateClassModal, { type CreateClassPayload } from '../components/CreateClassModal';
import DeleteClassModal, { type DeleteClassPayload } from '../components/DeleteClassModal';
import EditClassModal, { type EditClassPayload } from '../components/EditClassModal';
import { beltLabel, getGradeProgressLabel, getUserProgressionSummary, inferTrainingTypeFromBirthDate, isBlackBelt, type ProgressionRules } from '../beltCatalog';
import {
  beginnerOnlyClassWarning,
  canJoinClass,
  nonCountingWarning,
  isBeginnerClassType,
  isEligibleForBeginnerClass,
  nonCountingReasonLabel,
  previewNonCountingReason,
  type AttendanceNonCountingReason,
} from '../classRules';
import BeltImage from '../components/BeltImage';
import ScreenHeader from '../components/redesign/ScreenHeader';
import { useRedesignShell } from '../components/redesign/ShellContext';
import './redesign/calendar.css';
import ClassPhotoAttendance from '../components/ClassPhotoAttendance';
import { getMyClassRsvp, subscribeToClassAttendances, subscribeToClassRsvps, type FirestoreEntity } from '../services/firebase/data';
import {
  backendFunctions,
  type ClassPhotoRecognition,
  type ClassScheduleMutationSkippedItem,
  type CreateClassScheduleBatchResult,
  type DeleteClassScheduleResult,
  type UpdateRecurringClassSeriesResult,
} from '../services/firebase/functions';
import type { AttendanceRecord, AttendanceRequestRecord, ClassRecord, ClassRsvpRecord, UserRecord } from '../services/firebase/models';
import { formatDateLabel, formatTimeLabel } from '../services/firebase/adapters';
import { UserRole, type KidsCategory } from '../types';
import { normalizePersonName } from '../utils';
import { t, getLocale, createDateFormatter } from '../i18n';
import { hapticConfirm } from '../services/haptics';
import { classEndDate } from '../trainingStats';
import EmptyState from '../components/redesign/EmptyState';
import SlideToConfirm from '../components/redesign/SlideToConfirm';

// photoPath so e uma URL exibivel quando comeca com http (ver adapters.ts).
const photoToAvatar = (p?: string) => (p && p.startsWith('http') ? p : undefined);

interface QrSessionPayload {
  classId: string;
  academyId: string;
  expiresAt: string;
  qrValue: string;
  qrToken: string;
}

interface CalendarViewProps {
  userRole?: UserRole;
  currentUserId: string;
  isSuperAdmin?: boolean;
  /** Superadmin e Head Coach: "Não finalizadas" lista as aulas de todos os professores da unidade. */
  canSeeAllUnitClasses?: boolean;
  currentUserName: string;
  currentUserBelt?: string;
  currentUserStripes?: number;
  currentUserKidsCategory?: KidsCategory;
  // `label` e so para exibicao no seletor. O que se grava na aula e sempre `displayName` —
  // ver a montagem em App.tsx (case 'calendar').
  professors: Array<{ id: string; displayName: string; label?: string }>;
  classes: Array<FirestoreEntity<ClassRecord>>;
  attendanceRequests?: Array<FirestoreEntity<AttendanceRequestRecord>>;
  attendances?: Array<FirestoreEntity<AttendanceRecord>>;
  attendanceRate?: number;
  classNameById?: Map<string, string>;
  onCreateClass: (classes: CreateClassPayload[]) => Promise<CreateClassScheduleBatchResult>;
  onEditClass: (payload: EditClassPayload) => Promise<UpdateRecurringClassSeriesResult>;
  onDeleteClass: (payload: DeleteClassPayload) => Promise<DeleteClassScheduleResult>;
  onStartClass: (classId: string) => Promise<QrSessionPayload>;
  onFinishClass: (classId: string) => Promise<void>;
  onRefreshQr: (classId: string) => Promise<QrSessionPayload>;
  academyStudents?: Array<FirestoreEntity<UserRecord>>;
  // Regras de progressao da academia — usadas para mostrar o ciclo do grau ("20/30") nas listas.
  progressionRules?: ProgressionRules | null;
  // Resolve com o motivo quando a presenca foi registrada mas nao conta como aula; null = normal.
  onRegisterAttendance: (classId: string, qrToken?: string) => Promise<AttendanceNonCountingReason | null>;
  onSubmitAttendanceRequest: (classId: string) => Promise<void>;
  onMarkStudentPresent?: (classId: string, targetUserId: string, sourceDevice?: string) => Promise<void>;
  /** IA que sugere quem esta na foto do grupo. Nao grava nada: o professor aprova. */
  onRecognizeClassPhoto?: (classId: string, imageBase64: string) => Promise<ClassPhotoRecognition>;
  onRemoveStudentPresent?: (classId: string, targetUserId: string) => Promise<void>;
  onOpenStudent?: (studentId: string) => void;
  /** Aluno: abre a tela de check-in por QR (redesign). Sem ela, "Fazer check-in" abre o detalhe da aula. */
  onStartCheckin?: (classId: string) => void;
}

type CalendarSurface = 'calendar' | 'today' | 'unfinished';
type StaffFilter = 'minhas' | 'todas';
type PresencaStudentTypeFilter = 'all' | 'kids' | 'adult';
type FeedbackToast = {
  title: string;
  note?: string;
};

/** Janela antes do inicio em que o check-in vira a acao principal da folha do aluno. */
const CHECKIN_WINDOW_MS = 30 * 60 * 1000;

const monthFormatter = createDateFormatter({ month: 'long', year: 'numeric' });
const longDayFormatter = createDateFormatter({ weekday: 'long', day: 'numeric', month: 'long' });
const shortWeekdayFormatter = createDateFormatter({ weekday: 'short' });

// "ter." -> "TER", "sáb." -> "SÁB". Sai do proprio Intl em vez de uma lista fixa para nao perder o
// acento de sabado (MONTH_WEEK_HEADER, do grid do mes, escreve "Sab").
function weekdayShortLabel(date: Date): string {
  return shortWeekdayFormatter.format(date).replace('.', '').toLocaleUpperCase(getLocale());
}

// Semana de segunda a domingo que contem `reference` — mesma origem do grid do mes
// (buildMonthGrid tambem comeca na segunda).
function buildWeekDays(reference: Date): Date[] {
  const start = stripDate(reference);
  start.setDate(start.getDate() - ((start.getDay() + 6) % 7));

  return Array.from({ length: 7 }, (_, index) =>
    new Date(start.getFullYear(), start.getMonth(), start.getDate() + index));
}

function capitalize(value: string) {
  return value.charAt(0).toUpperCase() + value.slice(1);
}

function formatAttendanceDateTime(
  attendance: FirestoreEntity<AttendanceRecord>,
  scheduledStart?: Date,
): string {
  const attendanceDate = resolveAttendanceDate(attendance, scheduledStart);
  return attendanceDate ? `${formatDateLabel(attendanceDate)} - ${formatTimeLabel(attendanceDate)}` : '-';
}

function fmtCountdown(ms: number): string {
  if (ms <= 0) {
    return '00:00';
  }

  const totalSec = Math.floor(ms / 1000);
  const minutes = Math.floor(totalSec / 60);
  const seconds = totalSec % 60;
  return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
}

function buildSkippedNote(skipped: ClassScheduleMutationSkippedItem[]): string | undefined {
  if (skipped.length === 0) {
    return undefined;
  }

  const [firstItem] = skipped;
  const extra = skipped.length > 1 ? ` ${t('Mais {count} ocorrência(s).', { count: skipped.length - 1 })}` : '';
  return `${t(firstItem.reason)}${extra}`;
}

function buildEditToast(result: UpdateRecurringClassSeriesResult): FeedbackToast {
  if (result.updatedCount === 1 && result.requestedCount === 1 && result.skippedCount === 0) {
    return { title: t('Aula atualizada.') };
  }

  if (result.updatedCount === 0) {
    return {
      title: t('Nenhuma aula foi atualizada.'),
      note: buildSkippedNote(result.skipped),
    };
  }

  return {
    title: result.updatedCount === 1 ? t('1 aula atualizada.') : t('{count} aulas atualizadas.', { count: result.updatedCount }),
    note: result.skippedCount > 0
      ? `${t('{count} mantida(s).', { count: result.skippedCount })} ${buildSkippedNote(result.skipped) ?? ''}`.trim()
      : undefined,
  };
}

function buildDeleteToast(result: DeleteClassScheduleResult): FeedbackToast {
  if (result.deletedCount === 1 && result.requestedCount === 1 && result.skippedCount === 0) {
    return { title: t('Aula excluída.') };
  }

  if (result.deletedCount === 0) {
    return {
      title: t('Nenhuma aula foi excluída.'),
      note: buildSkippedNote(result.skipped),
    };
  }

  return {
    title: result.deletedCount === 1 ? t('1 aula excluída.') : t('{count} aulas excluídas.', { count: result.deletedCount }),
    note: result.skippedCount > 0
      ? `${t('{count} mantida(s).', { count: result.skippedCount })} ${buildSkippedNote(result.skipped) ?? ''}`.trim()
      : undefined,
  };
}

function sortClasses(left: FirestoreEntity<ClassRecord>, right: FirestoreEntity<ClassRecord>) {
  const leftStart = left.scheduledStart?.toDate().getTime() ?? Number.MAX_SAFE_INTEGER;
  const rightStart = right.scheduledStart?.toDate().getTime() ?? Number.MAX_SAFE_INTEGER;
  if (leftStart !== rightStart) {
    return leftStart - rightStart;
  }
  return left.title.localeCompare(right.title, 'pt-BR');
}

type DisplayClassStatus = ClassRecord['status'] | 'unfinished';

function effectiveClassStatus(lesson: FirestoreEntity<ClassRecord>, nowMs: number): DisplayClassStatus {
  if (lesson.status === 'scheduled' || lesson.status === 'active') {
    const deadline = lesson.scheduledEnd ?? lesson.scheduledStart;
    if (deadline && deadline.toDate().getTime() < nowMs) {
      return 'unfinished';
    }
  }
  return lesson.status;
}

function statusColors(status: DisplayClassStatus) {
  switch (status) {
    case 'active':
      return { bg: 'rgba(74,222,128,0.13)', border: 'rgba(74,222,128,0.5)', accent: '#4ade80' };
    case 'finished':
      return { bg: 'rgba(255,255,255,0.04)', border: 'rgba(255,255,255,0.12)', accent: 'var(--text-soft)' };
    case 'cancelled':
      return { bg: 'rgba(239,68,68,0.1)', border: 'rgba(239,68,68,0.35)', accent: '#ef4444' };
    case 'unfinished':
      return { bg: 'rgba(234,120,30,0.13)', border: 'rgba(234,120,30,0.45)', accent: 'rgba(234,120,30,0.95)' };
    default:
      return { bg: 'rgba(232,175,72,0.13)', border: 'rgba(232,175,72,0.45)', accent: 'var(--gold-mid)' };
  }
}

function statusLabel(status: DisplayClassStatus) {
  switch (status) {
    case 'active':
      return t('Ativa');
    case 'finished':
      return t('Concluída');
    case 'cancelled':
      return t('Cancelada');
    case 'unfinished':
      return t('Não finalizada');
    default:
      return t('Agendada');
  }
}

function statusBadgeClass(status: DisplayClassStatus) {
  switch (status) {
    case 'active':
      return 'app-badge app-badge--success';
    case 'finished':
      return 'app-badge app-badge--muted';
    case 'cancelled':
      return 'app-badge app-badge--danger';
    case 'unfinished':
      return 'app-badge app-badge--belt-alert';
    default:
      return 'app-badge app-badge--gold';
  }
}

// Chip do redesign (lista mobile): Ao vivo / Em breve / Finalizada + Cancelada / Nao finalizada.
function redesignStatusChip(status: DisplayClassStatus): { className: string; label: string } {
  switch (status) {
    case 'active':
      return { className: 'lv-chip lv-chip--live', label: t('Ao vivo') };
    case 'finished':
      return { className: 'lv-chip lv-chip--done', label: t('Finalizada') };
    case 'cancelled':
      return { className: 'lv-chip lv-chip--danger', label: t('Cancelada') };
    case 'unfinished':
      return { className: 'lv-chip lv-chip--warning', label: t('Não finalizada') };
    default:
      return { className: 'lv-chip lv-chip--soon', label: t('Em breve') };
  }
}

function classTimeRange(lesson: FirestoreEntity<ClassRecord>) {
  const end = lesson.scheduledEnd?.toDate();
  return end
    ? `${formatTimeLabel(lesson.scheduledStart)} - ${formatTimeLabel(lesson.scheduledEnd)}`
    : formatTimeLabel(lesson.scheduledStart);
}

function classDateParts(lesson: FirestoreEntity<ClassRecord>) {
  const date = lesson.scheduledStart?.toDate();
  if (!date) return { day: '--/--', weekday: '' };
  return {
    day: date.toLocaleDateString(getLocale(), { day: '2-digit', month: '2-digit' }),
    weekday: date.toLocaleDateString(getLocale(), { weekday: 'long' }).toUpperCase(),
  };
}

function methodLabel(method: AttendanceRecord['checkInMethod']) {
  switch (method) {
    case 'qr':
      return 'QR';
    case 'request':
      return t('Solicitado');
    case 'manual':
      return t('Manual');
    default:
      return method;
  }
}

function methodBadgeClass(method: AttendanceRecord['checkInMethod']) {
  switch (method) {
    case 'qr':
      return 'app-badge app-badge--success';
    case 'request':
      return 'app-badge app-badge--gold';
    default:
      return 'app-badge app-badge--muted';
  }
}

function methodColor(method: AttendanceRecord['checkInMethod']) {
  switch (method) {
    case 'qr':
      return '#4ade80';
    case 'request':
      return 'var(--gold-mid)';
    default:
      return 'var(--text-soft)';
  }
}

interface ClassListItemProps {
  lesson: FirestoreEntity<ClassRecord>;
  onOpen: (classId: string) => void;
  nowMs: number;
  compact?: boolean;
  isConfirmed?: boolean;
  showDate?: boolean;
  /** Redesign: aula em destaque (ativa/proxima do dia) em card preto com barra de confirmados. */
  highlight?: boolean;
  /** Redesign: visao do professor (mostra numero de presencas nas finalizadas). */
  staffView?: boolean;
}

interface FinishSummary {
  title: string;
  timeLabel: string;
  present: number;
  /** Quem confirmou ida pelo app (RSVP), com ou sem presenca. */
  confirmed: number;
  missed: string[];
  newcomers: string[];
  near: Array<{ name: string; line: string; remaining: number }>;
}

// Aluno com ate esse numero de presencas no total conta como "primeiras aulas" no resumo.
const NEWCOMER_MAX_ATTENDANCES = 3;
// No resumo, "perto de graduar" = faltam ate isso de aulas.
const NEAR_GRADUATION_MAX_REMAINING = 3;

const ClassListItem: React.FC<ClassListItemProps> = ({ lesson, onOpen, nowMs, compact = false, isConfirmed = false, showDate = false, highlight = false, staffView = false }) => {
  const displayStatus = effectiveClassStatus(lesson, nowMs);
  const colors = statusColors(displayStatus);

  if (compact) {
    const professorName = lesson.professorName || t('Equipe técnica');
    const tatameName = lesson.tatame || t('Tatame principal');
    const chip = redesignStatusChip(displayStatus);
    const typeLabel = classTypeLabel(lesson.description);
    const confirmed = lesson.rsvpCount ?? 0;
    const capacity = lesson.capacity ?? 0;
    const attendanceCount = lesson.currentAttendanceCount ?? 0;
    const showAttendanceCount = staffView && (displayStatus === 'finished' || displayStatus === 'unfinished' || displayStatus === 'active');

    return (
      <button
        type="button"
        onClick={() => onOpen(lesson.id)}
        className={`rd-cal__class ${highlight ? 'rd-cal__class--ink' : ''} ${displayStatus === 'finished' || displayStatus === 'cancelled' ? 'is-past' : ''}`.trim()}
        // Rotulo explicito: sem ele o nome acessivel vira a concatenacao crua do conteudo.
        aria-label={[
          `Aula ${lesson.title}`,
          showDate ? `dia ${classDateParts(lesson).day}` : null,
          classTimeRange(lesson),
          t('status {status}', { status: statusLabel(displayStatus).toLocaleLowerCase(getLocale()) }),
          professorName,
          tatameName,
          isConfirmed ? 'presença confirmada' : null,
        ].filter(Boolean).join(', ')}
      >
        <span className="rd-cal__class-time">
          {showDate ? <span className="rd-cal__class-date">{classDateParts(lesson).day}</span> : null}
          {formatTimeLabel(lesson.scheduledStart)}
        </span>

        <span className="rd-cal__class-main">
          <span className="rd-cal__class-title">{lesson.title}</span>
          <span className="rd-cal__class-meta">
            {[
              typeLabel && typeLabel !== lesson.title ? typeLabel : null,
              lesson.scheduledEnd ? t('até {time}', { time: formatTimeLabel(lesson.scheduledEnd) }) : null,
              professorName,
              tatameName,
            ].filter(Boolean).join(' · ')}
          </span>
          {highlight && staffView && capacity > 0 ? (
            <span className="rd-cal__class-progress">
              <span className="lv-progress"><span style={{ width: `${Math.min(100, Math.round((confirmed / capacity) * 100))}%` }} /></span>
              <span className="rd-cal__class-progress-label">{t('{count} de {total}', { count: confirmed, total: capacity })} {t('confirmados').toLocaleLowerCase(getLocale())}</span>
            </span>
          ) : null}
        </span>

        <span className="rd-cal__class-side">
          {showAttendanceCount ? (
            <span className="rd-cal__class-count">
              <strong>{attendanceCount}</strong>
              <small>{t('presenças')}</small>
            </span>
          ) : null}
          <span className={chip.className}>{chip.label}</span>
          {isConfirmed ? <span className="lv-chip lv-chip--success">{t('Vou')}</span> : null}
          {!staffView && confirmed > 0 && (displayStatus === 'scheduled' || displayStatus === 'active') ? (
            <span className="rd-cal__class-goers">
              <Users size={12} strokeWidth={2.2} aria-hidden="true" />
              {confirmed === 1 ? t('1 vai') : t('{count} vão', { count: confirmed })}
            </span>
          ) : null}
        </span>
      </button>
    );
  }

  return (
    <button
      type="button"
      onClick={() => onOpen(lesson.id)}
      className="app-list-card"
      style={{
        width: '100%',
        padding: '1rem 1.05rem',
        display: 'flex',
        flexDirection: 'column',
        gap: 12,
        textAlign: 'left',
      }}
    >
      <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'flex-start', justifyContent: 'space-between', gap: 12 }}>
        <div style={{ display: 'flex', gap: 12, flex: 1, minWidth: 0 }}>
          {showDate ? (
            <div
              style={{
                minWidth: 96,
                padding: '0.7rem 0.8rem',
                borderRadius: 16,
                border: '1px solid rgba(232,175,72,0.2)',
                background: 'rgba(232,175,72,0.1)',
              }}
            >
              <p style={{ fontSize: '0.92rem', fontWeight: 800 }}>{classDateParts(lesson).day}</p>
              <p style={{ marginTop: 6, fontSize: '0.68rem', fontWeight: 800, letterSpacing: '0.12em', textTransform: 'uppercase', color: 'var(--text-soft)' }}>
                {classDateParts(lesson).weekday}
              </p>
            </div>
          ) : null}

          <div
            style={{
              minWidth: 96,
              padding: '0.7rem 0.8rem',
              borderRadius: 16,
              border: '1px solid rgba(232,175,72,0.2)',
              background: 'rgba(232,175,72,0.1)',
            }}
          >
            <p style={{ fontSize: '0.68rem', fontWeight: 800, letterSpacing: '0.12em', textTransform: 'uppercase', color: 'var(--text-soft)' }}>
              {t('Horario')}
            </p>
            <p style={{ marginTop: 6, fontSize: '0.92rem', fontWeight: 800 }}>{classTimeRange(lesson)}</p>
          </div>

          <div style={{ flex: 1, minWidth: 0 }}>
            <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
              <p style={{ fontSize: '1rem', fontWeight: 700 }}>{lesson.title}</p>
              <span className={statusBadgeClass(displayStatus)}>{statusLabel(displayStatus)}</span>
              {isConfirmed ? (
                <span className="app-badge app-badge--success" style={{ fontSize: '0.65rem' }}>{t('Vou')}</span>
              ) : null}
            </div>

            {classTypeLabel(lesson.description) ? (
              <p style={{ marginTop: 6, fontSize: '0.82rem', color: 'var(--text-muted)', lineHeight: 1.5 }}>
                {classTypeLabel(lesson.description)}
              </p>
            ) : null}
          </div>
        </div>
      </div>

      <div className="app-meta-row">
        <span>{lesson.professorName || t('Equipe técnica')}</span>
        <span className="inline-flex items-center gap-2"><MapPin size={14} />{lesson.tatame || t('Tatame principal')}</span>
      </div>
    </button>
  );
};

interface DayOverflowModalProps {
  date: Date;
  dayClasses: Array<FirestoreEntity<ClassRecord>>;
  onOpenClass: (classId: string, day: Date) => void;
  onClose: () => void;
  nowMs: number;
}

const DayOverflowModal: React.FC<DayOverflowModalProps> = ({ date, dayClasses, onOpenClass, onClose, nowMs }) => {
  const title = date.toLocaleDateString(getLocale(), { weekday: 'long', day: 'numeric', month: 'short' });

  return (
    <div
      className="fixed inset-0 z-[90] flex items-end justify-center bg-black/60 sm:items-center"
      onClick={onClose}
    >
      <div
        className="app-panel app-panel-pad app-sheet-modal w-full max-w-lg rounded-b-none sm:rounded-[1.8rem]"
        onClick={e => e.stopPropagation()}
      >
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '1.2rem' }}>
          <div>
            <p style={{ fontSize: '0.7rem', fontWeight: 800, letterSpacing: '0.1em', textTransform: 'uppercase', color: 'var(--text-soft)' }}>
              {t('Aulas do dia')}
            </p>
            <p style={{ fontSize: '1.05rem', fontWeight: 700, marginTop: 2 }}>{title}</p>
          </div>
          <button type="button" onClick={onClose} className="app-icon-btn" aria-label={t('Fechar')}>
            <X size={20} />
          </button>
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: 8, maxHeight: '60vh', overflowY: 'auto' }}>
          {dayClasses.map(lesson => {
            const displayStatus = effectiveClassStatus(lesson, nowMs);
            const colors = statusColors(displayStatus);
            return (
              <button
                key={lesson.id}
                type="button"
                onClick={() => { onOpenClass(lesson.id, date); onClose(); }}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 12,
                  padding: '0.75rem 1rem',
                  borderRadius: 12,
                  border: `1px solid ${colors.border}`,
                  background: colors.bg,
                  textAlign: 'left',
                  width: '100%',
                }}
              >
                <span style={{ width: 3, minHeight: 36, borderRadius: 2, background: colors.accent, flexShrink: 0 }} />
                <div style={{ flex: 1, minWidth: 0 }}>
                  <p style={{ fontSize: '0.78rem', fontWeight: 700, color: colors.accent }}>
                    {formatTimeLabel(lesson.scheduledStart)}
                  </p>
                  <p style={{ fontSize: '0.9rem', fontWeight: 700, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    {lesson.title}
                  </p>
                  {lesson.professorName ? (
                    <p style={{ fontSize: '0.75rem', color: 'var(--text-soft)', marginTop: 2 }}>
                      {lesson.professorName}
                    </p>
                  ) : null}
                </div>
                <span className={`${statusBadgeClass(displayStatus)} app-badge--compact`} style={{ flexShrink: 0 }}>
                  {statusLabel(displayStatus)}
                </span>
                <ChevronRight size={16} style={{ color: 'var(--text-soft)', flexShrink: 0 }} />
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
};

interface MonthGridProps {
  monthCells: Array<Date | null>;
  classesByDay: Map<string, Array<FirestoreEntity<ClassRecord>>>;
  selectedDay: Date;
  today: Date;
  onSelectDay: (day: Date) => void;
  onOpenClass: (classId: string, day: Date) => void;
  nowMs: number;
  attendedDays?: Set<string>;
}

const DesktopMonthGrid: React.FC<MonthGridProps> = React.memo(function DesktopMonthGrid({
  monthCells,
  classesByDay,
  selectedDay,
  today,
  onSelectDay,
  onOpenClass,
  nowMs,
  attendedDays,
}) {
  const [overflowDay, setOverflowDay] = useState<{ date: Date; classes: Array<FirestoreEntity<ClassRecord>> } | null>(null);

  return (
  <>
  <div className="app-calendar-month-grid">
    {MONTH_WEEK_HEADER.map((day) => (
      <div key={day} className="app-calendar-month-header">
        {day}
      </div>
    ))}

    {monthCells.map((cell, index) => {
      if (!cell) {
        return <div key={`pad-${index}`} className="app-calendar-month-pad" aria-hidden="true" />;
      }

      const key = toDateKey(cell);
      const dayClasses = classesByDay.get(key) ?? [];
      const previewClasses = dayClasses.slice(0, 2);
      const remainingCount = dayClasses.length - previewClasses.length;
      const isToday = sameCalendarDay(cell, today);
      const isSelected = sameCalendarDay(cell, selectedDay);

      return (
        <div
          key={key}
          className={`app-calendar-month-day ${isToday ? 'is-today' : ''} ${isSelected ? 'is-selected' : ''}`.trim()}
        >
          <button
            type="button"
            onClick={() => onSelectDay(stripDate(cell))}
            aria-label={t('Selecionar {date}', { date: formatDateLabel(cell) })}
            aria-pressed={isSelected}
            className="app-calendar-month-day__select"
          />

          <div className="app-calendar-month-day__top">
            <span className="app-calendar-month-day__number">
              {cell.getDate()}
            </span>

            {attendedDays?.has(key) ? (
              <span className="app-calendar-month-day__dot app-calendar-month-day__dot--green" aria-hidden="true" />
            ) : null}

            {dayClasses.length > 0 ? (
              <span className="app-calendar-month-day__count">
                {dayClasses.length} {dayClasses.length === 1 ? 'aula' : 'aulas'}
              </span>
            ) : null}
          </div>

          <div className="app-calendar-month-day__content">
            {previewClasses.map((lesson) => {
              const colors = statusColors(effectiveClassStatus(lesson, nowMs));
              return (
                <button
                  key={lesson.id}
                  type="button"
                  onClick={(event) => {
                    event.stopPropagation();
                    onOpenClass(lesson.id, cell);
                  }}
                  className="app-calendar-month-day__preview"
                  style={{
                    borderColor: colors.border,
                    background: colors.bg,
                  }}
                >
                  <p className="app-calendar-month-day__preview-time" style={{ color: colors.accent }}>
                    {formatTimeLabel(lesson.scheduledStart)}
                  </p>
                  <p className="app-calendar-month-day__preview-title">
                    {lesson.title}
                  </p>
                </button>
              );
            })}

            {dayClasses.length === 0 ? (
              <span className="app-calendar-month-day__empty">
                {t('Sem aulas')}
              </span>
            ) : null}

            {remainingCount > 0 ? (
              <button
                type="button"
                className="app-calendar-month-day__more"
                onClick={e => {
                  e.stopPropagation();
                  setOverflowDay({ date: cell, classes: dayClasses });
                }}
              >
                +{remainingCount} {remainingCount === 1 ? 'aula' : 'aulas'}
              </button>
            ) : null}
          </div>
        </div>
      );
    })}
  </div>

  {overflowDay && (
    <DayOverflowModal
      date={overflowDay.date}
      dayClasses={overflowDay.classes}
      onOpenClass={(id, day) => { onOpenClass(id, day); setOverflowDay(null); }}
      onClose={() => setOverflowDay(null)}
      nowMs={nowMs}
    />
  )}
  </>
  );
});

const CompactMonthGrid: React.FC<Omit<MonthGridProps, 'onOpenClass' | 'nowMs'>> = React.memo(function CompactMonthGrid({
  monthCells,
  classesByDay,
  selectedDay,
  today,
  onSelectDay,
  attendedDays,
}) {
  return (
  <div className="app-calendar-month-grid app-calendar-month-grid--compact">
    {MONTH_WEEK_HEADER.map((day) => (
      <div key={day} className="app-calendar-month-header app-calendar-month-header--compact">
        {day}
      </div>
    ))}

    {monthCells.map((cell, index) => {
      if (!cell) {
        return <div key={`pad-${index}`} className="app-calendar-month-pad app-calendar-month-pad--compact" aria-hidden="true" />;
      }

      const key = toDateKey(cell);
      const dayClasses = classesByDay.get(key) ?? [];
      const hasClasses = dayClasses.length > 0;
      const isToday = sameCalendarDay(cell, today);
      const isSelected = sameCalendarDay(cell, selectedDay);

      return (
        <button
          key={key}
          type="button"
          onClick={() => onSelectDay(stripDate(cell))}
          aria-label={t('Selecionar {date}', { date: formatDateLabel(cell) })}
          aria-pressed={isSelected}
          className={`app-calendar-month-day app-calendar-month-day--compact ${isToday ? 'is-today' : ''} ${isSelected ? 'is-selected' : ''}`.trim()}
        >
          <div className="app-calendar-month-day__top app-calendar-month-day__top--compact">
            <span className="app-calendar-month-day__number app-calendar-month-day__number--compact">
              {cell.getDate()}
            </span>
          </div>

          <div className="app-calendar-month-day__dots" aria-hidden="true">
            {attendedDays?.has(key)
              ? <span className="app-calendar-month-day__dot app-calendar-month-day__dot--green" />
              : hasClasses ? <span className="app-calendar-month-day__dot app-calendar-month-day__dot--gold" /> : null}
          </div>
        </button>
      );
    })}
  </div>
  );
});

function isKidsStudent(student: FirestoreEntity<UserRecord>): boolean {
  if (student.birthDate) return inferTrainingTypeFromBirthDate(student.birthDate) === 'Kids';
  return !!student.kidsCategory;
}

// Uma aula pertence a um professor quando o id bate OU quando o nome gravado nela e o dele.
//
// O par (professorId, professorName) diverge em aulas antigas: ate 920e3db o CreateClassModal caia
// em `professors[0]` quando o usuario logado nao estava na lista da unidade — caso do superadmin,
// que tem `academyId` vazio por design — e o writer antigo carimbava o displayName do ator por
// cima do nome. Sobraram aulas com o id de um estranho e o nome de quem de fato deu a aula.
//
// A versao anterior desta regra so caia no nome quando o `professorId` era orfao, para nao roubar
// aula de um dono real. Mas e justamente no caso corrompido que o id resolve para alguem da
// unidade, entao a excecao silenciava exatamente as aulas que a tela dizia ser da pessoa: t('Todas')
// listava as aulas com "Ricardo Saldanha" no card e t('Minhas') mostrava zero, sem nenhum sinal —
// porque o id nunca e exibido.
//
// Agora casamos pelo nome tambem com id valido. O preco e incluir demais (dois homonimos na rede,
// ou uma aula cujo nome foi carimbado por engano em cima do dono real); o preco antigo era sumir
// com a agenda inteira de alguem em silencio. Incluir demais tambem e o unico resultado coerente
// com o que esta escrito no card — ClassSessionCard mostra `professorName`, nao resolve o id.
//
// Nada disso concede permissao nova: quem pode gerenciar a aula ja e "qualquer professor da
// unidade", tanto aqui (canManageSelected) quanto no backend (assertClassAccess em
// modules/classes.ts). O conserto definitivo e nos dados, via
// functions/src/scripts/fixClassProfessorIds.ts --trustName.
function classBelongsToProfessor(
  entry: FirestoreEntity<ClassRecord>,
  professorId: string,
  normalizedProfessorName: string,
): boolean {
  if (professorId && entry.professorId === professorId) {
    return true;
  }

  if (!normalizedProfessorName) {
    return false;
  }

  return normalizePersonName(entry.professorName) === normalizedProfessorName;
}

const CalendarView: React.FC<CalendarViewProps> = ({
  userRole,
  currentUserId,
  isSuperAdmin: isSuperAdminProp,
  canSeeAllUnitClasses: canSeeAllUnitClassesProp,
  currentUserName,
  currentUserBelt,
  currentUserStripes,
  currentUserKidsCategory,
  professors,
  classes,
  attendanceRequests = [],
  attendances = [],
  attendanceRate,
  classNameById,
  onCreateClass,
  onEditClass,
  onDeleteClass,
  onStartClass,
  onFinishClass,
  onRefreshQr,
  academyStudents = [],
  progressionRules,
  onRegisterAttendance,
  onSubmitAttendanceRequest,
  onMarkStudentPresent,
  onRecognizeClassPhoto,
  onRemoveStudentPresent,
  onOpenStudent,
  onStartCheckin,
}) => {
  const isStaff = userRole === UserRole.PROFESSOR || userRole === UserRole.SUPERADMIN;
  const shell = useRedesignShell();
  const isSuperAdmin = isSuperAdminProp ?? userRole === UserRole.SUPERADMIN;
  const canSeeAllUnitClasses = canSeeAllUnitClassesProp ?? isSuperAdmin;
  const today = useMemo(() => stripDate(new Date()), []);
  const [isCompactMonthGrid, setIsCompactMonthGrid] = useState(
    () => (typeof window !== 'undefined' ? window.matchMedia('(max-width: 719px)').matches : false),
  );
  // Redesign: aluno e professor usam a agenda nova (semana tatame + lista) em qualquer largura de
  // tela. So o superadmin, que trabalha no computador, mantem o calendario mensal de desktop.
  const isAgendaLayout = isCompactMonthGrid || !isSuperAdmin;

  const [surfaceTab, setSurfaceTab] = useState<CalendarSurface>('calendar');
  const [view, setView] = useState<StaffFilter>('todas');
  const [visibleMonth, setVisibleMonth] = useState(() => new Date(today.getFullYear(), today.getMonth(), 1));
  const [selectedDay, setSelectedDay] = useState(() => today);
  const [createModalOpen, setCreateModalOpen] = useState(false);
  const [editModalOpen, setEditModalOpen] = useState(false);
  const [deleteModalOpen, setDeleteModalOpen] = useState(false);
  const [selectedClassId, setSelectedClassId] = useState<string | null>(null);
  const [sheetTab, setSheetTab] = useState<'detalhes' | 'agendamento' | 'historico'>('detalhes');
  // Redesign: QR da aula em tela cheia amarela ("Aponta e entra.").
  const [qrFullscreen, setQrFullscreen] = useState(false);
  useEffect(() => {
    setQrFullscreen(false);
  }, [selectedClassId]);
  const [qrByClass, setQrByClass] = useState<Record<string, QrSessionPayload>>({});
  const [qrCountdowns, setQrCountdowns] = useState<Record<string, string>>({});
  const [qrInputByClass, setQrInputByClass] = useState<Record<string, string>>({});
  const [messageByClass, setMessageByClass] = useState<Record<string, string>>({});
  const [busyByClass, setBusyByClass] = useState<Record<string, boolean>>({});
  const [finishConfirmClassId, setFinishConfirmClassId] = useState<string | null>(null);
  // Resumo mostrado logo depois de finalizar a aula.
  const [finishSummary, setFinishSummary] = useState<FinishSummary | null>(null);
  const [finishQrData, setFinishQrData] = useState<QrSessionPayload | null>(null);
  const [finishBusy, setFinishBusy] = useState(false);
  const [finishCountdown, setFinishCountdown] = useState('');
  // Encerrar: QR recolhido e quem foi marcado agora pelo "Esqueceu alguem?" (antes do snapshot chegar).
  const [finishQrOpen, setFinishQrOpen] = useState(false);
  const [finishMarkedIds, setFinishMarkedIds] = useState<string[]>([]);
  const [scannerOpen, setScannerOpen] = useState(false);
  const [scannerClassId, setScannerClassId] = useState<string | null>(null);
  const [myRsvpByClass, setMyRsvpByClass] = useState<Record<string, boolean>>({});
  const [rsvpBusyByClass, setRsvpBusyByClass] = useState<Record<string, boolean>>({});
  const [showParticipants, setShowParticipants] = useState(false);
  const [participantsList, setParticipantsList] = useState<Array<FirestoreEntity<ClassRsvpRecord>>>([]);
  // Folha do aluno: quem vai (rostos + vagas) e as partes recolhidas.
  const [sheetGoers, setSheetGoers] = useState<Array<FirestoreEntity<ClassRsvpRecord>>>([]);
  const [studentQrHelpOpen, setStudentQrHelpOpen] = useState(false);
  const [studentDetailsOpen, setStudentDetailsOpen] = useState(false);
  const [participantsLoading, setParticipantsLoading] = useState(false);
  const [feedbackToast, setFeedbackToast] = useState<FeedbackToast | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [allClassAttendances, setAllClassAttendances] = useState<Array<FirestoreEntity<AttendanceRecord>>>([]);
  const [allClassRsvps, setAllClassRsvps] = useState<Array<FirestoreEntity<ClassRsvpRecord>>>([]);
  const [classRsvpsLoading, setClassRsvpsLoading] = useState(false);
  const [studentErrorById, setStudentErrorById] = useState<Record<string, string>>({});
  const [photoClassId, setPhotoClassId] = useState<string | null>(null);
  const [presencaSearch, setPresencaSearch] = useState('');
  const [presencaBeltFilter, setPresencaBeltFilter] = useState('all');
  const [presencaStudentTypeFilter, setPresencaStudentTypeFilter] = useState<PresencaStudentTypeFilter>('all');
  const [filterType, setFilterType] = useState('all');
  const [filterProfessor, setFilterProfessor] = useState('all');
  const [filterTatame, setFilterTatame] = useState('all');
  // Agenda mobile: o calendario do mes e a folha de filtros so aparecem quando pedidos.
  const [calendarOpen, setCalendarOpen] = useState(false);
  const [filtersOpen, setFiltersOpen] = useState(false);

  const tokenInputRef = useRef<HTMLInputElement>(null);
  const selectedClassDescription = useMemo(
    () => classes.find((entry) => entry.id === selectedClassId)?.description ?? '',
    [classes, selectedClassId],
  );

  useEffect(() => {
    setSheetTab('detalhes');
    setPresencaSearch('');
    setPresencaBeltFilter('all');
    setPresencaStudentTypeFilter('all');
    setStudentErrorById({});
    setShowParticipants(false);
  }, [selectedClassDescription, selectedClassId]);

  useEffect(() => {
    const selectedClass = classes.find((c) => c.id === selectedClassId);
    if (!selectedClassId || !isStaff || !selectedClass) {
      setAllClassAttendances([]);
      return undefined;
    }
    return subscribeToClassAttendances(
      selectedClassId,
      selectedClass.academyId,
      setAllClassAttendances,
      () => setAllClassAttendances([]),
    );
  }, [selectedClassId, isStaff, classes]);

  useEffect(() => {
    const selectedClass = classes.find((c) => c.id === selectedClassId);
    if (!selectedClassId || !isStaff || !selectedClass) {
      setAllClassRsvps([]);
      setClassRsvpsLoading(false);
      return undefined;
    }

    setAllClassRsvps([]);
    setClassRsvpsLoading(true);

    return subscribeToClassRsvps(
      selectedClassId,
      selectedClass.academyId,
      (records) => {
        setAllClassRsvps(records);
        setClassRsvpsLoading(false);
      },
      () => {
        setClassRsvpsLoading(false);
      },
    );
  }, [selectedClassId, isStaff, classes]);

  useEffect(() => {
    if (!selectedClassId) {
      setEditModalOpen(false);
      setDeleteModalOpen(false);
    }
  }, [selectedClassId]);

  useEffect(() => {
    if (!feedbackToast) {
      return undefined;
    }

    const timeoutId = window.setTimeout(() => setFeedbackToast(null), 5000);
    return () => window.clearTimeout(timeoutId);
  }, [feedbackToast]);

  useEffect(() => {
    if (!selectedClassId || isStaff) {
      return;
    }

    const classEntry = classes.find((entry) => entry.id === selectedClassId);
    if (!classEntry || classEntry.status !== 'scheduled') {
      return;
    }

    void getMyClassRsvp(selectedClassId, currentUserId)
      .then((rsvped) => {
        setMyRsvpByClass((current) => ({ ...current, [selectedClassId]: rsvped }));
      })
      .catch(() => {});
  }, [selectedClassId, classes, isStaff, currentUserId]);

  useEffect(() => {
    if (isStaff) {
      return;
    }

    classes.filter((entry) => entry.status === 'scheduled').forEach((cls) => {
      void getMyClassRsvp(cls.id, currentUserId)
        .then((rsvped) => {
          setMyRsvpByClass((current) => ({ ...current, [cls.id]: rsvped }));
        })
        .catch(() => {});
    });
  }, [classes, currentUserId, isStaff]);

  useEffect(() => {
    setStudentQrHelpOpen(false);
    setStudentDetailsOpen(false);
    const sheetClass = classes.find((c) => c.id === selectedClassId);
    if (!sheetClass || isStaff || sheetClass.status === 'cancelled') {
      setSheetGoers([]);
      return undefined;
    }
    return subscribeToClassRsvps(sheetClass.id, sheetClass.academyId, setSheetGoers, () => setSheetGoers([]));
    // so ao trocar de aula
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedClassId, isStaff]);

  useEffect(() => {
    const selectedClass = classes.find((c) => c.id === selectedClassId);
    if (!showParticipants || !selectedClass || selectedClass.status !== 'scheduled' || isStaff) {
      setParticipantsList([]);
      setParticipantsLoading(false);
      return undefined;
    }
    setParticipantsLoading(true);
    return subscribeToClassRsvps(
      selectedClass.id,
      selectedClass.academyId,
      (records) => {
        setParticipantsList(records);
        setParticipantsLoading(false);
      },
      () => {
        setParticipantsList([]);
        setParticipantsLoading(false);
      },
    );
  }, [showParticipants, selectedClassId, classes, isStaff]);

  useEffect(() => {
    if (!isStaff && surfaceTab === 'unfinished') {
      setSurfaceTab('calendar');
    }
  }, [isStaff, surfaceTab]);

  useEffect(() => {
    if (typeof window === 'undefined') {
      return undefined;
    }

    const mediaQuery = window.matchMedia('(max-width: 719px)');
    const syncCompactLayout = () => setIsCompactMonthGrid(mediaQuery.matches);
    syncCompactLayout();

    if (typeof mediaQuery.addEventListener === 'function') {
      mediaQuery.addEventListener('change', syncCompactLayout);
      return () => mediaQuery.removeEventListener('change', syncCompactLayout);
    }

    mediaQuery.addListener(syncCompactLayout);
    return () => mediaQuery.removeListener(syncCompactLayout);
  }, []);

  // Painel de calendario e folha de filtros so existem no mobile: ao voltar para o desktop (girar
  // o tablet, redimensionar a janela) eles precisam sair do ar, senao a folha reabre sozinha na
  // proxima vez que a tela encolher.
  useEffect(() => {
    if (!isAgendaLayout) {
      setCalendarOpen(false);
      setFiltersOpen(false);
    }
  }, [isAgendaLayout]);

  useEffect(() => {
    const id = setInterval(() => {
      const next: Record<string, string> = {};
      for (const [classId, qr] of Object.entries(qrByClass)) {
        next[classId] = fmtCountdown(new Date(qr.expiresAt).getTime() - Date.now());
      }
      setQrCountdowns(next);
    }, 1000);
    return () => clearInterval(id);
  }, [qrByClass]);

  useEffect(() => {
    const id = window.setInterval(() => setNowMs(Date.now()), 60_000);
    return () => window.clearInterval(id);
  }, []);

  useEffect(() => {
    if (!finishQrData) {
      setFinishCountdown('');
      return;
    }

    const id = setInterval(() => {
      const remaining = new Date(finishQrData.expiresAt).getTime() - Date.now();
      if (remaining <= 0 && finishConfirmClassId) {
        void onRefreshQr(finishConfirmClassId).then((fresh) => setFinishQrData(fresh)).catch(() => {});
      }
      setFinishCountdown(fmtCountdown(remaining));
    }, 1000);

    return () => clearInterval(id);
  }, [finishQrData, finishConfirmClassId, onRefreshQr]);

  useEffect(() => {
    if (!scannerOpen || !scannerClassId) {
      return;
    }

    let stopped = false;
    let scanner: { stop: () => Promise<void> } | null = null;

    import('html5-qrcode').then(({ Html5Qrcode }) => {
      if (stopped) {
        return;
      }

      const nextScanner = new Html5Qrcode('qr-reader');
      scanner = nextScanner;

      nextScanner.start(
        { facingMode: 'environment' },
        { fps: 10, qrbox: { width: 240, height: 240 } },
        (decoded) => {
          let token = decoded.trim();
          try {
            const url = new URL(decoded);
            const urlToken = url.searchParams.get('checkin');
            if (urlToken) {
              token = urlToken;
            } else {
              const parsed = JSON.parse(decoded) as { token?: string };
              if (parsed.token) {
                token = parsed.token;
              }
            }
          } catch {
            try {
              const parsed = JSON.parse(decoded) as { token?: string };
              if (parsed.token) {
                token = parsed.token;
              }
            } catch {
              // raw token
            }
          }

          setScannerOpen(false);
          void runClassAction(scannerClassId, () => onRegisterAttendance(scannerClassId, token));
        },
        () => {},
      ).catch((error: unknown) => {
        setMessageByClass((current) => ({
          ...current,
          [scannerClassId]: `${t('Câmera')}: ${error instanceof Error ? error.message : t('Acesso negado')}`,
        }));
        setScannerOpen(false);
      });
    }).catch(() => {
      setScannerOpen(false);
    });

    return () => {
      stopped = true;
      scanner?.stop().catch(() => {});
    };
  }, [scannerOpen, scannerClassId, onRegisterAttendance]);

  // Ver classBelongsToProfessor: t('Minhas') casa pelo id OU pelo nome que o card exibe.
  const normalizedCurrentUserName = normalizePersonName(currentUserName);
  const isMyClass = useCallback(
    (entry: FirestoreEntity<ClassRecord>) => classBelongsToProfessor(entry, currentUserId, normalizedCurrentUserName),
    [currentUserId, normalizedCurrentUserName],
  );

  // O dropdown lista pessoas (id), mas as aulas corrompidas guardam o id de um e o nome de outro:
  // casar so pelo id faz o professor se escolher no filtro e nao achar nada — mesmo defeito do
  // t('Minhas'), mesma regra de casamento. Precisa ficar declarado ANTES de filteredClasses, que o usa.
  const normalizedFilterProfessorName = useMemo(
    () => normalizePersonName(professors.find((entry) => entry.id === filterProfessor)?.displayName),
    [filterProfessor, professors],
  );

  const myClassCount = useMemo(
    () => (isStaff ? classes.filter(isMyClass).length : 0),
    [classes, isMyClass, isStaff],
  );

  const filteredClasses = useMemo(
    () =>
      [...classes]
        .filter((entry) => {
          if (view === 'minhas' && isStaff) {
            return isMyClass(entry);
          }
          if (userRole === UserRole.ALUNO) {
            return isClassVisibleForStudent(entry.description, currentUserKidsCategory);
          }
          return true;
        })
        .filter((entry) => filterType === 'all' || (entry.description ?? '') === filterType)
        .filter((entry) => filterProfessor === 'all'
          || classBelongsToProfessor(entry, filterProfessor, normalizedFilterProfessorName))
        .filter((entry) => filterTatame === 'all' || entry.tatame === filterTatame)
        .sort(sortClasses),
    [classes, currentUserKidsCategory, isMyClass, isStaff, userRole, view, filterType, filterProfessor, normalizedFilterProfessorName, filterTatame],
  );

  const unfinishedClasses = useMemo(
    () => {
      if (!isStaff) {
        return [];
      }

      return [...classes]
        .filter((entry) => {
          // Superadmin e Head Coach veem todas as aulas da unidade; professor só as próprias
          if (!canSeeAllUnitClasses && !isMyClass(entry)) {
            return false;
          }

          if (entry.status !== 'scheduled' && entry.status !== 'active') {
            return false;
          }

          if (filterProfessor !== 'all'
            && !classBelongsToProfessor(entry, filterProfessor, normalizedFilterProfessorName)) {
            return false;
          }
          if (filterType !== 'all' && (entry.description ?? '') !== filterType) {
            return false;
          }
          if (filterTatame !== 'all' && entry.tatame !== filterTatame) {
            return false;
          }

          const deadline = entry.scheduledEnd ?? entry.scheduledStart;
          return !!deadline && deadline.toDate().getTime() < nowMs;
        })
        .sort(sortClasses);
    },
    [canSeeAllUnitClasses, classes, filterProfessor, normalizedFilterProfessorName, filterTatame, filterType, isMyClass, isStaff, nowMs],
  );

  const classesByDay = useMemo(() => {
    const grouped = new Map<string, Array<FirestoreEntity<ClassRecord>>>();

    filteredClasses.forEach((entry) => {
      const start = entry.scheduledStart?.toDate();
      if (!start) {
        return;
      }

      const key = toDateKey(start);
      const existing = grouped.get(key) ?? [];
      existing.push(entry);
      grouped.set(key, existing);
    });

    return grouped;
  }, [filteredClasses]);

  useEffect(() => {
    if (!selectedClassId) {
      return;
    }

    if (!filteredClasses.some((entry) => entry.id === selectedClassId)) {
      setSelectedClassId(null);
    }
  }, [filteredClasses, selectedClassId]);

  const monthCells = useMemo(
    () => buildMonthGrid(visibleMonth.getFullYear(), visibleMonth.getMonth()),
    [visibleMonth],
  );

  const selectedDayClasses = useMemo(
    () => classesByDay.get(toDateKey(selectedDay)) ?? [],
    [classesByDay, selectedDay],
  );

  const todayClasses = useMemo(
    () => classesByDay.get(toDateKey(today)) ?? [],
    [classesByDay, today],
  );

  const visibleMonthClassCount = useMemo(
    () => filteredClasses.filter((entry) => {
      const start = entry.scheduledStart?.toDate();
      return !!start && sameCalendarMonth(start, visibleMonth);
    }).length,
    [filteredClasses, visibleMonth],
  );

  const availableClassTypes = useMemo(() => {
    const seen = new Set<string>();
    classes.forEach((entry) => { seen.add(entry.description ?? ''); });
    return Array.from(seen).sort();
  }, [classes]);

  const availableTatames = useMemo(() => {
    const seen = new Set<string>();
    classes.forEach((entry) => { if (entry.tatame) seen.add(entry.tatame); });
    return Array.from(seen).sort();
  }, [classes]);

  const selectedDayLabel = useMemo(() => capitalize(longDayFormatter.format(selectedDay)), [selectedDay]);
  const todayLabel = useMemo(() => capitalize(longDayFormatter.format(today)), [today]);
  const selectedDaySummaryLabel = useMemo(
    () => `${selectedDayClasses.length} ${selectedDayClasses.length === 1 ? 'aula' : 'aulas'} em ${formatDateLabel(selectedDay)}`,
    [selectedDay, selectedDayClasses.length],
  );
  const isSelectedToday = useMemo(() => sameCalendarDay(selectedDay, today), [selectedDay, today]);
  const weekDays = useMemo(() => buildWeekDays(selectedDay), [selectedDay]);

  // Resumo do dia no cabecalho.
  const agendaSummaryLabel = selectedDayClasses.length === 0
    ? t('Nenhuma aula nesta data')
    : (selectedDayClasses.length === 1 ? t('1 aula') : t('{count} aulas', { count: selectedDayClasses.length }));

  const surfaceCopy = surfaceTab === 'calendar'
    ? t('Use o calendário mensal para localizar as aulas do dia e abrir a agenda logo abaixo.')
    : surfaceTab === 'unfinished'
      ? t('Acompanhe as suas aulas que já passaram do horário e ainda precisam ser finalizadas.')
      : t('Veja as aulas de hoje em lista, com leitura rápida e acesso direto aos detalhes.');

  const selectedClass = selectedClassId ? classes.find((entry) => entry.id === selectedClassId) ?? null : null;
  const canManageSelected = isStaff
    && selectedClass
    && (userRole === UserRole.PROFESSOR || userRole === UserRole.SUPERADMIN || selectedClass.professorId === currentUserId);
  const canDeleteSelected = !!selectedClass && (selectedClass.status === 'scheduled' || !!selectedClass.recurrenceSeriesId);
  const selectedClassCanUseQr = !!selectedClass && (selectedClass.status === 'active' || selectedClass.status === 'scheduled');
  const pendingRequest = selectedClass
    ? attendanceRequests.find((entry) => entry.classId === selectedClass.id && entry.status === 'pending')
    : null;
  const qrData = selectedClassId ? qrByClass[selectedClassId] : null;
  const qrCountdown = selectedClassId ? qrCountdowns[selectedClassId] ?? '' : '';
  const displayQrToken = qrData?.qrToken ?? selectedClass?.activeQrToken ?? null;
  const busy = selectedClassId ? !!busyByClass[selectedClassId] : false;
  const message = selectedClassId ? messageByClass[selectedClassId] : '';

  const classStartById = useMemo(() => {
    const records = new Map<string, Date>();
    classes.forEach((entry) => {
      if (entry.scheduledStart) records.set(entry.id, entry.scheduledStart.toDate());
    });
    return records;
  }, [classes]);

  const myAttendances = useMemo(
    () =>
      [...attendances]
        .filter((entry) => entry.userId === currentUserId)
        .sort((left, right) => {
          const leftDate = resolveAttendanceDate(left, classStartById.get(left.classId));
          const rightDate = resolveAttendanceDate(right, classStartById.get(right.classId));
          return (rightDate?.getTime() ?? 0) - (leftDate?.getTime() ?? 0);
        }),
    [attendances, classStartById, currentUserId],
  );

  const studentById = useMemo(() => {
    const records = new Map<string, FirestoreEntity<UserRecord>>();
    academyStudents.forEach((entry) => {
      records.set(entry.id, entry);
    });
    return records;
  }, [academyStudents]);

  // Aluno inativo (status 'suspended') nao aparece em nada da presenca da aula: nem pela
  // confirmacao de ida, nem por presenca de antes de ser desativado. Os registros continuam no
  // banco; ao reativar, ele volta. Tudo daqui para baixo le estas listas, nunca as brutas.
  const classAttendances = useMemo(
    () => allClassAttendances.filter((entry) => studentById.get(entry.userId)?.status !== 'suspended'),
    [allClassAttendances, studentById],
  );
  const classRsvps = useMemo(
    () => allClassRsvps.filter((entry) => studentById.get(entry.userId)?.status !== 'suspended'),
    [allClassRsvps, studentById],
  );

  // Previa do que a Cloud Function vai decidir: o aluno merece saber ANTES de bater o QR que
  // aquela aula nao vai virar presenca. Quem decide de verdade e o backend.
  // Quantas das presencas desta aula realmente contam. O professor precisa enxergar a diferenca:
  // numa aula iniciante metade da lista pode nao computar.
  const countedClassAttendances = useMemo(
    () => classAttendances.filter((entry) => entry.countsAsAttendance !== false).length,
    [classAttendances],
  );
  const selectedClassIsBeginner = isBeginnerClassType(selectedClass?.description);
  // Iniciante fora da LEVEL Iniciante: o backend recusa o check-in, entao nem oferecemos.
  const selectedClassBlocksMe = !!selectedClass && !canJoinClass(selectedClass.description, {
    role: userRole,
    belt: currentUserBelt,
    stripes: currentUserStripes,
    kidsCategory: currentUserKidsCategory,
  });
  const isStudentBlockedFromSelectedClass = (student?: FirestoreEntity<UserRecord>) =>
    !!selectedClass && !!student && !canJoinClass(selectedClass.description, {
      role: student.role,
      belt: student.belt,
      stripes: student.stripes,
      kidsCategory: student.kidsCategory,
      birthDate: student.birthDate,
    });
  const selectedClassNonCountingReason = useMemo(
    () =>
      selectedClass
        ? previewNonCountingReason({
            classDescription: selectedClass.description,
            classStart: selectedClass.scheduledStart?.toDate() ?? null,
            belt: currentUserBelt,
            stripes: currentUserStripes,
            attendances: myAttendances,
          })
        : null,
    [currentUserBelt, currentUserStripes, myAttendances, selectedClass],
  );

  // A bolinha usa a data da aula (nao a do lancamento): presenca dada pelo
  // professor depois da aula ainda cai no dia certo do calendario.
  const myAttendedDays = useMemo(() => {
    const keys = new Set<string>();
    myAttendances.forEach((entry) => {
      const date = resolveAttendanceDate(entry, classStartById.get(entry.classId));
      if (date) keys.add(toDateKey(date));
    });
    return keys;
  }, [classStartById, myAttendances]);

  const attendanceByUserId = useMemo(() => {
    const records = new Map<string, FirestoreEntity<AttendanceRecord>>();
    classAttendances.forEach((entry) => {
      records.set(entry.userId, entry);
    });
    return records;
  }, [classAttendances]);

  const rsvpByUserId = useMemo(() => {
    const records = new Map<string, FirestoreEntity<ClassRsvpRecord>>();
    classRsvps.forEach((entry) => {
      records.set(entry.userId, entry);
    });
    return records;
  }, [classRsvps]);

  const selectedClassRsvpCount = selectedClass
    ? classRsvpsLoading
      ? (selectedClass.rsvpCount ?? 0)
      : classRsvps.length
    : 0;

  const confirmedRoster = useMemo(() => {
    const userIds = new Set<string>();
    classRsvps.forEach((entry) => userIds.add(entry.userId));
    classAttendances.forEach((entry) => userIds.add(entry.userId));

    return Array.from(userIds)
      .map((userId) => {
        const rsvp = rsvpByUserId.get(userId);
        const attendance = attendanceByUserId.get(userId);
        const student = studentById.get(userId);
        return {
          userId,
          displayName: rsvp?.userDisplayName ?? student?.displayName ?? t('Aluno'),
          record: attendance,
          sourceOrder: rsvp ? 0 : 1,
          belt: student?.belt,
          stripes: student?.stripes ?? 0,
          grade: student?.grade ?? 0,
          photoPath: student?.photoPath,
          gradeProgress: student ? getGradeProgressLabel(student, progressionRules) : null,
        };
      })
      // So pelo nome (A a Z): quem o professor marca entra na posicao certa da lista, em vez de
      // ir para o fim depois dos que confirmaram ida. Ajuda a conferir quem esta na aula.
      .sort((left, right) => left.displayName.localeCompare(right.displayName, 'pt-BR'));
  }, [attendanceByUserId, classAttendances, classRsvps, progressionRules, rsvpByUserId, studentById]);

  // QR ao vivo: os ultimos que entraram (mais recente primeiro).
  const recentArrivals = useMemo(() => {
    const nameFor = (userId: string) => confirmedRoster.find((entry) => entry.userId === userId)?.displayName ?? t('Aluno');
    return [...classAttendances]
      .map((entry) => ({ entry, at: (entry.checkedInAt ?? entry.createdAt)?.toMillis() ?? 0 }))
      .sort((left, right) => right.at - left.at)
      .slice(0, 3)
      .map(({ entry, at }) => ({ id: entry.id, name: nameFor(entry.userId), at }));
  }, [classAttendances, confirmedRoster]);

  // Inativos (status 'suspended') nao entram na lista para marcar presenca. studentById segue
  // com todos: e por ele que se sabe quem esta inativo.
  const activeAcademyStudents = useMemo(
    () => academyStudents.filter((student) => student.status !== 'suspended'),
    [academyStudents],
  );

  const pendingPresencaStudents = useMemo(() => {
    return [...activeAcademyStudents]
      .filter((student) => !rsvpByUserId.has(student.id) && !attendanceByUserId.has(student.id))
      .sort((a, b) =>
        (a.displayName ?? '').localeCompare(b.displayName ?? '', 'pt-BR'),
      );
  }, [activeAcademyStudents, attendanceByUserId, rsvpByUserId]);

  const filteredPresencaStudents = useMemo(() => {
    let list = pendingPresencaStudents;
    if (presencaStudentTypeFilter !== 'all') {
      list = list.filter((student) => {
        const kidsStudent = isKidsStudent(student);
        return presencaStudentTypeFilter === 'kids' ? kidsStudent : !kidsStudent;
      });
    }
    if (presencaSearch.trim()) {
      const q = presencaSearch.toLowerCase().trim();
      list = list.filter((s) => s.displayName?.toLowerCase().includes(q));
    }
    if (presencaBeltFilter !== 'all') {
      list = list.filter((s) => s.belt === presencaBeltFilter);
    }
    return list;
  }, [pendingPresencaStudents, presencaBeltFilter, presencaSearch, presencaStudentTypeFilter]);

  const isMineView = isStaff && view === 'minhas';
  // Sem nenhuma aula atribuída ao usuário (caso típico do superadmin em visão professor),
  // t('Minhas') resultaria numa lista vazia sem explicação — avisamos e apontamos o t('Todas').
  const hasNoOwnClasses = isStaff && myClassCount === 0;
  const noOwnClassesMessage = t('Nenhuma aula desta unidade está atribuída a você. Toque em "Todas" para ver a agenda completa.');
  const selectedDayEmptyMessage = isMineView
    ? (hasNoOwnClasses ? noOwnClassesMessage : t('Você não tem aulas programadas nesta data.'))
    : t('Nenhuma aula programada para esta data.');
  const todayEmptyMessage = isMineView
    ? (hasNoOwnClasses ? noOwnClassesMessage : t('Você não tem aulas programadas para hoje.'))
    : t('Nenhuma aula programada para hoje.');
  const unfinishedEmptyMessage = canSeeAllUnitClasses
    ? t('Nenhuma aula não finalizada na unidade.')
    : t('Nenhuma aula não finalizada para você.');

  async function runClassAction(
    classId: string,
    action: () => Promise<void | QrSessionPayload | AttendanceNonCountingReason | null>,
  ) {
    setBusyByClass((current) => ({ ...current, [classId]: true }));
    setMessageByClass((current) => ({ ...current, [classId]: '' }));
    try {
      const result = await action();
      if (result && typeof result === 'object' && 'qrToken' in result) {
        setQrByClass((current) => ({ ...current, [classId]: result }));
        setMessageByClass((current) => ({ ...current, [classId]: t('QR atualizado.') }));
      } else if (typeof result === 'string') {
        // Presenca gravada, mas fora da contagem: dizer "operação concluída" aqui seria mentira.
        setMessageByClass((current) => ({
          ...current,
          [classId]: `${t('Participação registrada, mas sem contar como aula —')} ${
            result === 'beginner_class_belt' ? t('a LEVEL Iniciante é para faixa branca até 2 graus.') : t('limite de 2 presenças no dia.')
          }`,
        }));
      } else {
        setMessageByClass((current) => ({ ...current, [classId]: t('Operação concluída.') }));
      }
      return true;
    } catch (error) {
      setMessageByClass((current) => ({
        ...current,
        [classId]: error instanceof Error ? error.message : t('Não foi possível concluir.'),
      }));
      return false;
    } finally {
      setBusyByClass((current) => ({ ...current, [classId]: false }));
    }
  }

  async function handleStartFinishFlow(classId: string) {
    setFinishBusy(true);
    setMessageByClass((current) => ({ ...current, [classId]: '' }));
    try {
      const freshQr = await onRefreshQr(classId);
      setFinishQrData(freshQr);
      setFinishQrOpen(false);
      setFinishMarkedIds([]);
      setFinishConfirmClassId(classId);
    } catch (error) {
      setMessageByClass((current) => ({
        ...current,
        [classId]: error instanceof Error ? error.message : t('Erro ao gerar QR'),
      }));
    } finally {
      setFinishBusy(false);
    }
  }

  async function handleToggleRsvp(classId: string) {
    setRsvpBusyByClass((current) => ({ ...current, [classId]: true }));
    setMessageByClass((current) => ({ ...current, [classId]: '' }));
    try {
      const result = await backendFunctions.toggleClassRsvp({ classId });
      setMyRsvpByClass((current) => ({ ...current, [classId]: result.rsvped }));
      hapticConfirm();
    } catch (error) {
      setMessageByClass((current) => ({
        ...current,
        [classId]: error instanceof Error ? error.message : t('Erro ao confirmar ida.'),
      }));
    } finally {
      setRsvpBusyByClass((current) => ({ ...current, [classId]: false }));
    }
  }

  async function handleToggleStudentRsvp(classId: string, studentId: string) {
    const busyKey = `rsvp_${studentId}`;
    setStudentErrorById((prev) => ({ ...prev, [studentId]: '' }));
    setBusyByClass((prev) => ({ ...prev, [busyKey]: true }));
    try {
      await backendFunctions.toggleClassRsvp({ classId, targetUserId: studentId });
      hapticConfirm();
    } catch (error) {
      const msg = error instanceof Error ? error.message : t('Erro ao atualizar confirmação.');
      setStudentErrorById((prev) => ({ ...prev, [studentId]: msg }));
    } finally {
      setBusyByClass((prev) => ({ ...prev, [busyKey]: false }));
    }
  }

  /** Marca a presenca na mao. Devolve se deu certo (o erro fica em studentErrorById). */
  async function handleMarkStudentPresent(classId: string, studentId: string, sourceDevice?: string): Promise<boolean> {
    const busyKey = `manual_${studentId}`;
    setStudentErrorById((prev) => ({ ...prev, [studentId]: '' }));
    setBusyByClass((prev) => ({ ...prev, [busyKey]: true }));
    try {
      await onMarkStudentPresent?.(classId, studentId, sourceDevice);
      hapticConfirm();
      return true;
    } catch (error) {
      const msg = error instanceof Error ? error.message : t('Erro ao marcar presença.');
      setStudentErrorById((prev) => ({ ...prev, [studentId]: msg }));
      return false;
    } finally {
      setBusyByClass((prev) => ({ ...prev, [busyKey]: false }));
    }
  }

  async function handleRemoveStudentPresent(classId: string, studentId: string) {
    const busyKey = `remove_${studentId}`;
    const removedRecord = classAttendances.find((a) => a.userId === studentId);
    setStudentErrorById((prev) => ({ ...prev, [studentId]: '' }));
    setAllClassAttendances((prev) => prev.filter((a) => a.userId !== studentId));
    setBusyByClass((prev) => ({ ...prev, [busyKey]: true }));
    try {
      await onRemoveStudentPresent?.(classId, studentId);
    } catch (error) {
      if (removedRecord) {
        setAllClassAttendances((prev) => [...prev, removedRecord]);
      }
      const msg = error instanceof Error ? error.message : t('Erro ao remover presença.');
      setStudentErrorById((prev) => ({ ...prev, [studentId]: msg }));
    } finally {
      setBusyByClass((prev) => ({ ...prev, [busyKey]: false }));
    }
  }

  function buildFinishSummary(classId: string): FinishSummary | null {
    if (!selectedClass || selectedClass.id !== classId) return null;
    // Inclui quem foi marcado agora pelo "Esqueceu alguem?" e ainda nao chegou no snapshot.
    const presentIds = Array.from(new Set([...classAttendances.map((entry) => entry.userId), ...finishMarkedIds]));
    const presentSet = new Set(presentIds);
    const nameOf = (userId: string) => confirmedRoster.find((entry) => entry.userId === userId)?.displayName
      ?? studentById.get(userId)?.displayName
      ?? t('Aluno');
    const missed = classRsvps.filter((entry) => !presentSet.has(entry.userId)).map((entry) => entry.userDisplayName || nameOf(entry.userId));
    const newcomers = presentIds
      .filter((userId) => {
        const student = studentById.get(userId);
        return Boolean(student) && (student!.attendanceCount ?? 0) <= NEWCOMER_MAX_ATTENDANCES;
      })
      .map(nameOf);
    const near: FinishSummary['near'] = [];
    presentIds.forEach((userId) => {
      const student = studentById.get(userId);
      if (!student || isBlackBelt(student.belt)) return;
      const progression = getUserProgressionSummary(student, progressionRules);
      if (progression.stripeRemaining != null && progression.stripeRemaining <= NEAR_GRADUATION_MAX_REMAINING) {
        const degree = progression.currentStripes + 1;
        near.push({
          name: nameOf(userId),
          line: progression.stripeRemaining <= 0
            ? t('Pronto para o {degree}º grau', { degree })
            : progression.stripeRemaining === 1
              ? t('Falta 1 aula para o {degree}º grau', { degree })
              : t('Faltam {count} aulas para o {degree}º grau', { count: progression.stripeRemaining, degree }),
          remaining: progression.stripeRemaining,
        });
      } else if (progression.beltRemaining != null && progression.nextBelt && progression.beltRemaining <= NEAR_GRADUATION_MAX_REMAINING) {
        near.push({
          name: nameOf(userId),
          line: progression.beltRemaining <= 0
            ? t('Pronto para a Faixa {belt}', { belt: beltLabel(progression.nextBelt) })
            : t('Faixa {belt} em {count}', { belt: beltLabel(progression.nextBelt), count: progression.beltRemaining }),
          remaining: progression.beltRemaining,
        });
      }
    });
    return {
      title: selectedClass.title,
      timeLabel: classTimeRange(selectedClass),
      present: presentIds.length,
      confirmed: classRsvps.length,
      missed,
      newcomers,
      near: near.sort((left, right) => left.remaining - right.remaining),
    };
  }

  async function handleConfirmFinish() {
    if (!finishConfirmClassId) {
      return;
    }

    setFinishBusy(true);
    try {
      const summary = buildFinishSummary(finishConfirmClassId);
      await onFinishClass(finishConfirmClassId);
      if (summary) setFinishSummary(summary);
      setQrByClass((current) => {
        const next = { ...current };
        delete next[finishConfirmClassId];
        return next;
      });
    } finally {
      setFinishBusy(false);
      setFinishConfirmClassId(null);
      setFinishQrData(null);
      setSheetTab('agendamento');
    }
  }

  async function handleEditSubmit(payload: EditClassPayload) {
    const result = await onEditClass(payload);
    setFeedbackToast(buildEditToast(result));
    return result;
  }

  async function handleDeleteSubmit(payload: DeleteClassPayload) {
    const result = await onDeleteClass(payload);
    setFeedbackToast(buildDeleteToast(result));

    if (payload.scope === 'single' || selectedClass?.status === 'scheduled') {
      setSelectedClassId(null);
    }

    return result;
  }

  const openClassDetails = useCallback((classId: string) => {
    setSelectedClassId(classId);
  }, []);

  const selectCalendarDay = useCallback((day: Date) => {
    setSelectedDay(stripDate(day));
  }, []);

  // No mobile o calendario e um painel sob demanda: escolher o dia ja entrega a agenda daquele
  // dia logo abaixo, entao o painel se fecha em vez de empurrar a lista para fora da tela.
  const selectAgendaDay = useCallback((day: Date) => {
    setSelectedDay(stripDate(day));
    setCalendarOpen(false);
  }, []);

  const openClassDetailsFromGrid = useCallback((classId: string, day: Date) => {
    setSelectedDay(stripDate(day));
    setSelectedClassId(classId);
  }, []);

  const goToToday = useCallback(() => {
    setVisibleMonth(new Date(today.getFullYear(), today.getMonth(), 1));
    setSelectedDay(today);
  }, [today]);

  const shiftMonth = useCallback((dir: -1 | 1) => {
    const nextMonth = new Date(visibleMonth.getFullYear(), visibleMonth.getMonth() + dir, 1);
    const lastDay = new Date(nextMonth.getFullYear(), nextMonth.getMonth() + 1, 0).getDate();
    setVisibleMonth(nextMonth);
    setSelectedDay((current) => new Date(nextMonth.getFullYear(), nextMonth.getMonth(), Math.min(current.getDate(), lastDay)));
  }, [visibleMonth]);

  const activeFilterCount = [filterType, filterProfessor, filterTatame].filter((f) => f !== 'all').length;

  const clearFilters = () => {
    setFilterType('all');
    setFilterProfessor('all');
    setFilterTatame('all');
  };

  const renderCalendarFilters = () => (
    <div className="flex flex-wrap items-center gap-2 mt-4">
      <select
        value={filterType}
        onChange={(e) => setFilterType(e.target.value)}
        className="app-input"
        style={{ width: 'auto', minWidth: 140 }}
      >
        <option value="all">{t('Todos os tipos')}</option>
        {availableClassTypes.map((type) => (
          <option key={type || '__sem_tipo'} value={type}>
            {type === '' ? t('Adulto / Geral') : (CLASS_TYPE_LABELS[type] ? t(CLASS_TYPE_LABELS[type]) : type)}
          </option>
        ))}
      </select>

      <select
        value={filterProfessor}
        onChange={(e) => setFilterProfessor(e.target.value)}
        className="app-input"
        style={{ width: 'auto', minWidth: 160 }}
      >
        <option value="all">{t('Todos os professores')}</option>
        {professors.map((prof) => (
          <option key={prof.id} value={prof.id}>{prof.label ?? prof.displayName}</option>
        ))}
      </select>

      {availableTatames.length > 0 ? (
        <select
          value={filterTatame}
          onChange={(e) => setFilterTatame(e.target.value)}
          className="app-input"
          style={{ width: 'auto', minWidth: 140 }}
        >
          <option value="all">{t('Todos os tatames')}</option>
          {availableTatames.map((tatame) => (
            <option key={tatame} value={tatame}>{tatame}</option>
          ))}
        </select>
      ) : null}

      {activeFilterCount > 0 ? (
        <button type="button" onClick={clearFilters} className="app-button app-button--ghost">
          {t('Limpar filtros')}
          <span className="app-badge app-badge--gold" style={{ marginLeft: 6 }}>{activeFilterCount}</span>
        </button>
      ) : null}
    </div>
  );

  // So o desktop usa abas: no mobile a agenda e a tela, e "Nao finalizadas" e um atalho no topo.
  const renderSurfaceTabs = () => (
    <div className="app-segment">
      <button
        type="button"
        onClick={() => setSurfaceTab('calendar')}
        className={`app-segment__button ${surfaceTab === 'calendar' ? 'is-active' : ''}`}
      >
        {t('Calendário')}
      </button>
      <button
        type="button"
        onClick={() => setSurfaceTab('today')}
        className={`app-segment__button ${surfaceTab === 'today' ? 'is-active' : ''}`}
      >
        {t('Hoje')}
      </button>
      {isStaff ? (
        <button
          type="button"
          onClick={() => setSurfaceTab('unfinished')}
          className={`app-segment__button ${surfaceTab === 'unfinished' ? 'is-active' : ''}`}
        >
          {t('Não finalizadas')}
        </button>
      ) : null}
    </div>
  );

  // ---------------------------------------------------------------------------------------------
  // Agenda mobile
  //
  // A tela abre no dia — data no topo, proximo horario em destaque e o resto do dia logo abaixo.
  // O calendario do mes e os filtros ficam atras de um botao cada: quem entra aqui quer a aula de
  // agora, nao um seletor de datas ocupando meia tela.
  // ---------------------------------------------------------------------------------------------

  const renderAgendaFiltersSheet = () => (
    <div
      className="fixed inset-0 z-[90] flex items-end justify-center bg-black/60"
      role="dialog"
      aria-modal="true"
      aria-label={t('Filtros das aulas')}
      onClick={() => setFiltersOpen(false)}
    >
      <div
        className="app-panel app-panel-pad app-sheet-modal w-full max-w-lg rounded-b-none"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="agenda-sheet__head">
          <div>
            <p className="app-section-label">{t('Filtros')}</p>
            <h2 className="agenda-sheet__title">{t('Refinar a agenda')}</h2>
          </div>
          <button type="button" onClick={() => setFiltersOpen(false)} className="app-button app-button--ghost app-button--icon" aria-label={t('Fechar filtros')}>
            <X size={18} />
          </button>
        </div>

        <div className="agenda-sheet__fields">
          {isStaff ? (
            <div className="agenda-sheet__field">
              <span className="agenda-sheet__label">{t('Aulas')}</span>
              <div className="app-segment app-segment--block">
                <button
                  type="button"
                  onClick={() => setView('minhas')}
                  title={hasNoOwnClasses ? noOwnClassesMessage : undefined}
                  className={`app-segment__button ${view === 'minhas' ? 'is-active' : ''} ${hasNoOwnClasses ? 'is-empty' : ''}`}
                >
                  {t('Minhas')}
                </button>
                <button
                  type="button"
                  onClick={() => setView('todas')}
                  className={`app-segment__button ${view === 'todas' ? 'is-active' : ''}`}
                >
                  {t('Todas')}
                </button>
              </div>
              {hasNoOwnClasses ? <p className="agenda-sheet__hint">{noOwnClassesMessage}</p> : null}
            </div>
          ) : null}

          <label className="agenda-sheet__field">
            <span className="agenda-sheet__label">{t('Tipo de aula')}</span>
            <select value={filterType} onChange={(event) => setFilterType(event.target.value)} className="app-input">
              <option value="all">{t('Todos os tipos')}</option>
              {availableClassTypes.map((type) => (
                <option key={type || '__sem_tipo'} value={type}>
                  {type === '' ? t('Adulto / Geral') : (CLASS_TYPE_LABELS[type] ? t(CLASS_TYPE_LABELS[type]) : type)}
                </option>
              ))}
            </select>
          </label>

          <label className="agenda-sheet__field">
            <span className="agenda-sheet__label">{t('Professor')}</span>
            <select value={filterProfessor} onChange={(event) => setFilterProfessor(event.target.value)} className="app-input">
              <option value="all">{t('Todos os professores')}</option>
              {professors.map((prof) => (
                <option key={prof.id} value={prof.id}>{prof.label ?? prof.displayName}</option>
              ))}
            </select>
          </label>

          {availableTatames.length > 0 ? (
            <label className="agenda-sheet__field">
              <span className="agenda-sheet__label">{t('Tatame')}</span>
              <select value={filterTatame} onChange={(event) => setFilterTatame(event.target.value)} className="app-input">
                <option value="all">{t('Todos os tatames')}</option>
                {availableTatames.map((tatame) => (
                  <option key={tatame} value={tatame}>{tatame}</option>
                ))}
              </select>
            </label>
          ) : null}
        </div>

        <div className="agenda-sheet__actions">
          <button
            type="button"
            onClick={clearFilters}
            disabled={activeFilterCount === 0}
            className="app-button app-button--ghost app-button--block"
          >
            {t('Limpar filtros')}
          </button>
          <button type="button" onClick={() => setFiltersOpen(false)} className="app-button app-button--gold app-button--block">
            {t('Ver aulas')}
          </button>
        </div>
      </div>
    </div>
  );

  const renderAgendaList = (lessons: Array<FirestoreEntity<ClassRecord>>, emptyMessage: string, showDate = false) => {
    // Professor: a aula ativa (ou a proxima de hoje) vira o card preto com a barra de confirmados.
    const highlightId = isStaff && !showDate && isSelectedToday
      ? (lessons.find((lesson) => effectiveClassStatus(lesson, nowMs) === 'active')
        ?? lessons.find((lesson) => lesson.status === 'scheduled' && effectiveClassStatus(lesson, nowMs) === 'scheduled'))?.id
      : undefined;

    return (
      <div className="calendar-mobile__day-list rd-cal__list">
        {lessons.length > 0 ? (
          lessons.map((lesson, index) => (
            <React.Fragment key={lesson.id}>
              {index > 0 && lesson.id !== highlightId && lessons[index - 1].id !== highlightId ? (
                <span className="rd-cal__divider" aria-hidden="true"><i /><i /><i /><i /></span>
              ) : null}
              <ClassListItem
                lesson={lesson}
                onOpen={openClassDetails}
                nowMs={nowMs}
                compact
                isConfirmed={!!myRsvpByClass[lesson.id]}
                showDate={showDate}
                highlight={lesson.id === highlightId}
                staffView={isStaff}
              />
            </React.Fragment>
          ))
        ) : (
          <EmptyState art="rest" className="rd-cal__empty" title={t('Dia livre no tatame.')} text={emptyMessage} />
        )}
      </div>
    );
  };

  const renderAgendaCalendarPanel = () => (
    <div className="agenda-hero__calendar" id="agenda-calendario">
      <div className="agenda-hero__calendar-head">
        <h3 className="agenda-hero__month">{capitalize(monthFormatter.format(visibleMonth))}</h3>

        <div className="calendar-mobile__month-nav">
          <button type="button" onClick={() => shiftMonth(-1)} className="calendar-mobile__month-button" aria-label={t('Mês anterior')}>
            <ChevronLeft size={16} />
          </button>
          <button type="button" onClick={() => shiftMonth(1)} className="calendar-mobile__month-button" aria-label={t('Próximo mês')}>
            <ChevronRight size={16} />
          </button>
        </div>
      </div>

      <CompactMonthGrid
        monthCells={monthCells}
        classesByDay={classesByDay}
        selectedDay={selectedDay}
        today={today}
        onSelectDay={selectAgendaDay}
        attendedDays={!isStaff ? myAttendedDays : undefined}
      />

      {/* A bolinha verde e a leitura mais procurada do calendario ("em que dias eu treinei?") e
          nao tem rotulo em lugar nenhum — a legenda resolve isso sem abrir outra tela. */}
      <div className="agenda-hero__legend">
        {!isStaff ? (
          <span className="agenda-hero__legend-item">
            <span className="app-calendar-month-day__dot app-calendar-month-day__dot--green" aria-hidden="true" />
            {t('Presença registrada')}
          </span>
        ) : null}
        <span className="agenda-hero__legend-item">
          <span className="app-calendar-month-day__dot app-calendar-month-day__dot--gold" aria-hidden="true" />
          {t('Tem aula')}
        </span>
      </div>

      <button type="button" onClick={() => { goToToday(); setCalendarOpen(false); }} className="agenda-hero__today">
        {t('Voltar para hoje')}
      </button>
    </div>
  );

  // Semana compacta sempre visivel: trocar de dia dentro da semana e um toque, sem abrir nada.
  // Sair da semana e trabalho do botao "Calendario" — por isso a faixa nao tem setas.
  const renderAgendaWeekStrip = () => (
    <nav className="lv-tatame rd-cal__tatame" aria-label={t('Dias da semana')}>
      {weekDays.map((day) => {
        const key = toDateKey(day);
        const dayClassCount = classesByDay.get(key)?.length ?? 0;
        const isAttended = !isStaff && myAttendedDays.has(key);
        const isSelected = sameCalendarDay(day, selectedDay);
        const isToday = sameCalendarDay(day, today);

        return (
          <button
            key={key}
            type="button"
            onClick={() => selectAgendaDay(day)}
            aria-pressed={isSelected}
            aria-label={[
              formatDateLabel(day),
              isToday ? 'hoje' : null,
              dayClassCount === 0
                ? 'sem aulas'
                : `${dayClassCount} ${dayClassCount === 1 ? 'aula' : 'aulas'}`,
              isAttended ? 'presença registrada' : null,
            ].filter(Boolean).join(', ')}
            className={`lv-tatame__day ${isSelected ? 'is-selected' : ''} ${isToday ? 'is-today' : ''}`.trim()}
          >
            <span className="lv-tatame__weekday">{weekdayShortLabel(day)}</span>
            <span className="lv-tatame__date">{day.getDate()}</span>
            {isStaff ? (
              <span className="lv-tatame__meta">
                {dayClassCount === 0 ? '–' : dayClassCount === 1 ? t('1 aula') : t('{count} aulas', { count: dayClassCount })}
              </span>
            ) : isSelected && isToday ? (
              <span className="lv-tatame__meta">{t('Hoje')}</span>
            ) : null}
            {/* Mesma leitura do calendario do mes: verde = presenca registrada, dourado = tem aula. */}
            <span className="lv-tatame__dots" aria-hidden="true">
              {isAttended ? <i className="is-attended" /> : dayClassCount > 0 ? <i /> : null}
            </span>
          </button>
        );
      })}
    </nav>
  );

  const filterButton = (
    <button
      type="button"
      onClick={() => setFiltersOpen(true)}
      className="lv-icon-btn"
      aria-label={t('Filtros')}
      title={t('Filtros')}
    >
      <Sliders size={18} />
      {activeFilterCount > 0 ? <span className="lv-badge-count" aria-hidden="true">{activeFilterCount}</span> : null}
    </button>
  );

  const monthEyebrow = (
    <button
      type="button"
      className="lv-eyebrow lv-eyebrow--button"
      onClick={() => setCalendarOpen((current) => !current)}
      aria-expanded={calendarOpen}
      aria-controls="agenda-calendario"
    >
      {capitalize(monthFormatter.format(visibleMonth))}
      <ChevronDown size={12} aria-hidden="true" className={`agenda-hero__pill-chevron ${calendarOpen ? 'is-open' : ''}`.trim()} />
    </button>
  );

  const renderAgendaHero = () => (
    <section className="rd-cal__hero">
      {isStaff ? (
        <ScreenHeader
          eyebrow={monthEyebrow}
          title={t('Calendário')}
          subtitle={`${selectedDayLabel} · ${agendaSummaryLabel}`}
          actions={(
            <>
              {!isSelectedToday ? (
                <button type="button" onClick={goToToday} className="lv-btn lv-btn--neutral lv-btn--sm">{t('Hoje')}</button>
              ) : null}
              {filterButton}
              <button
                type="button"
                onClick={() => setCreateModalOpen(true)}
                className="lv-icon-btn lv-icon-btn--ink"
                aria-label={t('Criar aula')}
                title={t('Criar aula')}
              >
                <Plus size={20} />
              </button>
            </>
          )}
        />
      ) : (
        <ScreenHeader
          eyebrow={shell.unitLabel}
          eyebrowIsUnit
          title={t('Bora pro tatame.')}
          subtitle={`${selectedDayLabel} · ${agendaSummaryLabel}`}
          actions={filterButton}
        />
      )}

      <div className="lv-chip-row rd-cal__chips">
        <button
          type="button"
          onClick={() => setCalendarOpen((current) => !current)}
          aria-expanded={calendarOpen}
          aria-controls="agenda-calendario"
          className={`lv-chip-btn ${calendarOpen ? 'is-active' : ''}`.trim()}
        >
          <CalendarDays size={16} aria-hidden="true" />
          {t('Calendário')}
        </button>

        {!isStaff && !isSelectedToday ? (
          <button type="button" onClick={goToToday} className="lv-chip-btn">{t('Hoje')}</button>
        ) : null}

        {isStaff ? (
          <button
            type="button"
            onClick={() => setSurfaceTab('unfinished')}
            className={`lv-chip-btn ${unfinishedClasses.length > 0 ? 'rd-cal__chip--alert' : ''}`.trim()}
          >
            <AlertTriangle size={16} aria-hidden="true" />
            {t('Pendentes')}
            {unfinishedClasses.length > 0 ? <span className="rd-cal__chip-count">{unfinishedClasses.length}</span> : null}
          </button>
        ) : null}
      </div>

      {calendarOpen ? renderAgendaCalendarPanel() : null}
    </section>
  );

  // Aluno: "Fazer check-in" quando ha aula de hoje ao vivo (ativa ou no horario).
  const checkinLesson = !isStaff && isSelectedToday
    ? selectedDayClasses.find((lesson) => {
      if (lesson.status === 'active') return true;
      if (lesson.status !== 'scheduled') return false;
      const start = lesson.scheduledStart?.toDate().getTime();
      const end = (lesson.scheduledEnd ?? lesson.scheduledStart)?.toDate().getTime();
      return start !== undefined && end !== undefined && nowMs >= start - 30 * 60_000 && nowMs <= end;
    }) ?? null
    : null;

  const renderMobileAgenda = () => (
    <div className="lv-screen rd-cal">
      {renderAgendaHero()}

      {renderAgendaWeekStrip()}

      <section className="lv-sheet-panel rd-cal__day">
        {renderAgendaList(selectedDayClasses, selectedDayEmptyMessage)}

        {checkinLesson ? (
          <div className="lv-sticky-cta">
            <button
              type="button"
              className="lv-btn lv-btn--primary lv-btn--block"
              onClick={() => (onStartCheckin ? onStartCheckin(checkinLesson.id) : openClassDetails(checkinLesson.id))}
            >
              <CheckCircle size={18} aria-hidden="true" />
              {t('Fazer check-in')}
            </button>
          </div>
        ) : null}
      </section>
    </div>
  );

  const renderMobilePending = () => (
    <div className="lv-screen rd-cal">
      <section className="calendar-mobile__hero agenda-hero rd-cal__pending-hero">
        <div className="calendar-mobile__hero-head">
          <div>
            <p className="calendar-mobile__eyebrow">{t('Não finalizadas')}</p>
            <h2 className="agenda-hero__date">{t('Aulas pendentes')}</h2>
            <p className="agenda-hero__summary">
              {unfinishedClasses.length === 1 ? t('1 aula aguardando') : t('{count} aulas aguardando', { count: unfinishedClasses.length })}
            </p>
          </div>
        </div>

        <div className="agenda-hero__actions">
          <button type="button" onClick={() => setSurfaceTab('today')} className="agenda-hero__pill">
            <ChevronLeft size={16} aria-hidden="true" />
            {t('Voltar para a agenda')}
          </button>

          <button
            type="button"
            onClick={() => setFiltersOpen(true)}
            className={`agenda-hero__pill ${activeFilterCount > 0 ? 'is-active' : ''}`.trim()}
          >
            <Sliders size={16} aria-hidden="true" />
            {t('Filtros')}
            {activeFilterCount > 0 ? <span className="agenda-hero__pill-count">{activeFilterCount}</span> : null}
          </button>
        </div>
      </section>

      <section className="calendar-mobile__day-section">
        <p className="calendar-mobile__day-note">
          {canSeeAllUnitClasses
            ? t('Aulas da academia que já passaram do horário e ainda estão agendadas ou ativas.')
            : t('Aulas suas que já passaram do horário e ainda estão agendadas ou ativas.')}
        </p>

        {renderAgendaList(unfinishedClasses, unfinishedEmptyMessage, true)}
      </section>
    </div>
  );

  // ─── Folha da aula (aluno): resumo + uma acao por estado ─────────────────
  // Tudo o que existia continua: o QR manual e "Solicitar presenca" ficam em "Problemas com o QR?",
  // e o cartao completo da aula (regras, capacidade) em "Detalhes da aula".
  const renderStudentSheet = (lesson: FirestoreEntity<ClassRecord>) => {
    const start = lesson.scheduledStart?.toDate() ?? null;
    const end = classEndDate(lesson);
    const durationMin = start && end ? Math.max(0, Math.round((end.getTime() - start.getTime()) / 60000)) : null;
    const durationLabel = durationMin == null
      ? null
      : durationMin >= 60
        ? (durationMin % 60 === 0 ? `${durationMin / 60}h` : `${Math.floor(durationMin / 60)}h${String(durationMin % 60).padStart(2, '0')}`)
        : `${durationMin} min`;
    const typeLabel = classTypeLabel(lesson.description);
    const isMine = !!myRsvpByClass[lesson.id];
    const rsvpBusy = !!rsvpBusyByClass[lesson.id];
    const myAttendance = myAttendances.find((entry) => entry.classId === lesson.id) ?? null;
    const msToStart = start ? start.getTime() - nowMs : 0;
    const isLive = lesson.status === 'active';
    const checkinFirst = isLive || (lesson.status === 'scheduled' && msToStart <= CHECKIN_WINDOW_MS && (end ? end.getTime() > nowMs : true));
    const capacity = lesson.capacity ?? 0;
    const confirmed = Math.max(sheetGoers.length, lesson.rsvpCount ?? 0);
    const fillPercent = capacity > 0 ? Math.min(100, Math.round((confirmed / capacity) * 100)) : 0;
    const lastSpots = capacity > 0 && fillPercent >= 80;
    const isFull = capacity > 0 && confirmed >= capacity && !isMine;
    const canUseQr = !myAttendance && (lesson.status === 'scheduled' || lesson.status === 'active');

    const firstName = (name: string) => (name || '').trim().split(/\s+/)[0] || t('Aluno');
    const mine = sheetGoers.find((entry) => entry.userId === currentUserId);
    const others = sheetGoers.filter((entry) => entry.userId !== currentUserId);
    const names = [...(mine || isMine ? [t('Você')] : []), ...others.map((entry) => firstName(entry.userDisplayName))];
    const goersText = names.length === 0
      ? t('Ninguém confirmou ainda')
      : names.length === 1
        ? (names[0] === t('Você') ? t('Você vai') : t('{name} vai', { name: names[0] }))
        : names.length === 2
          ? t('{a} e {b} vão', { a: names[0], b: names[1] })
          : names.length === 3
            ? t('{a}, {b} e mais 1 vão', { a: names[0], b: names[1] })
            : t('{a}, {b} e mais {count} vão', { a: names[0], b: names[1], count: names.length - 2 });
    const faces = [...(mine ? [mine] : []), ...others].slice(0, 4);

    const checkinAction = () => {
      if (onStartCheckin) {
        onStartCheckin(lesson.id);
        return;
      }
      setScannerClassId(lesson.id);
      setScannerOpen(true);
    };

    let action: React.ReactNode;
    if (myAttendance) {
      const counted = myAttendance.countsAsAttendance !== false;
      action = (
        <div className={`rd-cal__seal${counted ? ' is-done' : ' is-soft'}`} role="status">
          <CircleCheck size={20} strokeWidth={2} aria-hidden="true" />
          <span>
            {t('Presença registrada')}
            <small>
              {counted
                ? t('contou pro grau')
                : (myAttendance.nonCountingReason ? nonCountingReasonLabel(myAttendance.nonCountingReason) : t('não conta como aula'))}
            </small>
          </span>
        </div>
      );
    } else if (pendingRequest) {
      action = (
        <div className="rd-cal__seal is-soft" role="status">
          <Clock3 size={20} strokeWidth={2} aria-hidden="true" />
          <span>{t('Solicitação pendente')}</span>
        </div>
      );
    } else if (lesson.status === 'cancelled') {
      action = <div className="rd-cal__seal is-soft" role="status"><X size={20} aria-hidden="true" /><span>{t('Aula cancelada')}</span></div>;
    } else if (lesson.status === 'finished') {
      action = <div className="rd-cal__seal is-soft" role="status"><CheckCircle size={20} aria-hidden="true" /><span>{t('Aula encerrada')}</span></div>;
    } else if (checkinFirst) {
      // Na janela do check-in o QR vira a acao principal; a ida continua editavel enquanto a aula
      // estiver agendada (o backend aceita).
      const canToggle = lesson.status === 'scheduled';
      action = (
        <>
          {isMine ? (
            <div className="rd-cal__going-row">
              <p className="rd-cal__going"><CircleCheck size={18} aria-hidden="true" />{t('Você vai')}</p>
              {canToggle ? (
                <button type="button" className="rd-cal__text-link" onClick={() => void handleToggleRsvp(lesson.id)} disabled={rsvpBusy}>
                  {rsvpBusy ? t('Aguarde...') : t('Cancelar ida')}
                </button>
              ) : null}
            </div>
          ) : null}
          <button type="button" className="lv-btn lv-btn--primary lv-btn--block rd-cal__student-cta" onClick={checkinAction} disabled={selectedClassBlocksMe}>
            <QrCode size={20} aria-hidden="true" />
            {t('Fazer check-in')}
          </button>
          {!isMine && canToggle ? (
            <button type="button" className="rd-cal__text-link rd-cal__text-link--center" onClick={() => void handleToggleRsvp(lesson.id)} disabled={rsvpBusy}>
              {rsvpBusy ? t('Aguarde...') : t('Confirmar ida')}
            </button>
          ) : null}
        </>
      );
    } else if (isMine) {
      action = (
        <div className="rd-cal__going-row">
          <p className="rd-cal__going"><CircleCheck size={18} aria-hidden="true" />{t('Você vai')}</p>
          <button type="button" className="rd-cal__text-link" onClick={() => void handleToggleRsvp(lesson.id)} disabled={rsvpBusy}>
            {rsvpBusy ? t('Aguarde...') : t('Cancelar ida')}
          </button>
        </div>
      );
    } else {
      action = (
        <button
          type="button"
          className="lv-btn lv-btn--primary lv-btn--block rd-cal__student-cta"
          onClick={() => void handleToggleRsvp(lesson.id)}
          disabled={rsvpBusy}
        >
          {rsvpBusy ? t('Aguarde...') : t('Confirmar ida')}
        </button>
      );
    }

    return (
      <div className="rd-cal__student">
        <div className="rd-cal__student-head">
          <p className="rd-cal__student-time">
            {formatTimeLabel(lesson.scheduledStart)}
            {start ? <small>{formatDateLabel(lesson.scheduledStart)}</small> : null}
          </p>
          <div className="rd-cal__student-title">
            <h3>{lesson.title}</h3>
            {typeLabel && typeLabel !== lesson.title ? <span className="rd-cal__student-chip">{typeLabel}</span> : null}
            {isLive ? <span className="lv-chip lv-chip--live"><span className="lv-live-dot" aria-hidden="true" />{t('Ao vivo')}</span> : null}
          </div>
          <p className="rd-cal__student-facts">
            <span>{lesson.professorName || t('Equipe técnica')}</span>
            <span>{lesson.tatame || t('Tatame principal')}</span>
            {durationLabel ? <span>{durationLabel}</span> : null}
            {attendanceRate !== undefined ? <span>{t('{rate}% no mês', { rate: attendanceRate })}</span> : null}
          </p>
        </div>

        {lesson.status !== 'cancelled' ? (
          <button
            type="button"
            className="rd-cal__student-goers"
            onClick={() => setShowParticipants(true)}
            disabled={lesson.status !== 'scheduled'}
          >
            {faces.length > 0 ? (
              <span className="rd-cal__student-faces" aria-hidden="true">
                {faces.map((entry) => (
                  <span key={entry.id} className={entry.userId === currentUserId ? 'is-me' : undefined}>
                    {(entry.userDisplayName || '?').trim().charAt(0).toLocaleUpperCase()}
                  </span>
                ))}
              </span>
            ) : null}
            <span className="rd-cal__student-goers-text">{goersText}</span>
            {lesson.status === 'scheduled' ? <ChevronRight size={16} aria-hidden="true" /> : null}
          </button>
        ) : null}

        {capacity > 0 && lesson.status !== 'cancelled' ? (
          <div className={`rd-cal__spots${lastSpots ? ' is-last' : ''}`}>
            <div className="rd-cal__spots-bar" role="progressbar" aria-valuemin={0} aria-valuemax={capacity} aria-valuenow={Math.min(confirmed, capacity)} aria-label={t('{count} de {capacity} vagas', { count: confirmed, capacity })}>
              <span style={{ width: `${fillPercent}%` }} />
            </div>
            <span>
              {t('{count} de {capacity} vagas', { count: confirmed, capacity })}
              {isFull ? ` · ${t('Aula lotada')}` : lastSpots ? ` · ${t('últimas vagas')}` : ''}
            </span>
          </div>
        ) : null}

        {message ? <p className="rd-cal__student-msg" role="status">{message}</p> : null}
        {selectedClassBlocksMe && canUseQr ? (
          <p className="rd-cal__student-warn">{beginnerOnlyClassWarning()}</p>
        ) : selectedClassNonCountingReason && canUseQr ? (
          <p className="rd-cal__student-warn">{nonCountingWarning(selectedClassNonCountingReason)}</p>
        ) : null}

        <div className="rd-cal__student-action">{action}</div>

        {canUseQr ? (
          <div className={`rd-cal__disclosure${studentQrHelpOpen ? ' is-open' : ''}`}>
            <button type="button" className="rd-cal__disclosure-btn" onClick={() => setStudentQrHelpOpen((open) => !open)} aria-expanded={studentQrHelpOpen}>
              <span>{t('Problemas com o QR?')}</span>
              <ChevronDown size={16} aria-hidden="true" />
            </button>
            {studentQrHelpOpen ? (
              <div className="rd-cal__disclosure-body">
                <div className="rd-cal__token-row">
                  <input
                    ref={tokenInputRef}
                    type="text"
                    value={qrInputByClass[lesson.id] || ''}
                    onChange={(event) => setQrInputByClass((current) => ({ ...current, [lesson.id]: event.target.value }))}
                    placeholder={t('Cole aqui o token do QR')}
                    disabled={!selectedClassCanUseQr || busy || selectedClassBlocksMe}
                    className="app-input"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      setScannerClassId(lesson.id);
                      setScannerOpen(true);
                    }}
                    disabled={!selectedClassCanUseQr || busy || selectedClassBlocksMe}
                    className="app-button app-button--ghost app-button--icon"
                    title={t('Escanear QR com camera')}
                    aria-label={t('Escanear QR com camera')}
                  >
                    <Camera size={16} />
                  </button>
                </div>
                <button
                  type="button"
                  onClick={() => void runClassAction(lesson.id, () => onRegisterAttendance(lesson.id, qrInputByClass[lesson.id]))}
                  disabled={!selectedClassCanUseQr || busy || selectedClassBlocksMe}
                  className="lv-btn lv-btn--ink lv-btn--block"
                >
                  <ShieldCheck size={16} />
                  {busy ? t('Registrando...') : t('Registrar presença')}
                </button>
                <button
                  type="button"
                  onClick={() => void runClassAction(lesson.id, () => onSubmitAttendanceRequest(lesson.id))}
                  disabled={lesson.status !== 'active' || busy || !!pendingRequest || selectedClassBlocksMe}
                  className="lv-btn lv-btn--block rd-cal__ghost"
                >
                  <CheckCircle size={16} />
                  {pendingRequest ? t('Solicitação pendente') : t('Solicitar presença')}
                </button>
                {lesson.status !== 'active' ? (
                  <p className="rd-cal__disclosure-note">{t('Solicitar presença fica disponível quando a aula começar.')}</p>
                ) : null}
              </div>
            ) : null}
          </div>
        ) : null}

        <div className={`rd-cal__disclosure${studentDetailsOpen ? ' is-open' : ''}`}>
          <button type="button" className="rd-cal__disclosure-btn" onClick={() => setStudentDetailsOpen((open) => !open)} aria-expanded={studentDetailsOpen}>
            <span>{t('Detalhes da aula')}</span>
            <ChevronDown size={16} aria-hidden="true" />
          </button>
          {studentDetailsOpen ? <ClassSessionCard lesson={lesson} showDate className="rd-cal__details-card" /> : null}
        </div>
      </div>
    );
  };

  return (
    <div className={`view-shell ${!isAgendaLayout ? 'calendar-desktop' : ''}`.trim()}>
      {feedbackToast ? (
        <div className="fixed top-24 left-4 right-4 z-[72] mx-auto max-w-lg">
          <div className="app-toast text-sm">
            <div className="font-semibold">{feedbackToast.title}</div>
            {feedbackToast.note ? <div className="mt-1 text-xs opacity-80">{feedbackToast.note}</div> : null}
          </div>
        </div>
      ) : null}

      {!isAgendaLayout ? (
        <section className="app-panel app-panel-pad">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div>
              <p className="app-section-label">{t('Agenda')}</p>
              <h1 className="app-section-title">{t('Calendário de aulas')}</h1>
              <p className="app-section-copy mt-4">
                {surfaceCopy}
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {renderSurfaceTabs()}

              {isStaff ? (
                <button type="button" onClick={() => setCreateModalOpen(true)} className="app-button app-button--dark">
                  <Plus size={14} />
                  {t('Criar aula')}
                </button>
              ) : null}
            </div>
          </div>
        </section>
      ) : null}

      {/* Mobile: a agenda do dia e a tela inteira — calendario e filtros vivem atras de um
          botao cada. Desktop segue com as abas e o calendario sempre aberto. */}
      {isAgendaLayout ? (
        surfaceTab === 'unfinished' && isStaff ? renderMobilePending() : renderMobileAgenda()
      ) : surfaceTab === 'calendar' ? (
        <>
          <section className="app-panel app-panel-pad calendar-desktop__month">
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div>
                <p className="app-section-label">{t('Mês em foco')}</p>
                <h2 className="text-2xl font-bold capitalize">{capitalize(monthFormatter.format(visibleMonth))}</h2>
                <p className="mt-3 text-sm text-[color:var(--text-muted)]">
                  {t('Toque em um dia para listar as aulas abaixo. O filtro atual vale para o calendário inteiro.')}
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <button type="button" onClick={() => shiftMonth(-1)} className="app-button app-button--ghost app-button--icon">
                  <ChevronLeft size={16} />
                </button>
                <button type="button" onClick={() => shiftMonth(1)} className="app-button app-button--ghost app-button--icon">
                  <ChevronRight size={16} />
                </button>
                <button type="button" onClick={goToToday} className="app-button app-button--ghost">
                  {t('Hoje')}
                </button>
                <span className={visibleMonthClassCount > 0 ? 'app-badge app-badge--gold' : 'app-badge app-badge--muted'}>
                  {visibleMonthClassCount === 1 ? t('1 aula no mês') : t('{count} aulas no mês', { count: visibleMonthClassCount })}
                </span>
              </div>
            </div>

            {renderCalendarFilters()}

            <div className="mt-6">
              <DesktopMonthGrid
                monthCells={monthCells}
                classesByDay={classesByDay}
                selectedDay={selectedDay}
                today={today}
                onSelectDay={selectCalendarDay}
                onOpenClass={openClassDetailsFromGrid}
                nowMs={nowMs}
                attendedDays={!isStaff ? myAttendedDays : undefined}
              />
            </div>
          </section>

          <section className="app-panel app-panel-pad calendar-desktop__day">
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div>
                <p className="app-section-label">{sameCalendarDay(selectedDay, today) ? t('Agenda de hoje') : t('Dia selecionado')}</p>
                <h2 className="text-2xl font-bold" style={{ textTransform: 'capitalize' }}>{selectedDayLabel}</h2>
                <p className="app-section-copy mt-4">
                  {selectedDayClasses.length > 0
                    ? t('Selecione uma aula para abrir detalhes, presença e QR.')
                    : selectedDayEmptyMessage}
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <span className={selectedDayClasses.length > 0 ? 'app-badge app-badge--gold' : 'app-badge app-badge--muted'}>
                  {selectedDayClasses.length} {selectedDayClasses.length === 1 ? 'aula' : 'aulas'}
                </span>
                {isStaff ? (
                  <div className="app-segment">
                    <button
                      type="button"
                      onClick={() => setView('minhas')}
                      title={hasNoOwnClasses ? noOwnClassesMessage : undefined}
                      className={`app-segment__button ${view === 'minhas' ? 'is-active' : ''} ${hasNoOwnClasses ? 'is-empty' : ''}`}
                    >
                      {t('Minhas')}
                    </button>
                    <button
                      type="button"
                      onClick={() => setView('todas')}
                      className={`app-segment__button ${view === 'todas' ? 'is-active' : ''}`}
                    >
                      {t('Todas')}
                    </button>
                  </div>
                ) : null}
              </div>
            </div>

            <div className="mt-6 app-list">
              {selectedDayClasses.length > 0 ? (
                selectedDayClasses.map((lesson) => (
                  <ClassListItem key={lesson.id} lesson={lesson} onOpen={openClassDetails} nowMs={nowMs} isConfirmed={!!myRsvpByClass[lesson.id]} />
                ))
              ) : (
                <div className="app-empty">{selectedDayEmptyMessage}</div>
              )}
            </div>
          </section>
        </>
      ) : surfaceTab === 'unfinished' ? (
        <section className="app-panel app-panel-pad">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div>
              <p className="app-section-label">{t('Não finalizadas')}</p>
              <h2 className="text-2xl font-bold">
                {t('Aulas pendentes')}
              </h2>
              <p className="app-section-copy mt-4">
                {canSeeAllUnitClasses
                  ? t('Aulas da academia que já passaram do horário e ainda estão agendadas ou ativas.')
                  : t('Aulas suas que já passaram do horário e ainda estão agendadas ou ativas.')}
              </p>
            </div>

            <span className={unfinishedClasses.length > 0 ? 'app-badge app-badge--gold' : 'app-badge app-badge--muted'}>
              {unfinishedClasses.length} {unfinishedClasses.length === 1 ? 'aula' : 'aulas'}
            </span>
          </div>

          {renderCalendarFilters()}

          <div className="mt-6 app-list">
            {unfinishedClasses.length > 0 ? (
              unfinishedClasses.map((lesson) => (
                <ClassListItem
                  key={lesson.id}
                  lesson={lesson}
                  onOpen={openClassDetails}
                  nowMs={nowMs}
                  isConfirmed={!!myRsvpByClass[lesson.id]}
                  showDate
                />
              ))
            ) : (
              <div className="app-empty">{unfinishedEmptyMessage}</div>
            )}
          </div>
        </section>
      ) : (
        <section className="app-panel app-panel-pad">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div>
              <p className="app-section-label">{t('Aulas de hoje')}</p>
              <h2 className="text-2xl font-bold" style={{ textTransform: 'capitalize' }}>{todayLabel}</h2>
              <p className="app-section-copy mt-4">
                {t('Visualização em lista para acompanhar rapidamente as aulas do dia sem usar o formato de calendário.')}
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <span className={todayClasses.length > 0 ? 'app-badge app-badge--gold' : 'app-badge app-badge--muted'}>
                {todayClasses.length === 1 ? t('1 aula hoje') : t('{count} aulas hoje', { count: todayClasses.length })}
              </span>
              {isStaff ? (
                <div className="app-segment">
                  <button
                    type="button"
                    onClick={() => setView('minhas')}
                    title={hasNoOwnClasses ? noOwnClassesMessage : undefined}
                    className={`app-segment__button ${view === 'minhas' ? 'is-active' : ''} ${hasNoOwnClasses ? 'is-empty' : ''}`}
                  >
                    {t('Minhas')}
                  </button>
                  <button
                    type="button"
                    onClick={() => setView('todas')}
                    className={`app-segment__button ${view === 'todas' ? 'is-active' : ''}`}
                  >
                    {t('Todas')}
                  </button>
                </div>
              ) : null}
            </div>
          </div>

          {renderCalendarFilters()}

          <div className="mt-6 app-list">
            {todayClasses.length > 0 ? (
              todayClasses.map((lesson) => (
                <ClassListItem key={lesson.id} lesson={lesson} onOpen={openClassDetails} nowMs={nowMs} isConfirmed={!!myRsvpByClass[lesson.id]} />
              ))
            ) : (
              <div className="app-empty">{todayEmptyMessage}</div>
            )}
          </div>
        </section>
      )}

      {isAgendaLayout && filtersOpen ? renderAgendaFiltersSheet() : null}

      {selectedClass ? (
        <div
          className="lv-backdrop rd-cal__sheet-backdrop"
          onClick={() => setSelectedClassId(null)}
        >
          <div
            className="rd-cal__sheet"
            role="dialog"
            aria-modal="true"
            aria-label={selectedClass.title}
            onClick={(event) => event.stopPropagation()}
          >
            <div className="rd-cal__sheet-scroll">
              <div className="lv-sheet__grip" aria-hidden="true" />
              {canManageSelected ? <ClassSessionCard lesson={selectedClass} showDate /> : null}

              {/* Aluno: ação principal visível imediatamente, sem scroll */}
              {!canManageSelected ? renderStudentSheet(selectedClass) : null}

              {/* Staff: tabs Detalhes / Histórico */}
              {canManageSelected ? (
                <>
                  <div style={{ padding: '4px 20px 12px' }}>
                    <div className="app-segment class-detail-tabs">
                      <button
                        type="button"
                        onClick={() => setSheetTab('detalhes')}
                        className={`app-segment__button class-detail-tabs__button ${sheetTab === 'detalhes' ? 'is-active' : ''}`}
                      >
                        {t('Detalhes')}
                      </button>
                      <button
                        type="button"
                        onClick={() => setSheetTab('agendamento')}
                        className={`app-segment__button class-detail-tabs__button ${sheetTab === 'agendamento' ? 'is-active' : ''}`}
                      >
                        {t('Presenças')}
                      </button>
                      <button
                        type="button"
                        onClick={() => setSheetTab('historico')}
                        className={`app-segment__button class-detail-tabs__button ${sheetTab === 'historico' ? 'is-active' : ''}`}
                      >
                        {t('Histórico')}
                      </button>
                    </div>
                  </div>

                  {sheetTab === 'agendamento' ? (
                    <div style={{ padding: '0 20px 16px', display: 'flex', flexDirection: 'column', gap: 12 }}>
                      {onRecognizeClassPhoto && (selectedClass.status === 'active' || selectedClass.status === 'finished') ? (
                        <button type="button" className="lv-btn lv-btn--neutral lv-btn--block" onClick={() => setPhotoClassId(selectedClass.id)}>
                          <Camera size={16} aria-hidden="true" />
                          {t('Presença por foto do grupo')}
                        </button>
                      ) : null}

                      {/* Seção confirmados */}
                      <p style={{ fontSize: '0.72rem', fontWeight: 700, letterSpacing: '0.08em', textTransform: 'uppercase', color: 'var(--text-soft)' }}>
                        {t('Confirmados ({count})', { count: confirmedRoster.length })}
                      </p>

                      {classRsvpsLoading && confirmedRoster.length === 0 ? (
                        <div style={{ textAlign: 'center', padding: '12px 0', color: 'var(--text-soft)', fontSize: '0.85rem' }}>
                          {t('Carregando confirmados...')}
                        </div>
                      ) : confirmedRoster.length === 0 ? (
                        <EmptyState
                          art="belt"
                          title={t('Ninguém marcou presença ainda.')}
                          text={t('Nenhum aluno confirmado nesta aula')}
                        />
                      ) : (
                        confirmedRoster.map((entry) => {
                          const record = entry.record;
                          const markBusy = !!busyByClass[`manual_${entry.userId}`];
                          const removeBusy = !!busyByClass[`remove_${entry.userId}`];
                          const rsvpBusy = !!busyByClass[`rsvp_${entry.userId}`];
                          const studentError = studentErrorById[entry.userId] ?? '';
                          const blockedFromClass = isStudentBlockedFromSelectedClass(studentById.get(entry.userId));
                          return (
                            <div key={entry.userId} className="app-list-card attendance-row">
                              {record ? (
                                <CheckCircle size={16} style={{ color: methodColor(record.checkInMethod), flexShrink: 0 }} />
                              ) : (
                                <span style={{ width: 16, height: 16, border: '2px solid var(--border)', borderRadius: 4, flexShrink: 0, display: 'inline-block' }} />
                              )}
                              <span className="lv-avatar rd-cal__row-avatar" aria-hidden="true">
                                {photoToAvatar(entry.photoPath)
                                  ? <img src={photoToAvatar(entry.photoPath)} alt="" />
                                  : (entry.displayName || '?').trim().charAt(0).toLocaleUpperCase(getLocale())}
                              </span>
                              <div className="attendance-row__info">
                                <p className="attendance-row__name">
                                  {entry.displayName}
                                </p>
                                <BeltImage belt={entry.belt ?? 'white'} stripes={entry.stripes ?? 0} className="lv-belt-mini rd-cal__row-belt" />
                                <p style={{ fontSize: '0.72rem', color: 'var(--text-soft)', marginTop: 2 }}>
                                  {t('Faixa {belt}', { belt: beltLabel(entry.belt) })} · {t('Grau {grade}', { grade: entry.grade })}
                                  {entry.gradeProgress ? ` · ${t('{count} aulas', { count: entry.gradeProgress })}` : ''}
                                </p>
                                {record ? (
                                  <p style={{ fontSize: '0.72rem', color: 'var(--text-soft)', marginTop: 2 }}>
                                    {record.checkedInAt ? formatTimeLabel(record.checkedInAt) : '-'} · {methodLabel(record.checkInMethod)}
                                  </p>
                                ) : blockedFromClass ? (
                                  <p
                                    style={{ fontSize: '0.72rem', color: 'var(--danger)', marginTop: 2 }}
                                    title={beginnerOnlyClassWarning()}
                                  >
                                    {t('Iniciante: só aula LEVEL Iniciante')}
                                  </p>
                                ) : (
                                  <p style={{ fontSize: '0.72rem', color: 'var(--text-soft)', marginTop: 2 }}>{t('Confirmou · não marcado')}</p>
                                )}
                                {studentError ? (
                                  <p style={{ fontSize: '0.7rem', color: 'var(--danger)', marginTop: 2 }}>{studentError}</p>
                                ) : null}
                              </div>
                              <div className="attendance-row__actions">
                                {record ? (
                                  <button
                                    type="button"
                                    disabled={removeBusy}
                                    onClick={() => void handleRemoveStudentPresent(selectedClass.id, entry.userId)}
                                    className="app-button app-button--danger app-button--small"
                                    style={{ fontSize: '0.7rem', padding: '4px 10px' }}
                                  >
                                    {removeBusy ? '...' : t('Desmarcar')}
                                  </button>
                                ) : selectedClass.status === 'scheduled' ? (
                                  <button
                                    type="button"
                                    disabled={rsvpBusy}
                                    onClick={() => void handleToggleStudentRsvp(selectedClass.id, entry.userId)}
                                    className="app-button app-button--danger app-button--small"
                                    style={{ fontSize: '0.7rem', padding: '4px 10px' }}
                                  >
                                    {rsvpBusy ? '...' : t('Remover')}
                                  </button>
                                ) : (
                                  <button
                                    type="button"
                                    disabled={markBusy || selectedClass.status === 'cancelled' || blockedFromClass}
                                    onClick={() => void handleMarkStudentPresent(selectedClass.id, entry.userId)}
                                    className="app-button app-button--gold app-button--small"
                                    style={{ fontSize: '0.7rem', padding: '4px 10px' }}
                                  >
                                    {markBusy ? '...' : t('Marcar')}
                                  </button>
                                )}
                              </div>
                            </div>
                          );
                        })
                      )}

                      {/* Seção não confirmados */}
                      <div style={{ marginTop: 8, display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                        <div className="app-segment" style={{ flex: '1 1 100%', padding: 3 }}>
                          {[
                            { value: 'all', label: t('Todos') },
                            { value: 'kids', label: t('Kids') },
                            { value: 'adult', label: t('Adultos') },
                          ].map((option) => (
                            <button
                              key={option.value}
                              type="button"
                              onClick={() => setPresencaStudentTypeFilter(option.value as PresencaStudentTypeFilter)}
                              className={`app-segment__button ${presencaStudentTypeFilter === option.value ? 'is-active' : ''}`}
                              style={{ minHeight: 32, fontSize: '0.75rem' }}
                            >
                              {option.label}
                            </button>
                          ))}
                        </div>
                        <input
                          type="search"
                          value={presencaSearch}
                          onChange={(e) => setPresencaSearch(e.target.value)}
                          placeholder={t('Buscar aluno...')}
                          className="app-input"
                          style={{ flex: '1 1 120px', fontSize: '0.82rem' }}
                        />
                        <select
                          value={presencaBeltFilter}
                          onChange={(e) => setPresencaBeltFilter(e.target.value)}
                          className="app-input"
                          style={{ flex: '0 0 auto', fontSize: '0.82rem' }}
                        >
                          <option value="all">{t('Todas as faixas')}</option>
                          <option value="white">{t('Branca')}</option>
                          <option value="blue">{t('Azul')}</option>
                          <option value="purple">{t('Roxa')}</option>
                          <option value="brown">{t('Marrom')}</option>
                          <option value="black">{t('Preta')}</option>
                          <option value="gray">{t('Cinza')}</option>
                          <option value="yellow">{t('Amarela')}</option>
                          <option value="orange">{t('Laranja')}</option>
                          <option value="green">{t('Verde')}</option>
                        </select>
                      </div>

                      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                        <p style={{ fontSize: '0.72rem', fontWeight: 700, letterSpacing: '0.08em', textTransform: 'uppercase', color: 'var(--text-soft)' }}>
                          {t('Nao confirmados')}
                        </p>
                        <p style={{ fontSize: '0.72rem', color: 'var(--text-soft)' }}>
                          {filteredPresencaStudents.length !== pendingPresencaStudents.length
                            ? t('{count} de {total}', { count: filteredPresencaStudents.length, total: pendingPresencaStudents.length })
                            : pendingPresencaStudents.length}
                          {' '}· {t('{count} presentes', { count: classAttendances.length })}
                          {countedClassAttendances !== classAttendances.length
                            ? ` (${t('{count} computadas', { count: countedClassAttendances })})`
                            : ''}
                        </p>
                      </div>

                      {selectedClass.status === 'finished' ? (
                        <div className="app-panel app-panel--tint" style={{ padding: '10px 14px', display: 'flex', gap: 10, alignItems: 'flex-start' }}>
                          <UserCheck size={15} style={{ color: 'var(--gold-mid)', flexShrink: 0, marginTop: 1 }} />
                          <p style={{ fontSize: '0.78rem', color: 'var(--text-soft)', lineHeight: 1.5 }}>
                            {t('Aula encerrada. Você ainda pode marcar presenças manualmente.')}
                          </p>
                        </div>
                      ) : null}

                      {activeAcademyStudents.length === 0 ? (
                        <div style={{ textAlign: 'center', padding: '20px 0', color: 'var(--text-soft)', fontSize: '0.85rem' }}>
                          {t('Nenhum aluno cadastrado')}
                        </div>
                      ) : filteredPresencaStudents.length === 0 ? (
                        <div style={{ textAlign: 'center', padding: '20px 0', color: 'var(--text-soft)', fontSize: '0.85rem' }}>
                          {t('Nenhum aluno pendente')}
                        </div>
                      ) : (
                        filteredPresencaStudents.map((student) => {
                          const record = attendanceByUserId.get(student.id);
                          const markBusy = !!busyByClass[`manual_${student.id}`];
                          const removeBusy = !!busyByClass[`remove_${student.id}`];
                          const rsvpBusy = !!busyByClass[`rsvp_${student.id}`];
                          const studentError = studentErrorById[student.id] ?? '';
                          const gradeProgress = getGradeProgressLabel(student, progressionRules);
                          const blockedFromClass = isStudentBlockedFromSelectedClass(student);
                          return (
                            <div key={student.id} className="app-list-card attendance-row">
                              {record ? (
                                <CheckCircle size={16} style={{ color: methodColor(record.checkInMethod), flexShrink: 0 }} />
                              ) : (
                                <span style={{ width: 16, height: 16, border: '2px solid var(--border)', borderRadius: 4, flexShrink: 0, display: 'inline-block' }} />
                              )}
                              <span className="lv-avatar rd-cal__row-avatar" aria-hidden="true">
                                {photoToAvatar(student.photoPath)
                                  ? <img src={photoToAvatar(student.photoPath)} alt="" />
                                  : (student.displayName || '?').trim().charAt(0).toLocaleUpperCase(getLocale())}
                              </span>
                              <div className="attendance-row__info">
                                <p className="attendance-row__name">
                                  {student.displayName}
                                </p>
                                <BeltImage belt={student.belt ?? 'white'} stripes={student.stripes ?? 0} className="lv-belt-mini rd-cal__row-belt" />
                                <p style={{ fontSize: '0.72rem', color: 'var(--text-soft)', marginTop: 2 }}>
                                  {t('Faixa {belt}', { belt: beltLabel(student.belt) })} · {t('Grau {grade}', { grade: student.grade ?? 0 })}
                                  {gradeProgress ? ` · ${t('{count} aulas', { count: gradeProgress })}` : ''}
                                </p>
                                {record ? (
                                  <p style={{ fontSize: '0.72rem', color: 'var(--text-soft)', marginTop: 2 }}>
                                    {record.checkedInAt ? formatTimeLabel(record.checkedInAt) : '-'} · {methodLabel(record.checkInMethod)}
                                    {record.countsAsAttendance === false
                                      ? ` · ${t('não computada')}${
                                          nonCountingReasonLabel(record.nonCountingReason)
                                            ? ` (${nonCountingReasonLabel(record.nonCountingReason)})`
                                            : ''
                                        }`
                                      : ''}
                                  </p>
                                ) : blockedFromClass ? (
                                  <p
                                    style={{ fontSize: '0.72rem', color: 'var(--danger)', marginTop: 2 }}
                                    title={beginnerOnlyClassWarning()}
                                  >
                                    {t('Iniciante: só aula LEVEL Iniciante')}
                                  </p>
                                ) : selectedClassIsBeginner && !isEligibleForBeginnerClass(student.belt, student.stripes) ? (
                                  <p
                                    style={{ fontSize: '0.72rem', color: 'var(--text-soft)', marginTop: 2 }}
                                    title={t('Pode treinar, mas não computa presença nesta aula')}
                                  >
                                    {t('Não computa presença')}
                                  </p>
                                ) : null}
                                {studentError ? (
                                  <p style={{ fontSize: '0.7rem', color: 'var(--danger)', marginTop: 2 }}>{studentError}</p>
                                ) : null}
                              </div>
                              <div className="attendance-row__actions">
                                {onOpenStudent ? (
                                  <button
                                    type="button"
                                    onClick={() => onOpenStudent(student.id)}
                                    className="app-button app-button--ghost app-button--small"
                                    style={{ fontSize: '0.7rem', padding: '4px 10px' }}
                                  >
                                    {t('Ir em aluno')}
                                  </button>
                                ) : null}
                                {record ? (
                                  <button
                                    type="button"
                                    disabled={removeBusy}
                                    onClick={() => void handleRemoveStudentPresent(selectedClass.id, student.id)}
                                    className="app-button app-button--danger app-button--small"
                                    style={{ fontSize: '0.7rem', padding: '4px 10px' }}
                                  >
                                    {removeBusy ? '...' : t('Desmarcar')}
                                  </button>
                                ) : selectedClass.status === 'scheduled' ? (
                                  <button
                                    type="button"
                                    disabled={rsvpBusy}
                                    onClick={() => void handleToggleStudentRsvp(selectedClass.id, student.id)}
                                    className="app-button app-button--gold app-button--small"
                                    style={{ fontSize: '0.7rem', padding: '4px 10px' }}
                                  >
                                    {rsvpBusy ? '...' : t('Adicionar')}
                                  </button>
                                ) : (
                                  <button
                                    type="button"
                                    disabled={markBusy || selectedClass.status === 'cancelled' || blockedFromClass}
                                    onClick={() => void handleMarkStudentPresent(selectedClass.id, student.id)}
                                    className="app-button app-button--gold app-button--small"
                                    style={{ fontSize: '0.7rem', padding: '4px 10px' }}
                                  >
                                    {markBusy ? '...' : t('Marcar')}
                                  </button>
                                )}
                              </div>
                            </div>
                          );
                        })
                      )}
                    </div>
                  ) : sheetTab === 'detalhes' ? (
                    <div style={{ padding: '0 20px 16px', display: 'flex', flexDirection: 'column', gap: 12 }}>
                      {displayQrToken && (selectedClass.status === 'scheduled' || selectedClass.status === 'active') ? (
                        <div className="app-panel app-panel--tint p-4">
                          <div className="flex items-center justify-between">
                            <div className="flex items-center gap-2 text-sm font-bold text-[color:var(--gold-mid)]">
                              <QrCode size={16} />
                              {t('QR da aula')}
                            </div>
                            <button
                              type="button"
                              onClick={() => void runClassAction(selectedClass.id, () => onRefreshQr(selectedClass.id))}
                              disabled={busy}
                              className="app-button app-button--ghost app-button--icon"
                              title={t('Gerar novo QR')}
                              style={{ width: 30, height: 30 }}
                            >
                              <RefreshCw size={13} />
                            </button>
                          </div>
                          <div
                            style={{
                              background: '#fff',
                              padding: 12,
                              borderRadius: 14,
                              marginTop: 12,
                              display: 'flex',
                              justifyContent: 'center',
                            }}
                          >
                            <QRCodeSVG
                              value={`${window.location.origin}?checkin=${encodeURIComponent(displayQrToken)}&classId=${encodeURIComponent(selectedClass.id)}`}
                              size={200}
                              level="M"
                            />
                          </div>
                          {qrData && qrCountdown && qrCountdown !== '00:00' ? (
                            <p className="mt-2 text-center text-xs text-[color:var(--text-soft)]">
                              {t('Expira em {time}', { time: qrCountdown })}
                            </p>
                          ) : null}
                          <button
                            type="button"
                            className="lv-btn lv-btn--ink lv-btn--block rd-cal__qr-open"
                            onClick={() => setQrFullscreen(true)}
                          >
                            <QrCode size={16} aria-hidden="true" />
                            {t('Mostrar QR em tela cheia')}
                          </button>
                        </div>
                      ) : null}

                    </div>
                  ) : (
                    <div style={{ padding: '0 20px 16px', display: 'flex', flexDirection: 'column', gap: 12 }}>
                      <p style={{ fontSize: '0.72rem', fontWeight: 700, letterSpacing: '0.08em', textTransform: 'uppercase', color: 'var(--text-soft)' }}>
                        {t('Últimas presenças')}
                      </p>
                      {myAttendances.length === 0 ? (
                        <div style={{ textAlign: 'center', padding: '20px 0', color: 'var(--text-soft)', fontSize: '0.85rem' }}>
                          {t('Nenhuma presença registrada ainda')}
                        </div>
                      ) : (
                        myAttendances.slice(0, 30).map((attendance) => (
                          <div key={attendance.id} className="app-list-card" style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                            <CheckCircle size={16} style={{ color: methodColor(attendance.checkInMethod), flexShrink: 0 }} />
                            <div style={{ flex: 1, minWidth: 0 }}>
                              <p style={{ fontSize: '0.82rem', fontWeight: 600, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                                {classNameById?.get(attendance.classId) ?? t('Aula')}
                              </p>
                              <p style={{ fontSize: '0.72rem', color: 'var(--text-soft)', marginTop: 2 }}>
                                {formatAttendanceDateTime(attendance, classStartById.get(attendance.classId))}
                              </p>
                            </div>
                            <span className={methodBadgeClass(attendance.checkInMethod)} style={{ flexShrink: 0, fontSize: '0.65rem' }}>
                              {methodLabel(attendance.checkInMethod)}
                            </span>
                          </div>
                        ))
                      )}
                    </div>
                  )}
                </>
              ) : (
                /* Aluno: histórico abaixo da ação principal */
                <div style={{ padding: '0 20px 16px', display: 'flex', flexDirection: 'column', gap: 12 }}>
                  <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
                    <div className="app-stat-card" style={{ padding: '12px 14px' }}>
                      <p className="app-stat-card__label">{t('Frequência')}</p>
                      <p className="app-stat-card__value" style={{ fontSize: '1.4rem' }}>{attendanceRate ?? 0}%</p>
                      <p className="app-stat-card__note">{t('no mes atual')}</p>
                    </div>
                    <div className="app-stat-card" style={{ padding: '12px 14px' }}>
                      <p className="app-stat-card__label">{t('Presenças')}</p>
                      <p className="app-stat-card__value" style={{ fontSize: '1.4rem' }}>{myAttendances.length}</p>
                      <p className="app-stat-card__note">{t('confirmadas')}</p>
                    </div>
                  </div>

                  <p style={{ fontSize: '0.72rem', fontWeight: 700, letterSpacing: '0.08em', textTransform: 'uppercase', color: 'var(--text-soft)' }}>
                    {t('Últimas presenças')}
                  </p>

                  {myAttendances.length === 0 ? (
                    <div style={{ textAlign: 'center', padding: '20px 0', color: 'var(--text-soft)', fontSize: '0.85rem' }}>
                      {t('Nenhuma presença registrada ainda')}
                    </div>
                  ) : (
                    myAttendances.slice(0, 30).map((attendance) => (
                      <div key={attendance.id} className="app-list-card" style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                        <CheckCircle size={16} style={{ color: methodColor(attendance.checkInMethod), flexShrink: 0 }} />
                        <div style={{ flex: 1, minWidth: 0 }}>
                          <p style={{ fontSize: '0.82rem', fontWeight: 600, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                            {classNameById?.get(attendance.classId) ?? t('Aula')}
                          </p>
                          <p style={{ fontSize: '0.72rem', color: 'var(--text-soft)', marginTop: 2 }}>
                            {formatAttendanceDateTime(attendance, classStartById.get(attendance.classId))}
                          </p>
                        </div>
                        <span className={methodBadgeClass(attendance.checkInMethod)} style={{ flexShrink: 0, fontSize: '0.65rem' }}>
                          {methodLabel(attendance.checkInMethod)}
                        </span>
                      </div>
                    ))
                  )}
                </div>
              )}
            </div>

            <div className="rd-cal__sheet-footer">
              {canManageSelected ? (
                <>
                  {message ? <div className="app-list-card text-sm text-[color:var(--text-muted)]">{message}</div> : null}
                  <div className="flex flex-wrap gap-3">
                    <button type="button" onClick={() => setSelectedClassId(null)} className="app-button app-button--ghost app-button--small">
                      <X size={14} />
                      {t('Fechar')}
                    </button>

                    <button
                      type="button"
                      onClick={() => setEditModalOpen(true)}
                      disabled={busy}
                      className="app-button app-button--ghost app-button--small"
                    >
                      <Pencil size={14} />
                      {t('Editar')}
                    </button>

                    <button
                      type="button"
                      onClick={() => setDeleteModalOpen(true)}
                      disabled={busy || !canDeleteSelected}
                      className="app-button app-button--danger app-button--small"
                    >
                      <Trash2 size={14} />
                      {t('Excluir')}
                    </button>

                    {selectedClass.status === 'scheduled' ? (
                      <button
                        type="button"
                        onClick={() => void runClassAction(selectedClass.id, () => onStartClass(selectedClass.id)).then((ok) => { if (ok) setQrFullscreen(true); })}
                        disabled={busy}
                        className="lv-btn lv-btn--primary rd-cal__primary"
                      >
                        <Play size={14} />
                        {busy ? t('Iniciando...') : t('Iniciar aula')}
                      </button>
                    ) : null}

                    {selectedClass.status === 'active' ? (
                      <button
                        type="button"
                        onClick={() => void handleStartFinishFlow(selectedClass.id)}
                        disabled={busy || finishBusy}
                        className="lv-btn lv-btn--primary rd-cal__primary"
                      >
                        <CheckCircle size={14} />
                        {busy || finishBusy ? t('Aguarde...') : t('Finalizar aula')}
                      </button>
                    ) : null}

                    {selectedClass.status === 'finished' ? (
                      <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                        <span className="app-badge app-badge--success" style={{ fontSize: '0.72rem', display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                          <CheckCircle size={11} />
                          {t('Aula encerrada')}
                        </span>
                        <span style={{ fontSize: '0.75rem', color: 'var(--text-soft)' }}>
                          {classAttendances.length === 1 ? t('1 presente') : t('{count} presentes', { count: classAttendances.length })} · {t('use a aba Presenças para ajustes')}
                        </span>
                      </div>
                    ) : null}
                  </div>
                </>
              ) : (
                <button type="button" onClick={() => setSelectedClassId(null)} className="app-button app-button--ghost app-button--block">
                  <X size={14} />
                  {t('Fechar')}
                </button>
              )}
            </div>
          </div>
        </div>
      ) : null}

      {qrFullscreen && selectedClass && displayQrToken ? (
        <div className="lv-fullscreen lv-fullscreen--yellow rd-cal__qr-screen" role="dialog" aria-modal="true" aria-labelledby="rd-cal-qr-title">
          <div className="lv-fullscreen__inner">
            <div className="rd-cal__qr-top">
              <button type="button" className="lv-icon-btn lv-icon-btn--on-yellow" onClick={() => setQrFullscreen(false)} aria-label={t('Voltar')}>
                <ChevronLeft size={22} />
              </button>
              {selectedClass.status === 'active' ? (
                <span className="lv-chip lv-chip--ink rd-cal__live-chip">
                  <span className="lv-live-dot" aria-hidden="true" />
                  {t('Ao vivo')} · {formatTimeLabel(selectedClass.startedAt ?? selectedClass.scheduledStart)}
                </span>
              ) : (
                <span className="lv-chip lv-chip--ink">{classTimeRange(selectedClass)}</span>
              )}
            </div>

            <div>
              <p className="lv-eyebrow">{[selectedClass.title, selectedClass.tatame || t('Tatame principal')].join(' · ')}</p>
              <h2 id="rd-cal-qr-title" className="lv-display rd-cal__qr-title">{t('Aponta e entra.')}</h2>
            </div>

            <div className="rd-cal__qr-card">
              <QRCodeSVG
                value={`${window.location.origin}?checkin=${encodeURIComponent(displayQrToken)}&classId=${encodeURIComponent(selectedClass.id)}`}
                size={260}
                level="M"
                style={{ width: '100%', height: 'auto', maxWidth: 300 }}
              />
            </div>

            <div className="rd-cal__qr-count">
              <strong key={classAttendances.length} className="lv-bump">{classAttendances.length}</strong>
              <span>
                {selectedClassRsvpCount > 0
                  ? t('de {total} confirmados já marcaram presença', { total: selectedClassRsvpCount })
                  : t('presenças registradas')}
              </span>
            </div>

            {selectedClassRsvpCount > 0 ? (
              <div className="rd-cal__qr-bar" aria-hidden="true">
                <span style={{ width: `${Math.min(100, (classAttendances.length / selectedClassRsvpCount) * 100)}%` }} />
              </div>
            ) : null}

            {recentArrivals.length > 0 ? (
              <ul className="rd-cal__qr-arrivals" aria-live="polite" aria-label={t('Últimos a entrar')}>
                {recentArrivals.map((arrival) => (
                  <li key={arrival.id} className="rd-cal__qr-arrival">
                    <span className="rd-cal__qr-arrival-avatar" aria-hidden="true">{arrival.name.trim().charAt(0).toLocaleUpperCase()}</span>
                    <span className="rd-cal__qr-arrival-name">{arrival.name}</span>
                    {arrival.at ? <small>{formatTimeLabel(new Date(arrival.at))}</small> : null}
                  </li>
                ))}
              </ul>
            ) : null}

            {qrCountdown && qrCountdown !== '00:00' ? (
              <p className="rd-cal__qr-expire">{t('Expira em {time}', { time: qrCountdown })}</p>
            ) : null}

            <div className="lv-fullscreen__footer">
              <button
                type="button"
                className="lv-btn lv-btn--outline-dark lv-btn--block"
                onClick={() => void runClassAction(selectedClass.id, () => onRefreshQr(selectedClass.id))}
                disabled={busy}
              >
                <RefreshCw size={16} aria-hidden="true" />
                {busy ? t('Renovando QR...') : t('Gerar novo QR')}
              </button>
              <button
                type="button"
                className="lv-btn lv-btn--ink lv-btn--block"
                onClick={() => {
                  setSheetTab('agendamento');
                  setQrFullscreen(false);
                }}
              >
                {t('Lista de presença')}
                <span className="rd-cal__qr-pill">{classAttendances.length}/{Math.max(selectedClassRsvpCount, classAttendances.length)}</span>
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {finishSummary ? (
        <div className="rd-cal__summary-backdrop" role="presentation" onClick={() => setFinishSummary(null)}>
          <section
            className="lv-card rd-cal__summary"
            role="dialog"
            aria-modal="true"
            aria-labelledby="rd-cal-summary-title"
            onClick={(event) => event.stopPropagation()}
          >
            <span className="rd-cal__summary-kicker"><CheckCircle size={16} strokeWidth={2.2} aria-hidden="true" />{t('Aula finalizada')}</span>
            <h2 id="rd-cal-summary-title" className="rd-cal__summary-title">{finishSummary.title}</h2>
            <p className="rd-cal__summary-time">{finishSummary.timeLabel}</p>

            <div className="rd-cal__summary-stats">
              <div><strong>{finishSummary.present}</strong><span>{t('presentes')}</span></div>
              {/* Quem confirmou ida pelo app; quem foi marcado na mao sem confirmar ja conta em "presentes". */}
              <div><strong>{finishSummary.confirmed}</strong><span>{t('confirmaram ida')}</span></div>
              <div><strong>{finishSummary.missed.length}</strong><span>{t('faltaram')}</span></div>
            </div>

            {finishSummary.newcomers.length > 0 ? (
              <div className="rd-cal__summary-group">
                <p className="rd-cal__summary-label">{t('Primeiras aulas')}</p>
                <p className="rd-cal__summary-names">{finishSummary.newcomers.join(', ')}</p>
              </div>
            ) : null}

            {finishSummary.missed.length > 0 ? (
              <div className="rd-cal__summary-group">
                <p className="rd-cal__summary-label">{t('Confirmaram e faltaram')}</p>
                <p className="rd-cal__summary-names">{finishSummary.missed.join(', ')}</p>
              </div>
            ) : null}

            {finishSummary.near.length > 0 ? (
              <div className="rd-cal__summary-group">
                <p className="rd-cal__summary-label">{t('Perto de graduar')}</p>
                <ul className="rd-cal__summary-near">
                  {finishSummary.near.map((row) => (
                    <li key={row.name}><strong>{row.name}</strong><span>{row.line}</span></li>
                  ))}
                </ul>
              </div>
            ) : null}

            <button type="button" className="lv-btn lv-btn--primary lv-btn--block" onClick={() => setFinishSummary(null)} autoFocus>
              {t('Fechar')}
            </button>
          </section>
        </div>
      ) : null}

      {finishConfirmClassId && finishQrData ? (() => {
        const finishClass = classes.find((entry) => entry.id === finishConfirmClassId) ?? null;
        const markedNow = finishMarkedIds.filter((userId) => !attendanceByUserId.has(userId));
        const markedCount = classAttendances.length + markedNow.length;
        // Confirmaram ida e ainda nao tem presenca: candidatos a "esqueci de marcar".
        const forgotten = confirmedRoster.filter((entry) => !entry.record && entry.sourceOrder === 0);
        const closeFinish = () => {
          if (finishBusy) return;
          setFinishConfirmClassId(null);
          setFinishQrData(null);
        };
        return (
          <div className="lv-backdrop rd-finish-backdrop" onClick={closeFinish}>
            <section
              className="rd-finish"
              role="dialog"
              aria-modal="true"
              aria-labelledby="rd-finish-title"
              onClick={(event) => event.stopPropagation()}
            >
              <div className="lv-sheet__grip" aria-hidden="true" />
              <header className="rd-finish__head">
                <h2 id="rd-finish-title">
                  {finishClass ? t('Encerrar {title}?', { title: finishClass.title }) : t('Encerrar aula?')}
                </h2>
                {finishClass ? (
                  <p>{[classTimeRange(finishClass), finishClass.tatame || t('Tatame principal')].join(' · ')}</p>
                ) : null}
              </header>

              <div className="rd-finish__nums">
                <div>
                  <strong key={markedCount} className="rd-finish__num">{markedCount}</strong>
                  <span>{t('marcados')}</span>
                </div>
                <div>
                  <strong className="rd-finish__num">{selectedClassRsvpCount}</strong>
                  <span>{t('confirmaram ida')}</span>
                </div>
              </div>

              {forgotten.length > 0 && onMarkStudentPresent ? (
                <div className="rd-finish__forgot">
                  <h3>{t('Esqueceu alguém?')}</h3>
                  <p>{t('Confirmaram ida e ainda não têm presença. Toque para marcar.')}</p>
                  <div className="rd-finish__people">
                    {forgotten.map((entry) => {
                      const busyMark = !!busyByClass[`manual_${entry.userId}`];
                      const done = finishMarkedIds.includes(entry.userId);
                      const firstName = entry.displayName.trim().split(/\s+/)[0] || entry.displayName;
                      return (
                        <button
                          key={entry.userId}
                          type="button"
                          className={`rd-finish__person${done ? ' is-done' : ''}`}
                          disabled={busyMark || done || finishBusy}
                          aria-label={t('Marcar presença de {name}', { name: entry.displayName })}
                          onClick={() => {
                            setFinishMarkedIds((current) => [...current, entry.userId]);
                            void handleMarkStudentPresent(finishConfirmClassId, entry.userId).then((ok) => {
                              // Falhou: volta para a fileira (o erro aparece embaixo do nome).
                              if (!ok) setFinishMarkedIds((current) => current.filter((id) => id !== entry.userId));
                            });
                          }}
                        >
                          <span className="rd-finish__avatar">
                            {photoToAvatar(entry.photoPath)
                              ? <img src={photoToAvatar(entry.photoPath)} alt="" />
                              : <span>{entry.displayName.trim().charAt(0).toLocaleUpperCase()}</span>}
                            <span className="rd-finish__plus" aria-hidden="true">
                              {done ? <CircleCheck size={14} strokeWidth={2.6} /> : <Plus size={14} strokeWidth={3} />}
                            </span>
                          </span>
                          <span className="rd-finish__name">{firstName}</span>
                          {studentErrorById[entry.userId] ? (
                            <span className="rd-finish__error" role="alert">{studentErrorById[entry.userId]}</span>
                          ) : null}
                        </button>
                      );
                    })}
                  </div>
                </div>
              ) : null}

              {onRecognizeClassPhoto ? (
                <button type="button" className="lv-btn lv-btn--neutral lv-btn--block" onClick={() => setPhotoClassId(finishConfirmClassId)} disabled={finishBusy}>
                  <Camera size={16} aria-hidden="true" />
                  {t('Presença por foto do grupo')}
                </button>
              ) : null}

              <div className={`rd-finish__qr${finishQrOpen ? ' is-open' : ''}`}>
                <button type="button" className="rd-finish__qr-btn" onClick={() => setFinishQrOpen((open) => !open)} aria-expanded={finishQrOpen}>
                  <QrCode size={18} aria-hidden="true" />
                  <span>{t('Mostre este QR para quem ainda não marcou presença')}</span>
                  <ChevronDown size={16} aria-hidden="true" />
                </button>
                {finishQrOpen ? (
                  <div className="rd-finish__qr-body">
                    <div className="rd-finish__qr-code">
                      <QRCodeSVG
                        value={`${window.location.origin}?checkin=${encodeURIComponent(finishQrData.qrToken)}&classId=${encodeURIComponent(finishQrData.classId)}`}
                        size={180}
                        level="M"
                      />
                    </div>
                    <p>
                      {finishCountdown && finishCountdown !== '00:00' ? t('Expira em {time}', { time: finishCountdown }) : t('Renovando QR...')}
                    </p>
                  </div>
                ) : null}
              </div>

              <SlideToConfirm
                label={t('Deslize para encerrar')}
                ariaLabel={t('Encerrar aula')}
                busyLabel={t('Encerrando...')}
                busy={finishBusy}
                onConfirm={() => void handleConfirmFinish()}
              />
              <div className="rd-finish__foot">
                <button type="button" className="rd-finish__link" onClick={closeFinish} disabled={finishBusy}>
                  {t('Continuar aula')}
                </button>
                <button type="button" className="rd-finish__link" onClick={() => void handleConfirmFinish()} disabled={finishBusy}>
                  {t('Encerrar sem deslizar')}
                </button>
              </div>
              <p className="rd-finish__note">{t('Após encerrar, você ainda poderá marcar presenças manualmente.')}</p>
            </section>
          </div>
        );
      })() : null}

      {photoClassId && onRecognizeClassPhoto ? (
        <ClassPhotoAttendance
          students={activeAcademyStudents.map((student) => ({
            id: student.id,
            name: student.displayName,
            avatar: photoToAvatar(student.photoPath),
          }))}
          presentIds={new Set(attendanceByUserId.keys())}
          errorById={studentErrorById}
          onRecognize={(imageBase64) => onRecognizeClassPhoto(photoClassId, imageBase64)}
          onApprove={(studentId) => handleMarkStudentPresent(photoClassId, studentId, 'class_photo')}
          onClose={() => setPhotoClassId(null)}
        />
      ) : null}

      {scannerOpen ? (
        <div
          style={{
            position: 'fixed',
            inset: 0,
            zIndex: 80,
            background: '#000',
            display: 'flex',
            flexDirection: 'column',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 12, padding: '16px 20px', flexShrink: 0 }}>
            <button
              type="button"
              onClick={() => setScannerOpen(false)}
              className="app-button app-button--ghost app-button--icon"
              style={{ color: '#fff', border: '1px solid rgba(255,255,255,0.2)' }}
            >
              <X size={18} />
            </button>
            <span style={{ color: '#fff', fontWeight: 600, fontSize: '0.9rem' }}>{t('Aponte para o QR da aula')}</span>
          </div>

          <div style={{ flex: 1, position: 'relative', overflow: 'hidden' }}>
            <div id="qr-reader" style={{ width: '100%', height: '100%' }} />

            <div
              style={{
                position: 'absolute',
                inset: 0,
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                pointerEvents: 'none',
              }}
            >
              <div style={{ position: 'relative', width: 240, height: 240 }}>
                {[
                  { top: 0, left: 0, borderTop: '3px solid var(--gold-mid)', borderLeft: '3px solid var(--gold-mid)', borderRadius: '6px 0 0 0' },
                  { top: 0, right: 0, borderTop: '3px solid var(--gold-mid)', borderRight: '3px solid var(--gold-mid)', borderRadius: '0 6px 0 0' },
                  { bottom: 0, left: 0, borderBottom: '3px solid var(--gold-mid)', borderLeft: '3px solid var(--gold-mid)', borderRadius: '0 0 0 6px' },
                  { bottom: 0, right: 0, borderBottom: '3px solid var(--gold-mid)', borderRight: '3px solid var(--gold-mid)', borderRadius: '0 0 6px 0' },
                ].map((style, index) => (
                  <div key={index} style={{ position: 'absolute', width: 28, height: 28, ...style }} />
                ))}
              </div>
            </div>
          </div>

          <div style={{ padding: '16px 20px', flexShrink: 0, textAlign: 'center' }}>
            <p style={{ color: 'rgba(255,255,255,0.6)', fontSize: '0.8rem', marginBottom: 12 }}>
              {t('Posicione o QR code dentro do quadro')}
            </p>
            <button
              type="button"
              onClick={() => {
                setScannerOpen(false);
                setTimeout(() => tokenInputRef.current?.focus(), 100);
              }}
              className="app-button app-button--ghost"
              style={{ color: '#fff', border: '1px solid rgba(255,255,255,0.2)', fontSize: '0.8rem' }}
            >
              {t('Inserir token manualmente')}
            </button>
          </div>
        </div>
      ) : null}

      {editModalOpen && selectedClass ? (
        <EditClassModal
          lesson={selectedClass}
          professors={professors}
          onClose={() => setEditModalOpen(false)}
          onSubmit={async (payload) => {
            const result = await handleEditSubmit(payload);
            setEditModalOpen(false);
            return result;
          }}
        />
      ) : null}

      {deleteModalOpen && selectedClass ? (
        <DeleteClassModal
          lesson={selectedClass}
          onClose={() => setDeleteModalOpen(false)}
          onSubmit={async (payload) => {
            const result = await handleDeleteSubmit(payload);
            setDeleteModalOpen(false);
            return result;
          }}
        />
      ) : null}

      {createModalOpen ? (
        <CreateClassModal
          professors={professors}
          currentUserId={currentUserId}
          currentUserName={currentUserName}
          selectedDay={surfaceTab === 'today' ? today : selectedDay}
          onClose={() => setCreateModalOpen(false)}
          onSubmit={onCreateClass}
        />
      ) : null}

      {showParticipants && selectedClass && !isStaff ? (
        <div
          className="staff-home__lesson-backdrop"
          role="presentation"
          onClick={() => setShowParticipants(false)}
        >
          <section
            className="staff-home__lesson-sheet"
            role="dialog"
            aria-modal="true"
            aria-labelledby="participants-title"
            onClick={(event) => event.stopPropagation()}
          >
            <div className="staff-home__lesson-head">
              <div className="staff-home__lesson-title-copy">
                <p className="staff-home__section-label">{t('Participantes confirmados')}</p>
                <h2 id="participants-title" className="staff-home__lesson-title">{selectedClass.title}</h2>
                <p className="staff-home__lesson-subtitle">{formatTimeLabel(selectedClass.scheduledStart)}</p>
              </div>
              <button
                type="button"
                onClick={() => setShowParticipants(false)}
                className="app-button app-button--ghost app-button--icon staff-home__lesson-close"
                aria-label={t('Fechar participantes')}
              >
                <X size={16} />
              </button>
            </div>

            <div className="staff-home__confirmed-list">
              <div className="staff-home__confirmed-head">
                <p className="staff-home__section-label">{t('Quem confirmou')}</p>
              </div>

              {participantsLoading ? (
                <div className="staff-home__confirmed-empty">{t('Carregando...')}</div>
              ) : participantsList.length > 0 ? (
                participantsList.map((rsvp) => (
                  <div key={rsvp.id} className="staff-home__confirmed-row">
                    <div className="staff-home__confirmed-avatar" aria-hidden="true">
                      <UserCheck size={16} />
                    </div>
                    <div className="staff-home__confirmed-copy">
                      <p className="staff-home__confirmed-name">{rsvp.userDisplayName}</p>
                      <p className="staff-home__confirmed-meta">{t('Presença futura confirmada')}</p>
                    </div>
                  </div>
                ))
              ) : (
                <div className="staff-home__confirmed-empty">
                  {t('Nenhum aluno confirmou ainda.')}
                </div>
              )}
            </div>
          </section>
        </div>
      ) : null}
    </div>
  );
};

export default CalendarView;
