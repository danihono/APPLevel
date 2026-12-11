import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ADULT_BELTS,
  beltLabel,
} from '../beltCatalog';
import { toUiUser } from '../services/firebase/adapters';
import { Building2, Save, Settings2, ShieldCheck, UserPlus, Users } from 'lucide-react';
import type { FirestoreEntity } from '../services/firebase/data';
import type { AcademyRecord, AttendanceRecord, ClassRecord, UserRecord } from '../services/firebase/models';
import AcademyAttendancePanels from '../components/AcademyAttendancePanels';
import FocusBarList from '../components/FocusBarList';
import InstructorEditModal from '../components/InstructorEditModal';
import StudentRoster from '../components/StudentRoster';
import { useConfirm } from '../components/ConfirmDialog';
import { FOCUS_PERIOD_OPTIONS, isValidTimeZone, type FocusPeriodPreset } from '../calendarUtils';
import { computeUnitStatistics, describeUnitStatisticsEmpty, formatNumber } from '../unitStatistics';
import { UserRole, type UserVideo } from '../types';
import { t } from '../i18n';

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

// Mantem o valor ja gravado como opcao para nao trocar o fuso da unidade sem o usuario
// perceber — mesmo quando ele e invalido, sinalizado no rotulo.
function TimezoneSelect({ value, onChange }: { value: string; onChange: (next: string) => void }) {
  const knownValues = new Set(TIMEZONE_OPTIONS.map((option) => option.value));
  const current = (value ?? '').trim();
  const showCurrentAsExtra = !!current && !knownValues.has(current);

  return (
    <>
      <select value={current} onChange={(event) => onChange(event.target.value)} className="app-select">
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
        <span className="app-field__hint app-field__hint--danger">
          {t('Fuso inválido: as estatísticas por dia e horário ficam zeradas até corrigir.')}
        </span>
      ) : null}
    </>
  );
}

