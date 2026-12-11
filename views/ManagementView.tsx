import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ADULT_BELTS,
  beltLabel,
} from '../beltCatalog';
import { toUiUser } from '../services/firebase/adapters';
import { Building2, ChevronRight, Save, Search, Settings2, ShieldCheck, UserPlus, Users } from 'lucide-react';
import type { FirestoreEntity } from '../services/firebase/data';
import type { AcademyRecord, AttendanceRecord, ClassRecord, UserRecord } from '../services/firebase/models';
import AcademyAttendancePanels from '../components/AcademyAttendancePanels';
import InstructorEditModal from '../components/InstructorEditModal';
import StudentRoster from '../components/StudentRoster';
import { useConfirm } from '../components/ConfirmDialog';
import ScreenHeader from '../components/redesign/ScreenHeader';
import TopBackdrop from '../components/redesign/TopBackdrop';
import { useCountUp } from '../components/redesign/motion';
import { useRedesignShell } from '../components/redesign/ShellContext';
import { FOCUS_PERIOD_OPTIONS, isValidTimeZone, type FocusPeriodPreset } from '../calendarUtils';
import { computeUnitStatistics, describeUnitStatisticsEmpty, formatNumber, type UnitStatBar } from '../unitStatistics';
import { UserRole, type UserVideo } from '../types';
import { t } from '../i18n';
import './redesign/academy.css';

interface ManagementViewProps {
  userRole?: UserRole;
  academy: FirestoreEntity<AcademyRecord>;
  classes: Array<FirestoreEntity<ClassRecord>>;
  academyUsers: Array<FirestoreEntity<UserRecord>>;
  academies?: Array<FirestoreEntity<AcademyRecord>>;
  allUsers?: Array<FirestoreEntity<UserRecord>>;
  rankingAttendances?: Array<FirestoreEntity<AttendanceRecord>>;
  rankingAttendancesError?: string | null;
  studentVideoLibraryById?: Map<string, UserVideo[]>;
  selectedAcademyId?: string;
  onSelectAcademy?: (academyId: string) => void;
  focusSection?: 'master-black' | 'students' | 'overview' | null;
  onFocusSectionHandled?: () => void;
  onUpdateAcademy: (payload: {
    academyId: string;
    name: string;
    timezone: string;
    /** Ausente = nao altera. So o superadmin muda o status da unidade. */
    status?: 'active' | 'inactive' | 'suspended';
    classCheckinWindowMinutes: number;
    masterBlackLimit: number;
  }) => Promise<void>;
  /** Head Coach da unidade (professor responsavel): ganha ajustes da unidade e gestao da equipe. */
  isHeadCoach?: boolean;
  /** Superadmin nomeia/remove o Head Coach da unidade em foco. */
  onSetAcademyHeadCoach?: (payload: { academyId: string; userId: string | null }) => Promise<void>;
  /**
   * Periodo dos numeros da unidade (so o Head Coach ve). Vive no App porque dimensiona a
   * assinatura de presencas no Firestore; sem ele a tela guarda o periodo sozinha.
   */
  focusPeriod?: FocusPeriodPreset;
  onFocusPeriodChange?: (preset: FocusPeriodPreset) => void;
  onCreateAcademy: (payload: {
    name: string;
    slug?: string;
    timezone?: string;
    masterBlackLimit?: number;
  }) => Promise<{ academyId: string }>;
  onCreateUser: (payload: {
    firstName: string;
    lastName: string;
    email: string;
    password: string;
    role: 'professor' | 'superadmin';
    academyId?: string;
    phone?: string;
    belt?: string;
    grade?: number;
    stripes?: number;
    plainPassword?: string;
  }) => Promise<void>;
  onUpdateStudentBeltGrade?: (payload: { userId: string; belt: string; grade: number; stripes?: number; kidsCategory?: string }) => Promise<void>;
  onSetStudentAttendanceBonus?: (payload: { userId: string; attendanceCountBonus: number }) => Promise<void>;
  onAdminUpdateStudentProfile?: (payload: {
    userId: string;
    firstName?: string;
    lastName?: string;
    phone?: string;
    cpf?: string;
    birthDate?: string;
    email?: string;
    isCompetitor?: boolean;
  }) => Promise<void>;
  onAdminUpdateStudentTimeline?: (payload: {
    userId: string;
    trainingStartDate?: string;
    lastGraduationDateOverride?: string;
    lastStripeDateOverride?: string;
  }) => Promise<void>;
  onAdminUpdateStudentPhoto?: (payload: { userId: string; photoFile: File }) => Promise<void>;
  onDeactivateStudent?: (userId: string) => Promise<void>;
  onActivateStudent?: (userId: string) => Promise<void>;
  onAdminSetUserMemberships?: (payload: { userId: string; memberships: string[] }) => Promise<void>;
  onUpdateInstructor?: (payload: {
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

const staffBeltPresets = ADULT_BELTS;

// O campo era texto livre, e valores como "Brasilia" ou "GMT-3" quebram o
// Intl.DateTimeFormat — o que zerava silenciosamente as estatisticas por dia/hora da
// Central. Lista fechada de fusos IANA do Brasil.
// Os 16 fusos IANA do Brasil. Sao os unicos valores aceitos: gravar nome de
// cidade ('Campinas') derruba o registro de presenca no backend com RangeError.
const BRAZIL_TIMEZONE_OPTIONS: Array<{ value: string; label: string }> = [
  { value: 'America/Sao_Paulo', label: 'São Paulo / Brasília (GMT-3)' },
  { value: 'America/Bahia', label: 'Salvador (GMT-3)' },
  { value: 'America/Maceio', label: 'Maceió / Aracaju (GMT-3)' },
  { value: 'America/Recife', label: 'Recife (GMT-3)' },
  { value: 'America/Fortaleza', label: 'Fortaleza (GMT-3)' },
  { value: 'America/Belem', label: 'Belém (GMT-3)' },
  { value: 'America/Santarem', label: 'Santarém (GMT-3)' },
  { value: 'America/Araguaina', label: 'Palmas / Tocantins (GMT-3)' },
  { value: 'America/Campo_Grande', label: 'Campo Grande (GMT-4)' },
  { value: 'America/Cuiaba', label: 'Cuiabá (GMT-4)' },
  { value: 'America/Manaus', label: 'Manaus (GMT-4)' },
  { value: 'America/Porto_Velho', label: 'Porto Velho (GMT-4)' },
  { value: 'America/Boa_Vista', label: 'Boa Vista (GMT-4)' },
  { value: 'America/Rio_Branco', label: 'Rio Branco (GMT-5)' },
  { value: 'America/Eirunepe', label: 'Eirunepé (GMT-5)' },
  { value: 'America/Noronha', label: 'Fernando de Noronha (GMT-2)' },
];

// Cinto de seguranca: se o navegador nao reconhecer algum identificador, ele nao
// chega a ser oferecido. Assim o seletor nunca consegue gravar um fuso invalido.
const TIMEZONE_OPTIONS = BRAZIL_TIMEZONE_OPTIONS.filter((option) => isValidTimeZone(option.value));

// Visual dos formularios: 'classic' na Gestao do superadmin, 'redesign' na Academia do
// professor e do Head Coach (views/redesign/academy.css). Mesmos campos e mesma logica.
type FormLook = 'classic' | 'redesign';

const FORM_CLASSES: Record<FormLook, {
  field: string;
  label: string | undefined;
  input: string;
  select: string;
  hint: string;
  readonly: string;
}> = {
  classic: {
    field: 'app-field',
    label: 'app-field__label',
    input: 'app-input',
    select: 'app-select',
    hint: 'app-field__hint',
    readonly: 'app-input',
  },
  redesign: {
    // .lv-field > span:first-child ja e o rotulo.
    field: 'lv-field',
    label: undefined,
    input: 'lv-input',
    select: 'lv-select',
    hint: 'rd-academy__field-hint',
    readonly: 'rd-academy__readonly',
  },
};

// Mantem o valor ja gravado como opcao para nao trocar o fuso da unidade sem o usuario
// perceber — mesmo quando ele e invalido, sinalizado no rotulo.
function TimezoneSelect({ value, onChange, look = 'classic' }: { value: string; onChange: (next: string) => void; look?: FormLook }) {
  const knownValues = new Set(TIMEZONE_OPTIONS.map((option) => option.value));
  const current = (value ?? '').trim();
  const showCurrentAsExtra = !!current && !knownValues.has(current);

  return (
    <>
      <select value={current} onChange={(event) => onChange(event.target.value)} className={FORM_CLASSES[look].select}>
        {current ? null : <option value="">{t('Selecione um fuso')}</option>}
        {showCurrentAsExtra ? (
          <option value={current}>
            {current} {isValidTimeZone(current) ? t('(atual)') : t('(atual · inválido)')}
          </option>
        ) : null}
        {TIMEZONE_OPTIONS.map((option) => (
          <option key={option.value} value={option.value}>{option.label}</option>
        ))}
      </select>
      {showCurrentAsExtra && !isValidTimeZone(current) ? (
        <span className={look === 'redesign' ? 'rd-academy__field-hint is-danger' : 'app-field__hint app-field__hint--danger'}>
          {t('Fuso inválido: as estatísticas por dia e horário ficam zeradas até corrigir.')}
        </span>
      ) : null}
    </>
  );
}

function FeedbackBlock({ success, error, look = 'classic' }: { success?: string; error?: string; look?: FormLook }) {
  if (look === 'redesign') {
    return (
      <>
        {success ? <div className="lv-alert rd-academy__alert-success" role="status">{success}</div> : null}
        {error ? <div className="lv-alert lv-alert--danger" role="alert">{error}</div> : null}
      </>
    );
  }

  return (
    <>
      {success ? <div className="app-alert app-alert--success">{success}</div> : null}
      {error ? <div className="app-alert app-alert--error">{error}</div> : null}
    </>
  );
}

// Numero que conta ate o valor (como no Inicio), no formato do idioma (1.234).
function CountNumber({ value, suffix = '' }: { value: number; suffix?: string }) {
  const shown = useCountUp(value);
  return (
    <>
      <span aria-hidden="true">{formatNumber(shown)}{suffix}</span>
      <span className="lv-sr-only">{formatNumber(value)}{suffix}</span>
    </>
  );
}

function SectionHead({ title, kicker, extra }: { title: React.ReactNode; kicker?: React.ReactNode; extra?: React.ReactNode }) {
  const heading = (
    <h2 className="lv-section__title rd-academy__section-title">
      {title}
      {extra}
    </h2>
  );

  return (
    <div className="lv-section__head">
      {kicker ? (
        <div>
          <span className="lv-eyebrow rd-academy__kicker">{kicker}</span>
          {heading}
        </div>
      ) : heading}
    </div>
  );
}

// Barras horizontais dos numeros da unidade (dias e horarios): rotulo · barra · valor ·
// "N aulas", com o pico em amarelo.
function UnitBars({ items, peakKey, emptyLabel }: { items: UnitStatBar[]; peakKey?: string | null; emptyLabel: string }) {
  if (items.length === 0) {
    return <p className="rd-academy__empty">{emptyLabel}</p>;
  }

  const max = items.reduce((largest, item) => Math.max(largest, item.attendances), 0);

  return (
    <ul className="rd-academy__bars">
      {items.map((item, index) => {
        const width = item.attendances > 0 && max > 0 ? Math.max(4, Math.round((item.attendances / max) * 100)) : 0;
        return (
          <li key={item.key} className={`rd-academy__bar${peakKey && item.key === peakKey ? ' is-peak' : ''}`}>
            <span className="rd-academy__bar-label">{item.label}</span>
            <span className="rd-academy__bar-track" aria-hidden="true">
              <span style={{ width: `${width}%`, animationDelay: `${index * 50}ms` }} />
            </span>
            <span className="rd-academy__bar-value">{formatNumber(item.attendances)}</span>
            <span className="rd-academy__bar-note">{t('{count} aulas', { count: formatNumber(item.classCount) })}</span>
          </li>
        );
      })}
    </ul>
  );
}

const OCCUPANCY_RING_RADIUS = 17;
const OCCUPANCY_RING_LENGTH = 2 * Math.PI * OCCUPANCY_RING_RADIUS;
const TREND_COLUMN_MAX_HEIGHT = 120;

function roleLabel(role: UserRecord['role']) {
  switch (role) {
    case 'admin':
      return t('Professor');
    case 'professor':
      return t('Instrutor');
    case 'superadmin':
      return t('Superadmin');
    default:
      return t('Aluno');
  }
}

function roleTagLabel(role: UserRecord['role']) {
  switch (role) {
    case 'superadmin':
      return t('Superadmin');
    case 'admin':
    case 'professor':
      return t('Professor');
    default:
      return t('Aluno');
  }
}

function isUnitHeadCoach(
  entry: FirestoreEntity<UserRecord>,
  academy: { headCoachUserId?: string | null } | null | undefined,
) {
  return entry.role === 'professor' && !!academy?.headCoachUserId && academy.headCoachUserId === entry.id;
}

function getInitial(name: string) {
  return name.trim().charAt(0).toUpperCase() || 'A';
}

function staffRankLabel(user: FirestoreEntity<UserRecord>) {
  const gradeValue = Number(user.grade ?? user.stripes ?? 0);
  return `${t('Faixa {belt}', { belt: beltLabel(user.belt) })} · ${t('{degree}º Grau', { degree: gradeValue })}`;
}

const ManagementView: React.FC<ManagementViewProps> = ({
  userRole,
  academy,
  classes,
  academyUsers,
  academies = [],
  allUsers = [],
  rankingAttendances = [],
  rankingAttendancesError = null,
  studentVideoLibraryById = new Map(),
  selectedAcademyId,
  onSelectAcademy,
  focusSection,
  onFocusSectionHandled,
  onUpdateAcademy,
  onCreateAcademy,
  onCreateUser,
  onUpdateStudentBeltGrade,
  onSetStudentAttendanceBonus,
  onAdminUpdateStudentProfile,
  onAdminUpdateStudentTimeline,
  onAdminUpdateStudentPhoto,
  onDeactivateStudent,
  onActivateStudent,
  onAdminSetUserMemberships,
  onUpdateInstructor,
  isHeadCoach = false,
  onSetAcademyHeadCoach,
  focusPeriod,
  onFocusPeriodChange,
}) => {
  const canManage = userRole === UserRole.PROFESSOR || userRole === UserRole.SUPERADMIN;
  const isSuperAdmin = userRole === UserRole.SUPERADMIN;
  // Head Coach: professor responsavel pela unidade. Ajusta a unidade e cuida da equipe dela.
  const actsAsHeadCoach = !isSuperAdmin && isHeadCoach;
  const focusedAcademy = useMemo(() => {
    if (!isSuperAdmin) {
      return academy;
    }

    return academies.find((entry) => entry.id === selectedAcademyId) ?? null;
  }, [academies, academy, isSuperAdmin, selectedAcademyId]);
  const hasManagedAcademy = !isSuperAdmin || focusedAcademy !== null;
  const managedAcademy = focusedAcademy ?? academy;
  const hasAnyAcademy = academies.length > 0;

  const managedUsers = useMemo(() => {
    if (!isSuperAdmin) {
      return academyUsers;
    }

    if (!focusedAcademy) {
      return [];
    }

    return allUsers.filter((entry) => entry.academyId === managedAcademy.id);
  }, [academyUsers, allUsers, focusedAcademy, isSuperAdmin, managedAcademy.id]);

  const activeStudents = managedUsers.filter((entry) => entry.role === 'student' && entry.status === 'active');
  const inactiveStudents = managedUsers.filter((entry) => entry.role === 'student' && entry.status === 'suspended');
  const instructors = managedUsers.filter((entry) => entry.role !== 'student');
  const students = managedUsers.filter((entry) => entry.role === 'student');
  const studentRosterUsers = useMemo(() => (
    students.map((entry) => toUiUser({
      id: entry.id,
      user: entry,
      graduations: [],
      fights: [],
      videoLibrary: studentVideoLibraryById.get(entry.id),
    }))
  ), [studentVideoLibraryById, students]);
  // Ativos na lista principal; inativos (suspended) vao para o filtro/aba "Desativados".
  const activeRosterUsers = useMemo(
    () => studentRosterUsers.filter((entry) => entry.status !== 'suspended'),
    [studentRosterUsers],
  );
  const deactivatedRosterUsers = useMemo(
    () => studentRosterUsers.filter((entry) => entry.status === 'suspended'),
    [studentRosterUsers],
  );
  const activeClasses = classes.filter((entry) => entry.status === 'active').length;
  // So professores ativos da propria unidade podem ser Head Coach (o backend confere o mesmo).
  const headCoachCandidates = managedUsers
    .filter((entry) => entry.role === 'professor' && entry.status === 'active')
    .sort((left, right) => left.displayName.localeCompare(right.displayName, 'pt-BR'));
  const sortedInstructors = useMemo(() => (
    [...instructors].sort((left, right) => {
      const roleOrder: Record<UserRecord['role'], number> = {
        superadmin: 0,
        admin: 1,
        professor: 2,
        student: 3,
      };

      const orderDiff = roleOrder[left.role] - roleOrder[right.role];
      if (orderDiff !== 0) {
        return orderDiff;
      }

      const headCoachDiff = Number(isUnitHeadCoach(right, managedAcademy)) - Number(isUnitHeadCoach(left, managedAcademy));
      if (headCoachDiff !== 0) {
        return headCoachDiff;
      }

      return left.displayName.localeCompare(right.displayName, 'pt-BR');
    })
  ), [instructors, managedAcademy]);
  // Numeros da unidade (so o Head Coach): mesma conta da Central do superadmin, no periodo
  // escolhido nos chips. Sem o periodo vindo do App, a tela guarda o seu.
  const [localStatsPeriod, setLocalStatsPeriod] = useState<FocusPeriodPreset>('3m');
  const statsPeriod = focusPeriod ?? localStatsPeriod;
  const changeStatsPeriod = onFocusPeriodChange ?? setLocalStatsPeriod;
  const unitStatistics = useMemo(() => (
    actsAsHeadCoach
      ? computeUnitStatistics({
        academyId: managedAcademy.id,
        timeZone: managedAcademy.timezone,
        attendances: rankingAttendances,
        classes,
        users: managedUsers,
        period: statsPeriod,
      })
      : null
  ), [actsAsHeadCoach, classes, managedAcademy.id, managedAcademy.timezone, managedUsers, rankingAttendances, statsPeriod]);
  const unitProfessorStatsById = useMemo(
    () => new Map((unitStatistics?.professors ?? []).map((professor) => [professor.id, professor])),
    [unitStatistics],
  );
  const masterBlackSectionRef = useRef<HTMLElement | null>(null);

  const confirm = useConfirm();
  const [academyName, setAcademyName] = useState(managedAcademy.name);
  const [academyTimezone, setAcademyTimezone] = useState(managedAcademy.timezone);
  const [academyStatus, setAcademyStatus] = useState<'active' | 'inactive' | 'suspended'>(managedAcademy.status);
  const [checkinWindow, setCheckinWindow] = useState(managedAcademy.classCheckinWindowMinutes);
  const [masterBlackLimit, setMasterBlackLimit] = useState(managedAcademy.masterBlackLimit ?? 1);
  const [headCoachSelection, setHeadCoachSelection] = useState(managedAcademy.headCoachUserId ?? '');
  const [academyBusy, setAcademyBusy] = useState(false);
  const [academyFeedback, setAcademyFeedback] = useState('');
  const [academyError, setAcademyError] = useState('');

  const [createAcademyBusy, setCreateAcademyBusy] = useState(false);
  const [academyCreateName, setAcademyCreateName] = useState('');
  const [academyCreateSlug, setAcademyCreateSlug] = useState('');
  const [academyCreateTimezone, setAcademyCreateTimezone] = useState('America/Sao_Paulo');
  const [academyCreateMasterBlackLimit, setAcademyCreateMasterBlackLimit] = useState(1);

  const [userBusy, setUserBusy] = useState(false);
  const [userFeedback, setUserFeedback] = useState('');
  const [userError, setUserError] = useState('');
  const [firstName, setFirstName] = useState('');
  const [lastName, setLastName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [role, setRole] = useState<'professor' | 'superadmin'>('professor');
  const [userAcademyId, setUserAcademyId] = useState(selectedAcademyId || managedAcademy.id || '');
  const [phone, setPhone] = useState('');
  const [belt, setBelt] = useState('white');
  const [grade, setGrade] = useState(0);

  const [peopleSearch, setPeopleSearch] = useState('');
  const [managementSection, setManagementSection] = useState<'overview' | 'students'>('overview');
  const [editingInstructor, setEditingInstructor] = useState<FirestoreEntity<UserRecord> | null>(null);
  // Academia do Head Coach: a edicao abre no topo (com o voltar a vista) e, ao fechar, a tela
  // volta para onde a lista da equipe estava.
  const editReturnScrollRef = useRef<number | null>(null);

  useEffect(() => {
    if (isSuperAdmin || typeof window === 'undefined') {
      return undefined;
    }

    if (editingInstructor) {
      window.scrollTo(0, 0);
      return undefined;
    }

    const returnTo = editReturnScrollRef.current;
    if (returnTo === null) {
      return undefined;
    }

    editReturnScrollRef.current = null;
    const frame = window.requestAnimationFrame(() => window.scrollTo(0, returnTo));
    return () => window.cancelAnimationFrame(frame);
  }, [editingInstructor, isSuperAdmin]);

  useEffect(() => {
    setAcademyName(managedAcademy.name);
    setAcademyTimezone(managedAcademy.timezone);
    setAcademyStatus(managedAcademy.status);
    setCheckinWindow(managedAcademy.classCheckinWindowMinutes);
    setMasterBlackLimit(managedAcademy.masterBlackLimit ?? 1);
    setHeadCoachSelection(managedAcademy.headCoachUserId ?? '');
  }, [managedAcademy]);

  useEffect(() => {
    setPeopleSearch('');
  }, [managedAcademy.id]);

  useEffect(() => {
    if (!isSuperAdmin) {
      return;
    }

    setUserAcademyId((current) => {
      if (role === 'superadmin') {
        return '';
      }

      if (current && academies.some((entry) => entry.id === current)) {
        return current;
      }

      if (selectedAcademyId && academies.some((entry) => entry.id === selectedAcademyId)) {
        return selectedAcademyId;
      }

      return academies[0]?.id ?? '';
    });
  }, [academies, isSuperAdmin, managedAcademy.id, role, selectedAcademyId]);

  useEffect(() => {
    if (focusSection !== 'students' && focusSection !== 'overview') {
      return;
    }

    setManagementSection(focusSection);
    onFocusSectionHandled?.();
  }, [focusSection, onFocusSectionHandled]);

  useEffect(() => {
    if (focusSection !== 'master-black') {
      return;
    }

    const frame = window.requestAnimationFrame(() => {
      masterBlackSectionRef.current?.scrollIntoView({
        behavior: 'smooth',
        block: 'start',
      });
      onFocusSectionHandled?.();
    });

    return () => {
      window.cancelAnimationFrame(frame);
    };
  }, [focusSection, managedAcademy.id, onFocusSectionHandled]);

  async function handleSaveAcademy(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();

    if (!hasManagedAcademy) {
      setAcademyError(t('Selecione uma unidade para editar as configurações.'));
      setAcademyFeedback('');
      return;
    }

    if (academyStatus === 'suspended' && managedAcademy.status !== 'suspended') {
      if (!(await confirm({
        title: t('Suspender academia'),
        message: t('Tem certeza que deseja SUSPENDER esta academia? Os alunos serão impedidos de acessar o sistema.'),
        confirmLabel: t('Suspender'),
        tone: 'danger',
      }))) {
        return;
      }
    } else if (academyStatus === 'inactive' && managedAcademy.status === 'active') {
      if (!(await confirm({
        title: t('Inativar academia'),
        message: t('Tem certeza que deseja inativar esta academia?'),
        confirmLabel: t('Inativar'),
        tone: 'danger',
      }))) {
        return;
      }
    }

    setAcademyBusy(true);
    setAcademyFeedback('');
    setAcademyError('');

    try {
      await onUpdateAcademy({
        academyId: managedAcademy.id,
        name: academyName,
        timezone: academyTimezone,
        ...(isSuperAdmin ? { status: academyStatus } : {}),
        classCheckinWindowMinutes: checkinWindow,
        masterBlackLimit,
      });
      const nextHeadCoachId = headCoachSelection || null;
      if (isSuperAdmin && onSetAcademyHeadCoach && nextHeadCoachId !== (managedAcademy.headCoachUserId ?? null)) {
        await onSetAcademyHeadCoach({ academyId: managedAcademy.id, userId: nextHeadCoachId });
      }
      setAcademyFeedback(t('Academia atualizada com sucesso.'));
    } catch (submitError) {
      setAcademyError(submitError instanceof Error ? submitError.message : t('Não foi possível salvar a academia.'));
    } finally {
      setAcademyBusy(false);
    }
  }

  async function handleCreateAcademy(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setCreateAcademyBusy(true);
    setAcademyFeedback('');
    setAcademyError('');

    try {
      const createdAcademy = await onCreateAcademy({
        name: academyCreateName,
        slug: academyCreateSlug || undefined,
        timezone: academyCreateTimezone || undefined,
        masterBlackLimit: academyCreateMasterBlackLimit,
      });
      onSelectAcademy?.(createdAcademy.academyId);
      setAcademyCreateName('');
      setAcademyCreateSlug('');
      setAcademyCreateTimezone('America/Sao_Paulo');
      setAcademyCreateMasterBlackLimit(1);
      setAcademyFeedback(t('Nova academia criada com sucesso.'));
    } catch (submitError) {
      setAcademyError(submitError instanceof Error ? submitError.message : t('Não foi possível criar a academia.'));
    } finally {
      setCreateAcademyBusy(false);
    }
  }

  async function handleCreateUser(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();

    const requiresExistingAcademy = isSuperAdmin && role !== 'superadmin';
    // O Head Coach so cadastra professores, sempre na propria unidade (o backend forca o mesmo).
    const requestedRole = isSuperAdmin ? role : 'professor';
    const academyExists = academies.some((entry) => entry.id === userAcademyId);

    if (requiresExistingAcademy && !academyExists) {
      setUserError(t('Selecione uma unidade existente para este acesso.'));
      setUserFeedback('');
      return;
    }

    setUserBusy(true);
    setUserFeedback('');
    setUserError('');

    try {
      await onCreateUser({
        firstName,
        lastName,
        email,
        password,
        role: requestedRole,
        academyId: isSuperAdmin
          ? (role === 'superadmin' ? undefined : userAcademyId)
          : undefined,
        phone: phone || undefined,
        belt,
        grade,
        plainPassword: password || undefined,
      });
      setFirstName('');
      setLastName('');
      setEmail('');
      setPassword('');
      setRole('professor');
      setUserAcademyId(selectedAcademyId && academies.some((entry) => entry.id === selectedAcademyId)
        ? selectedAcademyId
        : (academies[0]?.id ?? ''));
      setPhone('');
      setBelt(staffBeltPresets[0]);
      setGrade(0);
      setUserFeedback(isSuperAdmin ? t('Acesso criado com sucesso.') : t('Professor cadastrado com sucesso.'));
    } catch (submitError) {
      setUserError(submitError instanceof Error ? submitError.message : t('Não foi possível criar o acesso.'));
    } finally {
      setUserBusy(false);
    }
  }

  const isEmptyNetwork = isSuperAdmin && !hasAnyAcademy;
  const isAwaitingAcademyFocus = isSuperAdmin && hasAnyAcademy && !hasManagedAcademy;
  const networkLeaders = allUsers.filter((entry) => entry.role !== 'student').length;
  const networkStudents = allUsers.filter((entry) => entry.role === 'student').length;
  const focusLabel = isEmptyNetwork
    ? t('Rede LEVEL')
    : isAwaitingAcademyFocus
      ? t('Selecione uma unidade')
      : managedAcademy.name;
  const focusDescription = isEmptyNetwork
    ? t('Crie a primeira unidade da LEVEL para liberar a operação da rede.')
    : isAwaitingAcademyFocus
      ? t('Escolha uma unidade para editar configurações, acompanhar alunos e ajustar regras locais.')
      : actsAsHeadCoach
        ? t('Você é o Head Coach desta unidade: acompanhe os números, ajuste a unidade e cuide da equipe de professores.')
        : t('Ajuste operação, equipe e regras da unidade em foco.');
  const filteredInstructors = useMemo(() => {
    const query = peopleSearch.trim().toLocaleLowerCase('pt-BR');
    if (!query) {
      return sortedInstructors;
    }

    return sortedInstructors.filter((entry) => {
      const searchIndex = [
        entry.displayName,
        roleTagLabel(entry.role),
        beltLabel(entry.belt),
        `${entry.grade ?? entry.stripes ?? 0}`,
      ]
        .join(' ')
        .toLocaleLowerCase('pt-BR');

      return searchIndex.includes(query);
    });
  }, [peopleSearch, sortedInstructors]);

  const sectionTabs = (
    <div className="app-segment app-segment--block" role="tablist" aria-label={t('Seções da academia')}>
      <button
        type="button"
        role="tab"
        aria-selected={managementSection === 'overview'}
        onClick={() => setManagementSection('overview')}
        className={`app-segment__button ${managementSection === 'overview' ? 'is-active' : ''}`}
      >
        {t('Visão geral')}
      </button>
      <button
        type="button"
        role="tab"
        aria-selected={managementSection === 'students'}
        onClick={() => setManagementSection('students')}
        className={`app-segment__button ${managementSection === 'students' ? 'is-active' : ''}`}
      >
        {t('Alunos')}
      </button>
    </div>
  );

  // Superadmin: formularios no visual classico da Gestao. Professor/Head Coach: visual novo.
  const formLook: FormLook = isSuperAdmin ? 'classic' : 'redesign';
  const formClasses = FORM_CLASSES[formLook];

  const renderAcademySettingsForm = () => {
    const kicker = t('Configurações');
    const title = isSuperAdmin ? t('Ajustes da academia') : t('Ajustes da unidade');
    const feedback = <FeedbackBlock look={formLook} success={academyFeedback} error={academyError} />;
    const fields = (
      <>
        <label className={formClasses.field}>
          <span className={formClasses.label}>{t('Nome')}</span>
          <input value={academyName} onChange={(event) => setAcademyName(event.target.value)} className={formClasses.input} />
        </label>
        <label className={formClasses.field}>
          <span className={formClasses.label}>{t('Timezone')}</span>
          <TimezoneSelect look={formLook} value={academyTimezone} onChange={setAcademyTimezone} />
        </label>
        {isSuperAdmin ? (
          <label className={formClasses.field}>
            <span className={formClasses.label}>{t('Status')}</span>
            <select value={academyStatus} onChange={(event) => setAcademyStatus(event.target.value as 'active' | 'inactive' | 'suspended')} className={formClasses.select}>
              <option value="active">{t('Ativa')}</option>
              <option value="inactive">{t('Inativa')}</option>
              <option value="suspended">{t('Suspensa')}</option>
            </select>
          </label>
        ) : null}
        <label className={formClasses.field}>
          <span className={formClasses.label}>{t('Janela de check-in (min)')}</span>
          <input type="number" min={1} value={checkinWindow} onChange={(event) => setCheckinWindow(Number(event.target.value))} className={formClasses.input} />
        </label>
        <label className={formClasses.field}>
          <span className={formClasses.label}>{t('Limite de master black')}</span>
          <input type="number" min={0} value={masterBlackLimit} onChange={(event) => setMasterBlackLimit(Number(event.target.value))} className={formClasses.input} />
        </label>
        {isSuperAdmin && onSetAcademyHeadCoach ? (
          <label className={formClasses.field}>
            <span className={formClasses.label}>{t('Head Coach da unidade')}</span>
            <select value={headCoachSelection} onChange={(event) => setHeadCoachSelection(event.target.value)} className={formClasses.select}>
              <option value="">{t('Nenhum')}</option>
              {headCoachSelection && !headCoachCandidates.some((entry) => entry.id === headCoachSelection) ? (
                <option value={headCoachSelection}>{t('Head Coach atual (não é mais professor desta unidade)')}</option>
              ) : null}
              {headCoachCandidates.map((entry) => (
                <option key={entry.id} value={entry.id}>{entry.displayName}</option>
              ))}
            </select>
            <span className={formClasses.hint}>
              {t('O responsável pela unidade: vê as pendências de todos os professores, os números da unidade na aba Academia e cuida da equipe. Só um por unidade.')}
            </span>
          </label>
        ) : null}
      </>
    );
    const submitLabel = academyBusy ? t('Salvando...') : (isSuperAdmin ? t('Salvar academia') : t('Salvar unidade'));

    if (formLook === 'redesign') {
      return (
        <section className="lv-section rd-academy__section">
          <SectionHead kicker={kicker} title={title} />
          <form onSubmit={handleSaveAcademy} className="lv-card rd-academy__form">
            {feedback}
            <div className="rd-academy__fields">{fields}</div>
            <button type="submit" disabled={academyBusy} className="lv-btn lv-btn--primary rd-academy__submit">
              <Save size={18} aria-hidden="true" />
              {submitLabel}
            </button>
          </form>
        </section>
      );
    }

    return (
      <form onSubmit={handleSaveAcademy} className="app-panel app-panel-pad">
        <div className="flex items-center gap-3">
          <div className="app-icon-shell">
            <Settings2 size={18} />
          </div>
          <div>
            <p className="app-section-label">{kicker}</p>
            <h2 className="text-xl font-bold">{title}</h2>
          </div>
        </div>

        <div className="mt-6 space-y-4">
          {feedback}
        </div>

        <div className="mt-6 app-grid-2">
          {fields}
        </div>

        <button type="submit" disabled={academyBusy} className="app-button app-button--gold mt-6">
          <Save size={16} />
          {submitLabel}
        </button>
      </form>
    );
  };

  const renderCreateUserForm = () => {
    const kicker = isSuperAdmin ? t('Acessos') : t('Equipe');
    const title = isSuperAdmin ? t('Criar usuário') : t('Cadastrar professor');
    const feedback = <FeedbackBlock look={formLook} success={userFeedback} error={userError} />;
    const fields = (
      <>
        <label className={formClasses.field}>
          <span className={formClasses.label}>{t('Nome')}</span>
          <input value={firstName} onChange={(event) => setFirstName(event.target.value)} className={formClasses.input} required />
        </label>
        <label className={formClasses.field}>
          <span className={formClasses.label}>{t('Sobrenome')}</span>
          <input value={lastName} onChange={(event) => setLastName(event.target.value)} className={formClasses.input} required />
        </label>
        <label className={formClasses.field}>
          <span className={formClasses.label}>{t('E-mail')}</span>
          <input type="email" value={email} onChange={(event) => setEmail(event.target.value)} className={formClasses.input} required />
        </label>
        <label className={formClasses.field}>
          <span className={formClasses.label}>{t('Senha temporária')}</span>
          <input type="password" value={password} onChange={(event) => setPassword(event.target.value)} className={formClasses.input} required />
        </label>
        {isSuperAdmin ? (
          <label className={formClasses.field}>
            <span className={formClasses.label}>{t('Perfil')}</span>
            <select value={role} onChange={(event) => setRole(event.target.value as 'professor' | 'superadmin')} className={formClasses.select}>
              <option value="professor">{t('Professor')}</option>
              <option value="superadmin">{t('Superadmin')}</option>
            </select>
          </label>
        ) : null}
        {isSuperAdmin ? (
          <label className={formClasses.field}>
            <span className={formClasses.label}>{t('Unidade do acesso')}</span>
            <select
              value={role === 'superadmin' ? '' : userAcademyId}
              onChange={(event) => setUserAcademyId(event.target.value)}
              className={formClasses.select}
              disabled={role === 'superadmin'}
              required={role !== 'superadmin'}
            >
              <option value="">{role === 'superadmin' ? t('Acesso global do superadmin') : t('Selecione uma unidade')}</option>
              {academies.map((entry) => (
                <option key={entry.id} value={entry.id}>{entry.name}</option>
              ))}
            </select>
            <span className={formClasses.hint}>
              {t('Professores e alunos ficam vinculados a uma única unidade existente. Para master black, use Professor com faixa preta. Apenas superadmin acessa toda a rede.')}
            </span>
          </label>
        ) : (
          <div className={formClasses.field}>
            <span className={formClasses.label}>{t('Unidade do acesso')}</span>
            <p className={formClasses.readonly} aria-readonly="true">{managedAcademy.name}</p>
            <span className={formClasses.hint}>
              {t('O novo professor fica vinculado à sua unidade.')}
            </span>
          </div>
        )}
        <label className={formClasses.field}>
          <span className={formClasses.label}>{t('Telefone')}</span>
          <input value={phone} onChange={(event) => setPhone(event.target.value)} className={formClasses.input} />
        </label>
        <label className={formClasses.field}>
          <span className={formClasses.label}>{t('Faixa')}</span>
          <select value={belt} onChange={(event) => setBelt(event.target.value)} className={formClasses.select}>
            {staffBeltPresets.map((entry) => <option key={entry} value={entry}>{beltLabel(entry)}</option>)}
          </select>
        </label>
        <label className={formClasses.field}>
          <span className={formClasses.label}>{t('Grau')}</span>
          <input type="number" min={0} value={grade} onChange={(event) => setGrade(Number(event.target.value))} className={formClasses.input} />
        </label>
      </>
    );
    const blockedByEmptyNetwork = isSuperAdmin && !hasAnyAcademy && role !== 'superadmin';
    const submitLabel = userBusy ? t('Criando...') : (isSuperAdmin ? t('Criar acesso') : t('Cadastrar professor'));

    if (formLook === 'redesign') {
      return (
        <section className="lv-section rd-academy__section">
          <SectionHead kicker={kicker} title={title} />
          <form onSubmit={handleCreateUser} className="lv-card rd-academy__form">
            {feedback}
            <div className="rd-academy__fields">{fields}</div>
            <button type="submit" disabled={userBusy} className="lv-btn lv-btn--primary rd-academy__submit">
              <UserPlus size={18} aria-hidden="true" />
              {submitLabel}
            </button>
          </form>
        </section>
      );
    }

    return (
      <form onSubmit={handleCreateUser} className="app-panel app-panel-pad">
        <div className="flex items-center gap-3">
          <div className="app-icon-shell">
            <UserPlus size={18} />
          </div>
          <div>
            <p className="app-section-label">{kicker}</p>
            <h2 className="text-xl font-bold">{title}</h2>
          </div>
        </div>

        <div className="mt-6 space-y-4">
          {feedback}
        </div>

        <div className="mt-6 app-grid-2">
          {fields}
        </div>

        {blockedByEmptyNetwork ? (
          <div className="app-empty mt-6">{t('Crie a primeira unidade antes de cadastrar acessos vinculados a unidades.')}</div>
        ) : null}

        <button type="submit" disabled={userBusy || blockedByEmptyNetwork} className="app-button app-button--gold mt-6">
          <UserPlus size={16} />
          {submitLabel}
        </button>
      </form>
    );
  };

  // ---- Academia do professor e do Head Coach (visual novo: views/redesign/academy.css) ----
  const shell = useRedesignShell();
  const tilesRef = useRef<HTMLDivElement | null>(null);
  const tabsRef = useRef<HTMLDivElement | null>(null);
  const unitEmptyLabel = describeUnitStatisticsEmpty(unitStatistics, rankingAttendancesError);

  const renderUnitNumbers = () => {
    if (!unitStatistics) {
      return null;
    }

    // Sem aula com limite de vagas no periodo a ocupacao nao e medida: "—", nao "0%".
    const occupancyMeasured = unitStatistics.occupancyClassCount > 0;
    const occupancyFill = occupancyMeasured
      ? (Math.min(100, Math.max(0, unitStatistics.occupancyRate)) / 100) * OCCUPANCY_RING_LENGTH
      : 0;

    return (
      <section className="lv-card lv-glass-hero rd-academy__numbers" aria-label={t('Números da unidade')}>
        <span className="lv-glass-hero__sheen" aria-hidden="true" />
        <p className="rd-academy__cap">
          {t('Números da unidade')} · {unitStatistics.periodLabel}
          {unitStatistics.usesClassCounterFallback ? ` · ${t('via contador da aula')}` : ''}
        </p>

        <div className="lv-chip-row rd-academy__periods" role="group" aria-label={t('Periodo das estatisticas')}>
          {FOCUS_PERIOD_OPTIONS.map((option) => (
            <button
              key={option.value}
              type="button"
              aria-pressed={statsPeriod === option.value}
              onClick={() => changeStatsPeriod(option.value)}
              className={`lv-chip-btn rd-academy__period${statsPeriod === option.value ? ' is-active' : ''}`}
            >
              {t(option.label)}
            </button>
          ))}
        </div>

        {unitStatistics.timeZoneWarning ? (
          <p className="rd-academy__warning" role="alert">{unitStatistics.timeZoneWarning}</p>
        ) : null}

        <div className="rd-academy__kpis">
          <div className="rd-academy__kpi">
            <div className="rd-academy__kpi-copy">
              <span className="rd-academy__kpi-value"><CountNumber value={unitStatistics.totalAttendances} /></span>
              <span className="rd-academy__kpi-label">{t('Presenças')}</span>
            </div>
          </div>

          <div className="rd-academy__kpi">
            <div className="rd-academy__kpi-copy">
              <span className="rd-academy__kpi-value"><CountNumber value={unitStatistics.finishedClassCount} /></span>
              <span className="rd-academy__kpi-label">{t('Aulas realizadas')}</span>
            </div>
          </div>

          <div className="rd-academy__kpi">
            <div className="rd-academy__kpi-copy">
              <span className="rd-academy__kpi-value"><CountNumber value={unitStatistics.avgPerClass} /></span>
              <span className="rd-academy__kpi-label">{t('Média/aula')}</span>
            </div>
          </div>

          <div className="rd-academy__kpi">
            <svg className="rd-academy__ring" viewBox="0 0 40 40" aria-hidden="true">
              <circle className="rd-academy__ring-track" cx="20" cy="20" r={OCCUPANCY_RING_RADIUS} />
              {occupancyFill > 0 ? (
                <circle
                  className="rd-academy__ring-fill"
                  cx="20"
                  cy="20"
                  r={OCCUPANCY_RING_RADIUS}
                  strokeDasharray={`${occupancyFill.toFixed(1)} ${OCCUPANCY_RING_LENGTH.toFixed(1)}`}
                />
              ) : null}
            </svg>
            <div className="rd-academy__kpi-copy">
              <span className="rd-academy__kpi-value">
                {occupancyMeasured ? <CountNumber value={unitStatistics.occupancyRate} suffix="%" /> : '—'}
              </span>
              <span className="rd-academy__kpi-label">{t('Ocupação média')}</span>
            </div>
          </div>
        </div>

        {unitStatistics.totalAttendances === 0 ? (
          <p className="rd-academy__note">{unitEmptyLabel}</p>
        ) : null}
      </section>
    );
  };

  const renderUnitRhythm = () => {
    if (!unitStatistics) {
      return null;
    }

    return (
      <div className="rd-academy__pair">
        <section className="lv-section rd-academy__section">
          <SectionHead
            title={t('Dias mais frequentados')}
            extra={unitStatistics.peakWeekday ? (
              <span className="lv-chip rd-academy__peak">{t('pico {label}', { label: unitStatistics.peakWeekday.label })}</span>
            ) : null}
          />
          <div className="lv-card rd-academy__chart">
            <UnitBars
              items={unitStatistics.byWeekday}
              peakKey={unitStatistics.peakWeekday?.key}
              emptyLabel={unitEmptyLabel}
            />
          </div>
        </section>

        <section className="lv-section rd-academy__section">
          <SectionHead
            title={t('Horários de pico')}
            extra={unitStatistics.peakHour ? (
              <span className="lv-chip rd-academy__peak">{unitStatistics.peakHour.label}</span>
            ) : null}
          />
          <div className="lv-card rd-academy__chart">
            <UnitBars
              items={unitStatistics.byHour.slice(0, 6)}
              peakKey={unitStatistics.peakHour?.key}
              emptyLabel={unitEmptyLabel}
            />
          </div>
        </section>
      </div>
    );
  };

  const renderUnitProfile = () => {
    if (!unitStatistics) {
      return null;
    }

    const visibleBelts = unitStatistics.belts.filter((belt) => belt.total > 0);
    const trend = unitStatistics.monthlyTrend;
    const trendMax = trend.reduce((largest, bucket) => Math.max(largest, bucket.attendances), 0);
    const trendSummary = trend
      .map((bucket) => `${bucket.label}: ${formatNumber(bucket.attendances)}`)
      .join(', ');

    return (
      <div className="rd-academy__pair">
        <section className="lv-section rd-academy__section">
          <SectionHead title={t('Faixas dos alunos ativos')} />
          <div className="lv-card rd-academy__belts">
            {visibleBelts.length > 0 ? (
              <>
                <div className="rd-academy__belt-strip" aria-hidden="true">
                  {visibleBelts.map((belt) => (
                    <span key={belt.key} style={{ flexGrow: belt.total, background: belt.color }} />
                  ))}
                </div>
                <ul className="rd-academy__belt-legend">
                  {visibleBelts.map((belt) => (
                    <li key={belt.key} className="rd-academy__belt">
                      <span className="rd-academy__belt-swatch" style={{ background: belt.color }} aria-hidden="true" />
                      <span className="rd-academy__belt-name">{belt.label}</span>
                      <strong>{formatNumber(belt.total)}</strong>
                      <span className="rd-academy__belt-share">{belt.share}%</span>
                    </li>
                  ))}
                </ul>
              </>
            ) : (
              <p className="rd-academy__empty">{t('Nenhum aluno ativo nesta unidade.')}</p>
            )}
          </div>
        </section>

        <section className="lv-section rd-academy__section">
          <SectionHead title={t('Tendência mensal')} />
          <div className="lv-card rd-academy__chart">
            {trend.length > 0 ? (
              <div
                className="rd-academy__columns"
                style={{ '--count': trend.length } as React.CSSProperties}
                role="img"
                aria-label={`${t('Tendência mensal')}: ${trendSummary}`}
              >
                {trend.map((bucket, index) => {
                  const height = trendMax > 0
                    ? Math.max(4, Math.round((bucket.attendances / trendMax) * TREND_COLUMN_MAX_HEIGHT))
                    : 4;
                  const [month, year] = bucket.label.split('/');
                  return (
                    <div
                      key={bucket.key}
                      className={`rd-academy__column${index === trend.length - 1 ? ' is-current' : ''}`}
                      aria-hidden="true"
                    >
                      <span className="rd-academy__column-value">{formatNumber(bucket.attendances)}</span>
                      <span
                        className="rd-academy__column-bar"
                        style={{ '--h': `${height}px`, animationDelay: `${120 + index * 60}ms` } as React.CSSProperties}
                      />
                      <span className="rd-academy__column-label">
                        {month}
                        {year ? <small>{year}</small> : null}
                      </span>
                    </div>
                  );
                })}
              </div>
            ) : (
              <p className="rd-academy__empty">{unitEmptyLabel}</p>
            )}
          </div>
        </section>
      </div>
    );
  };

  const renderUnitTiles = () => (
    <div ref={tilesRef} className="rd-academy__tiles">
      <article className="lv-card rd-academy__tile">
        <span className="rd-academy__tile-value"><CountNumber value={sortedInstructors.length} /></span>
        <span className="rd-academy__tile-label">{t('Instrutores')}</span>
      </article>
      <article className="lv-card rd-academy__tile">
        <span className="rd-academy__tile-value"><CountNumber value={activeStudents.length} /></span>
        <span className="rd-academy__tile-label">{t('Alunos ativos')}</span>
      </article>
      <article className="lv-card rd-academy__tile">
        <span className="rd-academy__tile-value"><CountNumber value={inactiveStudents.length} /></span>
        <span className="rd-academy__tile-label">{t('Alunos inativos')}</span>
      </article>
      <article className="lv-card rd-academy__tile">
        <span className="rd-academy__tile-value"><CountNumber value={activeClasses} /></span>
        <span className="rd-academy__tile-label">{t('Aulas ativas')}</span>
      </article>
    </div>
  );

  const renderInstructorTeam = () => (
    <section className="lv-section rd-academy__section">
      <SectionHead title={t('Equipe de instrutores')} />
      {unitStatistics ? (
        <p className="rd-academy__hint">
          {t('Aulas e presenças de cada professor · {period}', { period: unitStatistics.periodLabel })}
        </p>
      ) : null}

      <label className="lv-search rd-academy__search">
        <Search size={18} aria-hidden="true" />
        <input
          type="search"
          value={peopleSearch}
          onChange={(event) => setPeopleSearch(event.target.value)}
          placeholder={t('Buscar pessoas')}
          aria-label={t('Buscar pessoas da academia')}
        />
      </label>

      <div className="lv-list rd-academy__people">
        {filteredInstructors.length > 0 ? (
          filteredInstructors.map((entry) => {
            // O Head Coach edita os professores da propria unidade (nunca superadmins).
            const editable = actsAsHeadCoach && entry.role === 'professor' && Boolean(onUpdateInstructor);
            const isEntryHeadCoach = isUnitHeadCoach(entry, managedAcademy);
            const professorStat = unitProfessorStatsById.get(entry.id);
            const content = (
              <>
                <span className="rd-academy__avatar is-ink" aria-hidden="true">{getInitial(entry.displayName)}</span>
                <span className="rd-academy__person-copy">
                  <span className="rd-academy__person-name">{entry.displayName}</span>
                  <span className="rd-academy__person-line">{staffRankLabel(entry)}</span>
                  {unitStatistics ? (
                    <span className="rd-academy__person-stats">
                      {professorStat
                        ? t('{classes} aulas · {attendances} pres.', {
                          classes: formatNumber(professorStat.classCount),
                          attendances: formatNumber(professorStat.totalAttendances),
                        })
                        : t('Nenhuma aula no período')}
                    </span>
                  ) : null}
                </span>
                <span className={`lv-chip rd-academy__role${isEntryHeadCoach ? ' is-head-coach' : ''}`}>
                  {isEntryHeadCoach ? t('Head Coach') : roleTagLabel(entry.role)}
                </span>
                {editable ? <ChevronRight size={18} className="rd-academy__chevron" aria-hidden="true" /> : null}
              </>
            );

            return editable ? (
              <button
                key={entry.id}
                type="button"
                className="rd-academy__person"
                aria-label={t('Editar {name}', { name: entry.displayName })}
                onClick={() => {
                  editReturnScrollRef.current = window.scrollY;
                  setEditingInstructor(entry);
                }}
              >
                {content}
              </button>
            ) : (
              <div key={entry.id} className="rd-academy__person">
                {content}
              </div>
            );
          })
        ) : (
          <p className="rd-academy__empty">
            {sortedInstructors.length > 0
              ? t('Nenhuma pessoa encontrada para essa busca.')
              : t('Nenhum instrutor vinculado a esta academia ainda.')}
          </p>
        )}
      </div>
    </section>
  );

  if (editingInstructor && onUpdateInstructor) {
    return (
      <InstructorEditModal
        instructor={editingInstructor}
        look={isSuperAdmin ? 'classic' : 'redesign'}
        onClose={() => setEditingInstructor(null)}
        onSave={async (payload) => {
          await onUpdateInstructor(payload);
          setEditingInstructor(null);
        }}
      />
    );
  }

  if (!isSuperAdmin) {
    const showingStudents = managementSection === 'students';
    const unitLabel = shell.unitLabel || managedAcademy.name;
    const eyebrow = [unitLabel, actsAsHeadCoach ? t('Head Coach') : t('Professor')].filter(Boolean).join(' · ');

    return (
      <div className="lv-screen rd-academy has-top-backdrop">
        {/* O amarelo termina nos 4 cartoes; na aba Alunos, nas abas. */}
        <TopBackdrop
          key={showingStudents || !hasManagedAcademy ? 'tabs' : 'tiles'}
          anchorRef={showingStudents || !hasManagedAcademy ? tabsRef : tilesRef}
        />
        <ScreenHeader eyebrow={eyebrow} title={t('Academia')} subtitle={focusDescription} />

        <div className="rd-academy__body">
          <div ref={tabsRef} className="lv-segmented rd-academy__tabs" role="tablist" aria-label={t('Seções da academia')}>
            <button
              type="button"
              role="tab"
              aria-selected={managementSection === 'overview'}
              onClick={() => setManagementSection('overview')}
              className={managementSection === 'overview' ? 'is-active' : undefined}
            >
              {t('Visão geral')}
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={managementSection === 'students'}
              onClick={() => setManagementSection('students')}
              className={managementSection === 'students' ? 'is-active' : undefined}
            >
              {t('Alunos')}
            </button>
          </div>

          {showingStudents ? (
            <StudentRoster
              students={activeRosterUsers}
              deactivatedStudents={deactivatedRosterUsers}
              onDeactivateStudent={onDeactivateStudent}
              onActivateStudent={onActivateStudent}
              progressionRules={managedAcademy.progressionRules}
              rankingAttendances={rankingAttendances}
              classes={classes}
              academyName={managedAcademy.name}
              kicker={t('Alunos da academia')}
              title={t('Todos os alunos da sua unidade com filtros e leitura rápida.')}
              description={t('Pesquise por nome, filtre por faixa e grau e abra o detalhe completo de cada aluno.')}
              emptyResultsMessage={students.length === 0 ? t('Nenhum aluno cadastrado nesta academia.') : t('Nenhum aluno encontrado com os filtros atuais.')}
              onUpdateStudentBeltGrade={onUpdateStudentBeltGrade}
              onSetStudentAttendanceBonus={onSetStudentAttendanceBonus}
              onAdminUpdateStudentProfile={onAdminUpdateStudentProfile}
              onAdminUpdateStudentTimeline={onAdminUpdateStudentTimeline}
              onAdminUpdateStudentPhoto={onAdminUpdateStudentPhoto}
              academies={academies.map((entry) => ({ id: entry.id, name: entry.name }))}
              viewerRole="professor"
            />
          ) : hasManagedAcademy ? (
            <>
              {renderUnitNumbers()}
              {renderUnitTiles()}
              {renderUnitRhythm()}
              {renderInstructorTeam()}
              {renderUnitProfile()}

              <AcademyAttendancePanels
                look="redesign"
                students={students}
                attendances={rankingAttendances}
                attendancesError={rankingAttendancesError}
                classes={classes}
                academyId={managedAcademy.id}
                timeZone={managedAcademy.timezone}
                progressionRules={managedAcademy.progressionRules}
              />

              {actsAsHeadCoach ? (
                <div className="rd-academy__pair">
                  {renderAcademySettingsForm()}
                  {renderCreateUserForm()}
                </div>
              ) : null}
            </>
          ) : (
            <div className="lv-card">
              <p className="rd-academy__empty">
                {t('Selecione uma unidade para visualizar equipe e operação local.')}
              </p>
            </div>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="view-shell">
      <section className="app-panel app-panel-pad">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <p className="app-section-label">{isSuperAdmin ? t('Gestão da rede') : t('Academia em foco')}</p>
            <h2 className="mt-2 text-xl font-bold">{focusLabel}</h2>
            <p className="mt-2 text-sm text-[color:var(--text-muted)]">{focusDescription}</p>
          </div>

          {isSuperAdmin && onSelectAcademy ? (
            <label className="app-field min-w-[18rem]">
              <span className="app-field__label">{t('Unidade selecionada')}</span>
              <select
                value={selectedAcademyId ?? ''}
                onChange={(event) => onSelectAcademy(event.target.value)}
                className="app-select"
              >
                <option value="">{hasAnyAcademy ? t('Nenhuma unidade selecionada') : t('Nenhuma unidade criada')}</option>
                {academies.map((entry) => (
                  <option key={entry.id} value={entry.id}>{entry.name}</option>
                ))}
              </select>
            </label>
          ) : null}
        </div>

        <div className="mt-6">
          {sectionTabs}
        </div>
      </section>

      {managementSection === 'students' ? (
        hasManagedAcademy ? (
          <StudentRoster
            students={activeRosterUsers}
            deactivatedStudents={deactivatedRosterUsers}
            onDeactivateStudent={onDeactivateStudent}
            onActivateStudent={onActivateStudent}
            progressionRules={managedAcademy.progressionRules}
            rankingAttendances={rankingAttendances}
            classes={classes}
            academyName={managedAcademy.name}
            kicker={t('Alunos da academia')}
            title={t('Todos os alunos da unidade em uma leitura pronta para operação.')}
            description={t('Use busca, faixa, grau e ordenação para encontrar rapidamente quem você precisa.')}
            emptyResultsMessage={students.length === 0 ? t('Nenhum aluno cadastrado nesta academia.') : t('Nenhum aluno encontrado com os filtros atuais.')}
            onUpdateStudentBeltGrade={onUpdateStudentBeltGrade}
            onSetStudentAttendanceBonus={onSetStudentAttendanceBonus}
            onAdminUpdateStudentProfile={onAdminUpdateStudentProfile}
            onAdminUpdateStudentTimeline={onAdminUpdateStudentTimeline}
            onAdminUpdateStudentPhoto={onAdminUpdateStudentPhoto}
            academies={academies.map((entry) => ({ id: entry.id, name: entry.name }))}
            viewerRole={isSuperAdmin ? 'superadmin' : 'professor'}
            onAdminSetUserMemberships={isSuperAdmin ? onAdminSetUserMemberships : undefined}
          />
        ) : (
          <section className="app-panel app-panel-pad">
            <div className="app-empty">
              {isEmptyNetwork
                ? t('A rede ainda não tem nenhuma unidade. Use o formulário abaixo para cadastrar a primeira unidade da LEVEL.')
                : t('Selecione uma unidade para abrir os alunos daquela academia.')}
            </div>
          </section>
        )
      ) : (
        <>
      <section className="app-stat-grid management-kpi-grid">
        <article className="app-panel app-panel-pad">
          <p className="app-stat-card__label">{hasManagedAcademy ? t('Instrutores') : t('Unidades')}</p>
          <p className="app-stat-card__value">{hasManagedAcademy ? instructors.length : academies.length}</p>
        </article>
        <article className="app-panel app-panel-pad">
          <p className="app-stat-card__label">{hasManagedAcademy ? t('Alunos ativos') : t('Alunos na rede')}</p>
          <p className="app-stat-card__value">{hasManagedAcademy ? activeStudents.length : networkStudents}</p>
        </article>
        <article className="app-panel app-panel-pad">
          <p className="app-stat-card__label">{hasManagedAcademy ? t('Alunos inativos') : t('Lideranças')}</p>
          <p className="app-stat-card__value">
            {hasManagedAcademy ? inactiveStudents.length : networkLeaders}
          </p>
        </article>
        <article className="app-panel app-panel-pad">
          <p className="app-stat-card__label">{hasManagedAcademy ? t('Aulas ativas') : t('Status da rede')}</p>
          <p className="app-stat-card__value">{hasManagedAcademy ? activeClasses : (hasAnyAcademy ? t('Pronta') : t('Inicial'))}</p>
        </article>
      </section>

      {hasManagedAcademy ? (
        <>
        <section ref={masterBlackSectionRef} className="app-grid-2">
        <article className="app-panel app-panel-pad">
          <div className="flex items-center gap-3">
            <div className="app-icon-shell">
              <ShieldCheck size={18} />
            </div>
            <div>
              <p className="app-section-label">{t('Instrutores')}</p>
              <h2 className="text-xl font-bold">{t('Equipe da academia')}</h2>
            </div>
          </div>

          <div className="mt-6 app-list">
            {instructors.map((entry) => {
              const clickable = isSuperAdmin && Boolean(onUpdateInstructor);
              return (
                <div
                  key={entry.id}
                  className={`app-list-card${clickable ? ' superadmin-detail-row--clickable' : ''}`}
                  role={clickable ? 'button' : undefined}
                  tabIndex={clickable ? 0 : undefined}
                  onClick={clickable ? () => setEditingInstructor(entry) : undefined}
                  onKeyDown={clickable ? (e) => e.key === 'Enter' && setEditingInstructor(entry) : undefined}
                >
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <p className="text-sm font-bold">{entry.displayName}</p>
                      <p className="mt-1 text-xs text-[color:var(--text-soft)]">
                        {isUnitHeadCoach(entry, managedAcademy) ? t('Head Coach') : roleLabel(entry.role)} • {entry.email}
                      </p>
                    </div>
                    <div className="flex flex-wrap gap-2">
                      {isUnitHeadCoach(entry, managedAcademy) ? (
                        <span className="app-badge app-badge--gold">{t('Head Coach')}</span>
                      ) : null}
                      <span className="app-badge app-badge--gold">{beltLabel(entry.belt)}</span>
                      <span className="app-badge app-badge--muted">{entry.status}</span>
                    </div>
                  </div>
                </div>
              );
            })}

            {instructors.length === 0 ? (
              <div className="app-empty">{t('Nenhum instrutor vinculado a esta academia ainda.')}</div>
            ) : null}
          </div>
        </article>

        <article className="app-panel app-panel-pad">
          <div className="flex items-center gap-3">
            <div className="app-icon-shell">
              <Users size={18} />
            </div>
            <div>
              <p className="app-section-label">{t('Alunos')}</p>
              <h2 className="text-xl font-bold">{t('Base de alunos')}</h2>
            </div>
          </div>

          <div className="mt-6 app-list">
            {students.slice(0, 8).map((entry) => (
              <div key={entry.id} className="app-list-card">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <p className="text-sm font-bold">{entry.displayName}</p>
                    <p className="mt-1 text-xs text-[color:var(--text-soft)]">
                      {t('{count} presenças • faixa {belt}', { count: entry.attendanceCount, belt: beltLabel(entry.belt) })}
                    </p>
                  </div>
                  <span className="app-badge app-badge--muted">{entry.status}</span>
                </div>
              </div>
            ))}

            {students.length === 0 ? (
              <div className="app-empty">{t('Nenhum aluno cadastrado nesta academia.')}</div>
            ) : null}
          </div>
        </article>
        </section>

        <AcademyAttendancePanels
          students={students}
          attendances={rankingAttendances}
          attendancesError={rankingAttendancesError}
          classes={classes}
          academyId={managedAcademy.id}
          timeZone={managedAcademy.timezone}
          progressionRules={managedAcademy.progressionRules}
        />
        </>
      ) : (
        <section className="app-panel app-panel-pad">
          <div className="app-empty">
            {isEmptyNetwork
              ? t('A rede ainda não tem nenhuma unidade. Use o formulário abaixo para cadastrar a primeira unidade da LEVEL.')
              : t('Selecione uma unidade para abrir equipe, alunos e configurações locais.')}
          </div>
        </section>
      )}

      {!canManage ? (
        <div className="app-empty">
          {t('Este perfil tem apenas visualização. As configurações da academia ficam disponíveis para professores e superadmins.')}
        </div>
      ) : (
        <>
          {hasManagedAcademy ? (
            renderAcademySettingsForm()
          ) : (
            <section className="app-panel app-panel-pad">
              <div className="app-empty">{t('As configurações locais ficam disponíveis assim que você selecionar uma unidade.')}</div>
            </section>
          )}

          {isSuperAdmin ? (
            <form onSubmit={handleCreateAcademy} className="app-panel app-panel-pad">
              <div className="flex items-center gap-3">
                <div className="app-icon-shell">
                  <Building2 size={18} />
                </div>
                <div>
                  <p className="app-section-label">{t('Nova academia')}</p>
                  <h2 className="text-xl font-bold">{t('Criar unidade')}</h2>
                </div>
              </div>

              <div className="mt-6 app-grid-2">
                <label className="app-field">
                  <span className="app-field__label">{t('Nome')}</span>
                  <input value={academyCreateName} onChange={(event) => setAcademyCreateName(event.target.value)} className="app-input" required />
                </label>
                <label className="app-field">
                  <span className="app-field__label">{t('Slug')}</span>
                  <input value={academyCreateSlug} onChange={(event) => setAcademyCreateSlug(event.target.value)} className="app-input" placeholder="level-centro" />
                </label>
                <label className="app-field">
                  <span className="app-field__label">{t('Timezone')}</span>
                  <TimezoneSelect value={academyCreateTimezone} onChange={setAcademyCreateTimezone} />
                </label>
                <label className="app-field">
                  <span className="app-field__label">{t('Limite master black')}</span>
                  <input type="number" min={0} value={academyCreateMasterBlackLimit} onChange={(event) => setAcademyCreateMasterBlackLimit(Number(event.target.value))} className="app-input" />
                </label>
              </div>

              <button type="submit" disabled={createAcademyBusy} className="app-button app-button--dark mt-6">
                <ShieldCheck size={16} />
                {createAcademyBusy ? t('Criando...') : t('Criar academia')}
              </button>
            </form>
          ) : null}

          {isSuperAdmin ? (
            renderCreateUserForm()
          ) : null}
        </>
      )}
        </>
      )}
    </div>
  );
};

export default ManagementView;