function FeedbackBlock({ success, error }: { success?: string; error?: string }) {
  return (
    <>
      {success ? <div className="app-alert app-alert--success">{success}</div> : null}
      {error ? <div className="app-alert app-alert--error">{error}</div> : null}
    </>
  );
}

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

  const renderAcademySettingsForm = () => (
    <form onSubmit={handleSaveAcademy} className="app-panel app-panel-pad">
      <div className="flex items-center gap-3">
        <div className="app-icon-shell">
          <Settings2 size={18} />
        </div>
        <div>
          <p className="app-section-label">{t('Configurações')}</p>
          <h2 className="text-xl font-bold">{isSuperAdmin ? t('Ajustes da academia') : t('Ajustes da unidade')}</h2>
        </div>
      </div>

      <div className="mt-6 space-y-4">
        <FeedbackBlock success={academyFeedback} error={academyError} />
      </div>

      <div className="mt-6 app-grid-2">
        <label className="app-field">
          <span className="app-field__label">{t('Nome')}</span>
          <input value={academyName} onChange={(event) => setAcademyName(event.target.value)} className="app-input" />
        </label>
        <label className="app-field">
          <span className="app-field__label">{t('Timezone')}</span>
          <TimezoneSelect value={academyTimezone} onChange={setAcademyTimezone} />
        </label>
        {isSuperAdmin ? (
          <label className="app-field">
            <span className="app-field__label">{t('Status')}</span>
            <select value={academyStatus} onChange={(event) => setAcademyStatus(event.target.value as 'active' | 'inactive' | 'suspended')} className="app-select">
              <option value="active">{t('Ativa')}</option>
              <option value="inactive">{t('Inativa')}</option>
              <option value="suspended">{t('Suspensa')}</option>
            </select>
          </label>
        ) : null}
        <label className="app-field">
          <span className="app-field__label">{t('Janela de check-in (min)')}</span>
          <input type="number" min={1} value={checkinWindow} onChange={(event) => setCheckinWindow(Number(event.target.value))} className="app-input" />
        </label>
        <label className="app-field">
          <span className="app-field__label">{t('Limite de master black')}</span>
          <input type="number" min={0} value={masterBlackLimit} onChange={(event) => setMasterBlackLimit(Number(event.target.value))} className="app-input" />
        </label>
        {isSuperAdmin && onSetAcademyHeadCoach ? (
          <label className="app-field">
            <span className="app-field__label">{t('Head Coach da unidade')}</span>
            <select value={headCoachSelection} onChange={(event) => setHeadCoachSelection(event.target.value)} className="app-select">
              <option value="">{t('Nenhum')}</option>
              {headCoachSelection && !headCoachCandidates.some((entry) => entry.id === headCoachSelection) ? (
                <option value={headCoachSelection}>{t('Head Coach atual (não é mais professor desta unidade)')}</option>
              ) : null}
              {headCoachCandidates.map((entry) => (
                <option key={entry.id} value={entry.id}>{entry.displayName}</option>
              ))}
            </select>
            <span className="app-field__hint">
              {t('O responsável pela unidade: vê as pendências de todos os professores, a Central da unidade e cuida da equipe. Só um por unidade.')}
            </span>
          </label>
        ) : null}
      </div>

      <button type="submit" disabled={academyBusy} className="app-button app-button--gold mt-6">
        <Save size={16} />
        {academyBusy ? t('Salvando...') : (isSuperAdmin ? t('Salvar academia') : t('Salvar unidade'))}
      </button>
    </form>
  );

  const renderCreateUserForm = () => (
    <form onSubmit={handleCreateUser} className="app-panel app-panel-pad">
      <div className="flex items-center gap-3">
        <div className="app-icon-shell">
          <UserPlus size={18} />
        </div>
        <div>
          <p className="app-section-label">{isSuperAdmin ? t('Acessos') : t('Equipe')}</p>
          <h2 className="text-xl font-bold">{isSuperAdmin ? t('Criar usuário') : t('Cadastrar professor')}</h2>
        </div>
      </div>

      <div className="mt-6 space-y-4">
        <FeedbackBlock success={userFeedback} error={userError} />
      </div>

      <div className="mt-6 app-grid-2">
        <label className="app-field">
          <span className="app-field__label">{t('Nome')}</span>
          <input value={firstName} onChange={(event) => setFirstName(event.target.value)} className="app-input" required />
        </label>
        <label className="app-field">
          <span className="app-field__label">{t('Sobrenome')}</span>
          <input value={lastName} onChange={(event) => setLastName(event.target.value)} className="app-input" required />
        </label>
        <label className="app-field">
          <span className="app-field__label">{t('E-mail')}</span>
          <input type="email" value={email} onChange={(event) => setEmail(event.target.value)} className="app-input" required />
        </label>
        <label className="app-field">
          <span className="app-field__label">{t('Senha temporária')}</span>
          <input type="password" value={password} onChange={(event) => setPassword(event.target.value)} className="app-input" required />
        </label>
        {isSuperAdmin ? (
          <label className="app-field">
            <span className="app-field__label">{t('Perfil')}</span>
            <select value={role} onChange={(event) => setRole(event.target.value as 'professor' | 'superadmin')} className="app-select">
              <option value="professor">{t('Professor')}</option>
              <option value="superadmin">{t('Superadmin')}</option>
            </select>
          </label>
        ) : null}
        {isSuperAdmin ? (
          <label className="app-field">
            <span className="app-field__label">{t('Unidade do acesso')}</span>
            <select
              value={role === 'superadmin' ? '' : userAcademyId}
              onChange={(event) => setUserAcademyId(event.target.value)}
              className="app-select"
              disabled={role === 'superadmin'}
              required={role !== 'superadmin'}
            >
              <option value="">{role === 'superadmin' ? t('Acesso global do superadmin') : t('Selecione uma unidade')}</option>
              {academies.map((entry) => (
                <option key={entry.id} value={entry.id}>{entry.name}</option>
              ))}
            </select>
            <span className="app-field__hint">
              {t('Professores e alunos ficam vinculados a uma única unidade existente. Para master black, use Professor com faixa preta. Apenas superadmin acessa toda a rede.')}
            </span>
          </label>
        ) : (
          <div className="app-field">
            <span className="app-field__label">{t('Unidade do acesso')}</span>
            <p className="app-input" aria-readonly="true">{managedAcademy.name}</p>
            <span className="app-field__hint">
              {t('O novo professor fica vinculado à sua unidade.')}
            </span>
          </div>
        )}
        <label className="app-field">
          <span className="app-field__label">{t('Telefone')}</span>
          <input value={phone} onChange={(event) => setPhone(event.target.value)} className="app-input" />
        </label>
        <label className="app-field">
          <span className="app-field__label">{t('Faixa')}</span>
          <select value={belt} onChange={(event) => setBelt(event.target.value)} className="app-select">
            {staffBeltPresets.map((entry) => <option key={entry} value={entry}>{beltLabel(entry)}</option>)}
          </select>
        </label>
        <label className="app-field">
          <span className="app-field__label">{t('Grau')}</span>
          <input type="number" min={0} value={grade} onChange={(event) => setGrade(Number(event.target.value))} className="app-input" />
        </label>
      </div>

      {isSuperAdmin && !hasAnyAcademy && role !== 'superadmin' ? (
        <div className="app-empty mt-6">{t('Crie a primeira unidade antes de cadastrar acessos vinculados a unidades.')}</div>
      ) : null}

      <button type="submit" disabled={userBusy || (isSuperAdmin && !hasAnyAcademy && role !== 'superadmin')} className="app-button app-button--gold mt-6">
        <UserPlus size={16} />
        {userBusy ? t('Criando...') : (isSuperAdmin ? t('Criar acesso') : t('Cadastrar professor'))}
      </button>
    </form>
  );

  // ---- Numeros da unidade (Academia do Head Coach) ----
  const unitEmptyLabel = describeUnitStatisticsEmpty(unitStatistics, rankingAttendancesError);

  const renderUnitNumbers = () => {
    if (!unitStatistics) {
      return null;
    }

    return (
      <section className="academy-mobile__section academy-insight">
        <div className="academy-insight__head">
          <div>
            <p className="academy-mobile__section-label">{t('Números da unidade')}</p>
            <p className="academy-insight__hint">
              {unitStatistics.periodLabel}
              {unitStatistics.usesClassCounterFallback ? ` · ${t('via contador da aula')}` : ''}
            </p>
          </div>

          <div className="academy-insight__chips" role="group" aria-label={t('Periodo das estatisticas')}>
            {FOCUS_PERIOD_OPTIONS.map((option) => (
              <button
                key={option.value}
                type="button"
                aria-pressed={statsPeriod === option.value}
                onClick={() => changeStatsPeriod(option.value)}
                className={`academy-insight__chip ${statsPeriod === option.value ? 'is-active' : ''}`}
              >
                {t(option.label)}
              </button>
            ))}
          </div>
        </div>

        {unitStatistics.timeZoneWarning ? (
          <div className="app-alert app-alert--warning">{unitStatistics.timeZoneWarning}</div>
        ) : null}

        <div className="academy-mobile__stats">
          <article className="academy-mobile__stat-card">
            <p className="academy-mobile__stat-value">{formatNumber(unitStatistics.totalAttendances)}</p>
            <p className="academy-mobile__stat-label">{t('Presenças')}</p>
          </article>

          <article className="academy-mobile__stat-card">
            <p className="academy-mobile__stat-value">{formatNumber(unitStatistics.finishedClassCount)}</p>
            <p className="academy-mobile__stat-label">{t('Aulas realizadas')}</p>
          </article>

          <article className="academy-mobile__stat-card">
            <p className="academy-mobile__stat-value">{formatNumber(unitStatistics.avgPerClass)}</p>
            <p className="academy-mobile__stat-label">{t('Média/aula')}</p>
          </article>

          <article className="academy-mobile__stat-card">
            {/* Sem aula com limite de vagas no periodo a ocupacao nao e medida: "—", nao "0%". */}
            <p className="academy-mobile__stat-value">
              {unitStatistics.occupancyClassCount > 0 ? `${unitStatistics.occupancyRate}%` : '—'}
            </p>
            <p className="academy-mobile__stat-label">{t('Ocupação média')}</p>
          </article>
        </div>

        {unitStatistics.totalAttendances === 0 ? (
          <p className="academy-insight__hint">{unitEmptyLabel}</p>
        ) : null}
      </section>
    );
  };

  const renderUnitRhythm = () => {
    if (!unitStatistics) {
      return null;
    }

    return (
      <div className="academy-unit__pair">
        <section className="academy-mobile__section academy-unit__card">
          <p className="academy-mobile__section-label">
            {t('Dias mais frequentados')}
            {unitStatistics.peakWeekday ? ` · ${t('pico {label}', { label: unitStatistics.peakWeekday.label })}` : ''}
          </p>
          <FocusBarList
            className="academy-bars"
            emptyLabel={unitEmptyLabel}
            items={unitStatistics.byWeekday.map((bucket) => ({
              key: bucket.key,
              label: bucket.label,
              value: bucket.attendances,
              caption: t('{count} aulas', { count: formatNumber(bucket.classCount) }),
            }))}
          />
        </section>

        <section className="academy-mobile__section academy-unit__card">
          <p className="academy-mobile__section-label">
            {t('Horários de pico')}
            {unitStatistics.peakHour ? ` · ${unitStatistics.peakHour.label}` : ''}
          </p>
          <FocusBarList
            className="academy-bars"
            emptyLabel={unitEmptyLabel}
            items={unitStatistics.byHour.slice(0, 6).map((bucket) => ({
              key: bucket.key,
              label: bucket.label,
              value: bucket.attendances,
              caption: t('{count} aulas', { count: formatNumber(bucket.classCount) }),
            }))}
          />
        </section>
      </div>
    );
  };

  const renderUnitProfile = () => {
    if (!unitStatistics) {
      return null;
    }

    const visibleBelts = unitStatistics.belts.filter((belt) => belt.total > 0);

    return (
      <div className="academy-unit__pair">
        <section className="academy-mobile__section academy-unit__card">
          <p className="academy-mobile__section-label">{t('Faixas dos alunos ativos')}</p>
          {visibleBelts.length > 0 ? (
            <>
              <div className="academy-unit__belt-strip" aria-hidden="true">
                {visibleBelts.map((belt) => (
                  <span key={belt.key} style={{ flexGrow: belt.total, background: belt.color }} />
                ))}
              </div>
              <ul className="academy-unit__belts">
                {visibleBelts.map((belt) => (
                  <li key={belt.key} className="academy-unit__belt">
                    <span className="academy-unit__belt-dot" style={{ background: belt.color }} aria-hidden="true" />
                    <span className="academy-unit__belt-name">{belt.label}</span>
                    <strong className="academy-unit__belt-count">{formatNumber(belt.total)}</strong>
                    <span className="academy-unit__belt-share">{belt.share}%</span>
                  </li>
                ))}
              </ul>
            </>
          ) : (
            <div className="app-empty">{t('Nenhum aluno ativo nesta unidade.')}</div>
          )}
        </section>

        <section className="academy-mobile__section academy-unit__card">
          <p className="academy-mobile__section-label">{t('Tendência mensal')}</p>
          <FocusBarList
            className="academy-bars"
            emptyLabel={unitEmptyLabel}
            items={unitStatistics.monthlyTrend.map((bucket) => ({
              key: bucket.key,
              label: bucket.label,
              value: bucket.attendances,
            }))}
          />
        </section>
      </div>
    );
  };

  if (editingInstructor && onUpdateInstructor) {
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

  if (!isSuperAdmin) {
    return (
      <div className="view-shell academy-mobile">
        <section className="app-panel app-panel-pad">
          <div className="flex flex-col gap-4">
            <div>
              <p className="app-section-label">{t('Academia em foco')}</p>
              <h2 className="mt-2 text-xl font-bold">{focusLabel}</h2>
              <p className="mt-2 text-sm text-[color:var(--text-muted)]">{focusDescription}</p>
            </div>
            {sectionTabs}
          </div>
        </section>

        {managementSection === 'students' ? (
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
            viewerRole={isSuperAdmin ? 'superadmin' : 'professor'}
            onAdminSetUserMemberships={isSuperAdmin ? onAdminSetUserMemberships : undefined}
          />
        ) : hasManagedAcademy ? (
          <>
            <section className="academy-mobile__stats">
              <article className="academy-mobile__stat-card">
                <p className="academy-mobile__stat-value">{sortedInstructors.length}</p>
                <p className="academy-mobile__stat-label">{t('Instrutores')}</p>
              </article>

              <article className="academy-mobile__stat-card">
                <p className="academy-mobile__stat-value">{activeStudents.length}</p>
                <p className="academy-mobile__stat-label">{t('Alunos ativos')}</p>
              </article>

              <article className="academy-mobile__stat-card">
                <p className="academy-mobile__stat-value">{inactiveStudents.length}</p>
                <p className="academy-mobile__stat-label">{t('Alunos inativos')}</p>
              </article>

              <article className="academy-mobile__stat-card">
                <p className="academy-mobile__stat-value">{activeClasses}</p>
                <p className="academy-mobile__stat-label">{t('Aulas ativas')}</p>
              </article>
            </section>

            {renderUnitNumbers()}
            {renderUnitRhythm()}

            <section className="academy-mobile__section">
              <div className="academy-mobile__section-head">
                <div>
                  <p className="academy-mobile__section-label">{t('Equipe de instrutores')}</p>
                  {unitStatistics ? (
                    <p className="academy-insight__hint">
                      {t('Aulas e presenças de cada professor · {period}', { period: unitStatistics.periodLabel })}
                    </p>
                  ) : null}
                </div>
                <input
                  type="search"
                  value={peopleSearch}
                  onChange={(event) => setPeopleSearch(event.target.value)}
                  className="app-input academy-mobile__search-input"
                  placeholder={t('Buscar pessoas')}
                  aria-label={t('Buscar pessoas da academia')}
                />
              </div>

              <div className="academy-mobile__list">
                {filteredInstructors.length > 0 ? (
                  filteredInstructors.map((entry) => {
                    // O Head Coach edita os professores da propria unidade (nunca superadmins).
                    const editable = actsAsHeadCoach && entry.role === 'professor' && Boolean(onUpdateInstructor);
                    const isEntryHeadCoach = isUnitHeadCoach(entry, managedAcademy);
                    const professorStat = unitProfessorStatsById.get(entry.id);
                    return (
                      <article
                        key={entry.id}
                        className={`academy-mobile__instructor-card${editable ? ' academy-mobile__instructor-card--clickable' : ''}`}
                        role={editable ? 'button' : undefined}
                        tabIndex={editable ? 0 : undefined}
                        aria-label={editable ? t('Editar {name}', { name: entry.displayName }) : undefined}
                        onClick={editable ? () => setEditingInstructor(entry) : undefined}
                        onKeyDown={editable ? (event) => event.key === 'Enter' && setEditingInstructor(entry) : undefined}
                      >
                        <div className="academy-mobile__avatar" aria-hidden="true">{getInitial(entry.displayName)}</div>

                        <div className="academy-mobile__instructor-copy">
                          <p className="academy-mobile__instructor-name">{entry.displayName}</p>
                          <p className="academy-mobile__instructor-rank">{staffRankLabel(entry)}</p>
                          {unitStatistics ? (
                            <p className="academy-mobile__instructor-stats">
                              {professorStat
                                ? t('{classes} aulas · {attendances} pres.', {
                                  classes: formatNumber(professorStat.classCount),
                                  attendances: formatNumber(professorStat.totalAttendances),
                                })
                                : t('Nenhuma aula no período')}
                            </p>
                          ) : null}
                        </div>

                        <span className={`academy-mobile__role-tag${isEntryHeadCoach ? ' academy-mobile__role-tag--head-coach' : ''}`}>
                          {isEntryHeadCoach ? t('Head Coach') : roleTagLabel(entry.role)}
                        </span>
                      </article>
                    );
                  })
                ) : sortedInstructors.length > 0 ? (
                  <div className="academy-mobile__empty">{t('Nenhuma pessoa encontrada para essa busca.')}</div>
                ) : (
                  <div className="academy-mobile__empty">{t('Nenhum instrutor vinculado a esta academia ainda.')}</div>
                )}
              </div>
            </section>

            {renderUnitProfile()}

            <AcademyAttendancePanels
              students={students}
              attendances={rankingAttendances}
              attendancesError={rankingAttendancesError}
              classes={classes}
              academyId={managedAcademy.id}
              timeZone={managedAcademy.timezone}
              progressionRules={managedAcademy.progressionRules}
            />

            {actsAsHeadCoach ? (
              <>
                {renderAcademySettingsForm()}
                {renderCreateUserForm()}
              </>
            ) : null}
          </>
        ) : (
          <section className="academy-mobile__section">
            <div className="academy-mobile__empty">
              {t('Selecione uma unidade para visualizar equipe e operação local.')}
            </div>
          </section>
        )}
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
