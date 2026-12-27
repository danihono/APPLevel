import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  beltLabel,
  getBeltOptions,
  getBlackBeltProgress,
  getBlackBeltProgressForUser,
  getUserProgressionSummary,
  inferKidsCategoryFromBirthDate,
  inferTrainingTypeFromBirthDate,
  isBlackBelt,
  isKidsOnlyBelt,
  kidsCategoryLabel,
  KIDS_CATEGORIES,
  type ProgressionRules,
} from '../beltCatalog';
import { resolveAttendanceDate } from '../attendanceUtils';
import { nonCountingReasonLabel } from '../classRules';
import { useConfirm } from '../components/ConfirmDialog';
import { AlertTriangle, ArrowLeft, ArrowDown, ArrowUp, Award, Calendar, Camera, CheckCircle2, ChevronDown, ChevronUp, Clock, Filter, Mail, QrCode, Save, TrendingUp, User as UserIcon, UserCheck, UserX, Video, BookOpen, X } from 'lucide-react';
import AppVideoContent from '../components/AppVideoContent';
import AvatarWithBelt from '../components/AvatarWithBelt';
import { CommitmentBar } from '../components/CommitmentBar';
import { resolveMonthlyCommitment } from '../commitmentScale';
import DateField from '../components/DateField';
import FacePhotoPanel from '../components/FacePhotoPanel';
import ProgressBar from '../components/ProgressBar';
import { subscribeToUserAttendances, subscribeToUserGraduations, type FirestoreEntity } from '../services/firebase/data';
import type { AttendanceRecord, ClassRecord, GraduationApprovalRequestRecord, GraduationRecord } from '../services/firebase/models';
import type { KidsCategory, User } from '../types';
import { t, getLocale } from '../i18n';

// ISO/qualquer data -> yyyy-mm-dd para <input type="date">; '' se vazio/invalido.
function isoToInputDate(value?: string | null): string {
  if (!value) return '';
  const parsed = new Date(value);
  if (Number.isNaN(parsed.valueOf())) return '';
  return parsed.toISOString().slice(0, 10);
}

interface StudentDetailViewProps {
  student: User;
  progressionRules?: ProgressionRules | null;
  graduationRequest?: FirestoreEntity<GraduationApprovalRequestRecord> | null;
  classes?: Array<FirestoreEntity<ClassRecord>>;
  onBack: () => void;
  onApproveGraduationRequest?: (requestId: string) => Promise<void>;
  onUpdateStudentBeltGrade?: (payload: { userId: string; belt: string; grade: number; stripes?: number; kidsCategory?: string; gradeProgress?: number; blackBeltDate?: string; blackBeltDegreeManual?: number | null }) => Promise<void>;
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
  academies?: Array<{ id: string; name: string }>;
  viewerRole?: 'professor' | 'superadmin';
  onAdminSetUserMemberships?: (payload: { userId: string; memberships: string[] }) => Promise<void>;
}

function formatDate(value?: string) {
  if (!value) {
    return t('Sem registro');
  }

  const parsed = new Date(value);
  if (Number.isNaN(parsed.valueOf())) {
    return value;
  }

  return parsed.toLocaleDateString(getLocale());
}

function graduationTargetLabel(request: FirestoreEntity<GraduationApprovalRequestRecord>) {
  return request.targetType === 'belt'
    ? t('Faixa {belt}', { belt: beltLabel(request.targetBelt) })
    : t('{count} grau(s) na faixa {belt}', { count: request.targetStripes, belt: beltLabel(request.targetBelt) });
}

type AttendancePeriodPreset = 'week' | 'month' | '3months' | 'all' | 'custom';
type AttendanceSortDir = 'desc' | 'asc';

const ATTENDANCE_PAGE_SIZE = 30;

function resolveAttendanceRange(
  preset: AttendancePeriodPreset,
  customFrom: string,
  customTo: string,
): { start: Date | null; end: Date | null } {
  const now = new Date();

  if (preset === 'all') {
    return { start: null, end: null };
  }

  if (preset === 'custom') {
    const start = /^\d{4}-\d{2}-\d{2}$/.test(customFrom) ? new Date(`${customFrom}T00:00:00`) : null;
    const end = /^\d{4}-\d{2}-\d{2}$/.test(customTo) ? new Date(`${customTo}T23:59:59.999`) : null;
    return { start, end };
  }

  const end = now;
  const start = new Date(now);
  if (preset === 'week') {
    start.setDate(start.getDate() - 7);
  } else if (preset === 'month') {
    start.setMonth(start.getMonth() - 1);
  } else if (preset === '3months') {
    start.setMonth(start.getMonth() - 3);
  }
  return { start, end };
}

function attendanceCheckInMethodLabel(method: AttendanceRecord['checkInMethod']) {
  if (method === 'qr') return t('QR code');
  if (method === 'manual') return t('Manual');
  if (method === 'request') return t('Solicitada');
  return method;
}

const StudentDetailView: React.FC<StudentDetailViewProps> = ({
  student,
  progressionRules,
  graduationRequest = null,
  classes = [],
  onBack,
  onApproveGraduationRequest,
  onUpdateStudentBeltGrade,
  onSetStudentAttendanceBonus,
  onAdminUpdateStudentProfile,
  onAdminUpdateStudentTimeline,
  onAdminUpdateStudentPhoto,
  onDeactivateStudent,
  onActivateStudent,
  academies,
  viewerRole,
  onAdminSetUserMemberships,
}) => {
  const confirm = useConfirm();
  const photoInputRef = useRef<HTMLInputElement>(null);
  const [photoBusy, setPhotoBusy] = useState(false);
  const [photoFeedback, setPhotoFeedback] = useState('');
  const [photoError, setPhotoError] = useState('');
  const age = student.birthDate
    ? new Date().getFullYear() - new Date(student.birthDate).getFullYear()
    : 28;
  const inferredKidsCategory = inferKidsCategoryFromBirthDate(student.birthDate);
  const inferredTrainingType = inferTrainingTypeFromBirthDate(student.birthDate);
  const canUseAdultGraduation = inferredKidsCategory == null;
  const [studentBelt, setStudentBelt] = useState(student.belt);
  const [studentGrade, setStudentGrade] = useState(student.stripes);
  // Faixa preta: data da preta + override manual do grau (grau por tempo IBJJF).
  const [studentBlackBeltDate, setStudentBlackBeltDate] = useState(
    isoToInputDate(student.lastGraduationDateOverride ?? student.lastGraduation),
  );
  const [studentBlackBeltManual, setStudentBlackBeltManual] = useState(
    student.blackBeltDegreeManual == null ? '' : String(student.blackBeltDegreeManual),
  );
  const [studentKidsCategory, setStudentKidsCategory] = useState<KidsCategory | ''>(student.kidsCategory ?? inferredKidsCategory ?? '');
  const [attendanceBonus, setAttendanceBonus] = useState(student.attendanceCountBonus ?? 0);
  // Formulario de dados cadastrais + datas da linha do tempo (edicao completa inline).
  const [profileFirstName, setProfileFirstName] = useState(student.firstName ?? student.name.split(' ')[0] ?? '');
  const [profileLastName, setProfileLastName] = useState(student.lastName ?? student.name.split(' ').slice(1).join(' ') ?? '');
  const [profilePhone, setProfilePhone] = useState(student.phone ?? '');
  const [profileCpf, setProfileCpf] = useState(student.cpf ?? '');
  const [profileBirthDate, setProfileBirthDate] = useState(isoToInputDate(student.birthDate));
  const [profileEmail, setProfileEmail] = useState(student.email ?? '');
  const [profileIsCompetitor, setProfileIsCompetitor] = useState(student.isCompetitor ?? false);
  const [editTrainingStartDate, setEditTrainingStartDate] = useState(isoToInputDate(student.trainingStartDate ?? student.startDate));
  const [editLastGraduationDate, setEditLastGraduationDate] = useState(isoToInputDate(student.lastGraduationDateOverride ?? student.lastGraduation));
  const [editLastStripeDate, setEditLastStripeDate] = useState(isoToInputDate(student.lastStripeDateOverride ?? student.lastStripeDate));
  const [profileBusy, setProfileBusy] = useState(false);
  const [gradeCurrentClasses, setGradeCurrentClasses] = useState(
    () => getUserProgressionSummary({ ...student }, progressionRules).stripeCycleProgress,
  );
  const [approveBusy, setApproveBusy] = useState(false);
  const [approveConfirmOpen, setApproveConfirmOpen] = useState(false);
  const [saveBusy, setSaveBusy] = useState(false);
  const [deactivateBusy, setDeactivateBusy] = useState(false);
  const [feedback, setFeedback] = useState('');
  const [error, setError] = useState('');
  const [liveGraduations, setLiveGraduations] = useState<Array<FirestoreEntity<GraduationRecord>>>([]);
  const [studentAttendances, setStudentAttendances] = useState<Array<FirestoreEntity<AttendanceRecord>>>([]);
  const [historyPeriod, setHistoryPeriod] = useState<AttendancePeriodPreset>('month');
  const [historyCustomFrom, setHistoryCustomFrom] = useState('');
  const [historyCustomTo, setHistoryCustomTo] = useState('');
  const [historyClassTitle, setHistoryClassTitle] = useState('');
  const [historySortDir, setHistorySortDir] = useState<AttendanceSortDir>('desc');
  const [historyAdvancedOpen, setHistoryAdvancedOpen] = useState(false);
  const [historyVisibleCount, setHistoryVisibleCount] = useState(ATTENDANCE_PAGE_SIZE);

  const initialMemberships = useMemo(
    () => (student.memberships && student.memberships.length > 0)
      ? [...student.memberships]
      : (student.branchId ? [student.branchId] : []),
    [student.id, student.memberships, student.branchId],
  );
  const [selectedMemberships, setSelectedMemberships] = useState<string[]>(initialMemberships);
  const [membershipsBusy, setMembershipsBusy] = useState(false);
  const [membershipsError, setMembershipsError] = useState('');

  useEffect(() => {
    setSelectedMemberships(initialMemberships);
    setMembershipsError('');
  }, [initialMemberships]);

  const membershipsDirty = useMemo(() => {
    const a = [...selectedMemberships].sort();
    const b = [...initialMemberships].sort();
    return a.length !== b.length || a.some((v, i) => v !== b[i]);
  }, [selectedMemberships, initialMemberships]);

  function toggleMembership(academyId: string, checked: boolean) {
    setSelectedMemberships((current) => (
      checked
        ? [...new Set([...current, academyId])]
        : current.filter((id) => id !== academyId)
    ));
  }

  async function confirmAndSubmitMemberships() {
    if (!onAdminSetUserMemberships || selectedMemberships.length === 0) return;
    const academiesById = new Map(academies?.map((a) => [a.id, a.name]) ?? []);
    const added = selectedMemberships
      .filter((id) => !initialMemberships.includes(id))
      .map((id) => academiesById.get(id) ?? id);
    const removed = initialMemberships
      .filter((id) => !selectedMemberships.includes(id))
      .map((id) => academiesById.get(id) ?? id);
    const parts: string[] = [];
    if (added.length > 0) parts.push(t('adicionar: {list}', { list: added.join(', ') }));
    if (removed.length > 0) parts.push(t('remover: {list}', { list: removed.join(', ') }));
    const summary = parts.join(' | ');
    const willSwitchActive = removed.length > 0 && !selectedMemberships.includes(student.branchId);
    const warning = willSwitchActive
      ? `\n\n${t('ATENCAO: a unidade ativa do aluno sera trocada automaticamente.')}`
      : '';
    if (!(await confirm({
      title: t('Alterar unidades'),
      message: `${t('Confirmar alteracao de unidades para {name}?', { name: student.name })}\n\n${summary}${warning}`,
      confirmLabel: t('Confirmar'),
      tone: willSwitchActive ? 'danger' : 'default',
    }))) {
      return;
    }
    setMembershipsBusy(true);
    setMembershipsError('');
    try {
      await onAdminSetUserMemberships({ userId: student.id, memberships: selectedMemberships });
    } catch (err) {
      setMembershipsError(err instanceof Error ? err.message : t('Nao foi possivel salvar as unidades.'));
    } finally {
      setMembershipsBusy(false);
    }
  }

  // Reseta o formulario SO ao trocar de aluno (student.id). O objeto `student` e recriado a cada
  // render do App (map/toUiUser), entao depender dele aqui faria o reset disparar em qualquer
  // re-render (ex.: atualizacao de subscription), apagando o que o admin acabou de digitar.
  useEffect(() => {
    setStudentBelt(student.belt);
    setStudentGrade(student.stripes);
    setStudentKidsCategory(student.kidsCategory ?? inferKidsCategoryFromBirthDate(student.birthDate) ?? '');
    setAttendanceBonus(student.attendanceCountBonus ?? 0);
    setGradeCurrentClasses(getUserProgressionSummary({ ...student }, progressionRules).stripeCycleProgress);
    setProfileFirstName(student.firstName ?? student.name.split(' ')[0] ?? '');
    setProfileLastName(student.lastName ?? student.name.split(' ').slice(1).join(' ') ?? '');
    setProfilePhone(student.phone ?? '');
    setProfileCpf(student.cpf ?? '');
    setProfileBirthDate(isoToInputDate(student.birthDate));
    setProfileEmail(student.email ?? '');
    setProfileIsCompetitor(student.isCompetitor ?? false);
    setEditTrainingStartDate(isoToInputDate(student.trainingStartDate ?? student.startDate));
    setEditLastGraduationDate(isoToInputDate(student.lastGraduationDateOverride ?? student.lastGraduation));
    setEditLastStripeDate(isoToInputDate(student.lastStripeDateOverride ?? student.lastStripeDate));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [student.id]);

  useEffect(() => {
    setHistoryVisibleCount(ATTENDANCE_PAGE_SIZE);
  }, [student.id, historyPeriod, historyCustomFrom, historyCustomTo, historyClassTitle, historySortDir]);

  useEffect(() => {
    return subscribeToUserGraduations(
      student.branchId,
      student.id,
      setLiveGraduations,
      (error) => console.warn('[StudentDetailView:graduations]', error),
    );
  }, [student.id, student.branchId]);

  useEffect(() => {
    return subscribeToUserAttendances(
      student.branchId,
      student.id,
      setStudentAttendances,
      (error) => console.warn('[StudentDetailView:attendances]', error),
    );
  }, [student.id, student.branchId]);

  const classesById = useMemo(() => {
    const map = new Map<string, FirestoreEntity<ClassRecord>>();
    classes.forEach((entry) => map.set(entry.id, entry));
    return map;
  }, [classes]);

  const availableClassTitles = useMemo(() => {
    const titles = new Set<string>();
    studentAttendances.forEach((att) => {
      const title = classesById.get(att.classId)?.title?.trim();
      if (title) {
        titles.add(title);
      }
    });
    return Array.from(titles).sort((left, right) => left.localeCompare(right, 'pt-BR'));
  }, [studentAttendances, classesById]);

  const filteredAttendances = useMemo(() => {
    const { start, end } = resolveAttendanceRange(historyPeriod, historyCustomFrom, historyCustomTo);
    const selectedTitle = historyClassTitle.trim();

    const result = studentAttendances.filter((att) => {
      const refDate = resolveAttendanceDate(att, classesById.get(att.classId)?.scheduledStart);
      if (start && refDate && refDate < start) return false;
      if (end && refDate && refDate > end) return false;
      if (selectedTitle) {
        const title = classesById.get(att.classId)?.title?.trim() ?? '';
        if (title !== selectedTitle) return false;
      }
      return true;
    });

    result.sort((left, right) => {
      const leftMs = resolveAttendanceDate(left, classesById.get(left.classId)?.scheduledStart)?.getTime() ?? 0;
      const rightMs = resolveAttendanceDate(right, classesById.get(right.classId)?.scheduledStart)?.getTime() ?? 0;
      return historySortDir === 'desc' ? rightMs - leftMs : leftMs - rightMs;
    });

    return result;
  }, [studentAttendances, classesById, historyPeriod, historyCustomFrom, historyCustomTo, historyClassTitle, historySortDir]);

  // Comprometimento dos ultimos 30 dias (vide commitmentScale.ts). Usa o aluno PERSISTIDO, nunca o estado do
  // formulario de graduacao: mexer no select de faixa nao pode trocar a tabela Kids/Adulto antes
  // de salvar. Enquanto as presencas nao chegam, nao mostra barra nenhuma.
  const commitment = useMemo(() => {
    if (studentAttendances.length === 0) {
      return null;
    }

    return resolveMonthlyCommitment({
      attendances: studentAttendances,
      track: getUserProgressionSummary(student, progressionRules).track,
      classStartById: new Map([...classesById].map(([id, lesson]) => [id, lesson.scheduledStart])),
    });
  }, [classesById, progressionRules, student, studentAttendances]);

  const visibleAttendances = useMemo(
    () => filteredAttendances.slice(0, historyVisibleCount),
    [filteredAttendances, historyVisibleCount],
  );

  const studentTrack = useMemo<'Adulto' | 'Kids'>(() => {
    if (isKidsOnlyBelt(studentBelt)) {
      return 'Kids';
    }

    if (!canUseAdultGraduation && studentKidsCategory) {
      return 'Kids';
    }

    return inferredTrainingType;
  }, [canUseAdultGraduation, inferredTrainingType, studentBelt, studentKidsCategory]);

  const studentBeltOptions = useMemo(() => {
    const baseOptions = canUseAdultGraduation
      ? getBeltOptions('Adulto')
      : getBeltOptions(studentTrack, studentKidsCategory || undefined);
    if (baseOptions.some((entry) => entry.value === studentBelt)) {
      return baseOptions;
    }

    return [...baseOptions, { value: studentBelt, label: beltLabel(studentBelt) }];
  }, [canUseAdultGraduation, studentBelt, studentKidsCategory, studentTrack]);

  function handleStudentBeltChange(value: string) {
    const nextBelt = value as typeof student.belt;
    const beltChanged = nextBelt !== studentBelt;
    setStudentBelt(nextBelt);
    if (beltChanged) {
      setStudentGrade(0);
      setGradeCurrentClasses(0);
    }

    if (canUseAdultGraduation && !isKidsOnlyBelt(nextBelt)) {
      setStudentKidsCategory('');
    }
  }
  const progression = useMemo(
    () => {
      // Resolve stripeEvery/beltTotal da faixa (independe da contagem real do aluno).
      const base = getUserProgressionSummary({ ...student, belt: studentBelt, stripes: studentGrade }, progressionRules);
      // Mostra exatamente "aulas no grau atual" no grau e "graus*stripeEvery + aulas no grau" na faixa,
      // independente de quantas aulas reais o aluno tem (cobre aluno colocado manualmente). Por isso
      // passamos attendanceCount=null e fornecemos os progressos diretamente.
      return getUserProgressionSummary({
        ...student,
        belt: studentBelt,
        stripes: studentGrade,
        attendanceCount: null,
        currentStripeProgress: gradeCurrentClasses,
        currentBeltProgress: studentGrade * base.classesPerStripe + gradeCurrentClasses,
      }, progressionRules);
    },
    [progressionRules, student, studentBelt, studentGrade, gradeCurrentClasses],
  );
  const beltTotal = progression.beltTotal;
  const beltProgress = progression.beltProgress;
  const gradeDisplayTotal = progression.stripeCycleTotal;
  const gradeDisplayProgress = progression.stripeCycleProgress;

  // Estado salvo do aluno (para o avatar/cabeçalho): grau por tempo + override manual.
  const savedStudentBlackBelt = getBlackBeltProgressForUser(student);
  // Faixa preta: grau por tempo da data + override manual (opcional). Fonte única do grau.
  const studentBeltIsBlack = isBlackBelt(studentBelt);
  const studentBlackBeltManualDegree = studentBlackBeltManual.trim() === ''
    ? null
    : Math.max(0, Math.min(9, Math.floor(Number(studentBlackBeltManual) || 0)));
  const studentAutoBlackDegree = studentBeltIsBlack
    ? (getBlackBeltProgress(studentBlackBeltDate)?.degree ?? 0)
    : 0;
  const studentBlackBeltPreview = studentBeltIsBlack
    ? getBlackBeltProgress(studentBlackBeltDate, undefined, studentBlackBeltManualDegree)
    : null;

  useEffect(() => {
    if (!studentBeltOptions.length) {
      return;
    }

    if (!studentBeltOptions.some((entry) => entry.value === studentBelt)) {
      setStudentBelt(studentBeltOptions[0].value);
      setStudentGrade(0);
    }
  }, [studentBelt, studentBeltOptions]);

  async function handleApproveSuggested() {
    if (approveBusy) return;
    if (!graduationRequest || !onApproveGraduationRequest) {
      return;
    }

    setApproveBusy(true);
    setFeedback('');
    setError('');

    try {
      await onApproveGraduationRequest(graduationRequest.id);
      setFeedback(t('Graduação aprovada com sucesso.'));
    } catch (submitError) {
      setError(submitError instanceof Error ? submitError.message : t('Não foi possível aprovar a graduação.'));
    } finally {
      setApproveBusy(false);
      setApproveConfirmOpen(false);
    }
  }

  async function handleSaveManual(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();

    if (!onUpdateStudentBeltGrade) {
      return;
    }

    setSaveBusy(true);
    setFeedback('');
    setError('');

    try {
      // Faixa preta: grau por tempo (data da preta) + override manual. Fora da preta, envia
      // "aulas no grau atual" (gradeProgress) e o backend calcula marco + bonus pela contagem real.
      const effectiveGrade = studentBeltIsBlack ? (studentBlackBeltPreview?.degree ?? 0) : studentGrade;
      await onUpdateStudentBeltGrade({
        userId: student.id,
        belt: studentBelt,
        grade: effectiveGrade,
        stripes: effectiveGrade,
        kidsCategory: studentTrack === 'Kids' ? studentKidsCategory : '',
        gradeProgress: studentBeltIsBlack ? undefined : gradeCurrentClasses,
        blackBeltDate: studentBeltIsBlack ? (studentBlackBeltDate || undefined) : undefined,
        blackBeltDegreeManual: studentBeltIsBlack ? studentBlackBeltManualDegree : undefined,
      });
      setFeedback(t('Graduação do aluno atualizada com sucesso.'));
    } catch (submitError) {
      setError(submitError instanceof Error ? submitError.message : t('Não foi possível atualizar a graduação.'));
    } finally {
      setSaveBusy(false);
    }
  }

  async function handleDeactivate() {
    if (!onDeactivateStudent) return;
    if (!(await confirm({
      title: t('Desativar aluno'),
      message: t('Desativar {name}? O aluno não poderá mais acessar o aplicativo.', { name: student.name }),
      confirmLabel: t('Desativar'),
      tone: 'danger',
    }))) return;
    setDeactivateBusy(true);
    setFeedback('');
    setError('');
    try {
      await onDeactivateStudent(student.id);
      setFeedback(t('Aluno desativado. O acesso foi bloqueado.'));
    } catch (err) {
      setError(err instanceof Error ? err.message : t('Não foi possível desativar o aluno.'));
    } finally {
      setDeactivateBusy(false);
    }
  }

  async function handleActivate() {
    if (!onActivateStudent) return;
    setDeactivateBusy(true);
    setFeedback('');
    setError('');
    try {
      await onActivateStudent(student.id);
      setFeedback(t('Aluno reativado com sucesso.'));
    } catch (err) {
      setError(err instanceof Error ? err.message : t('Não foi possível reativar o aluno.'));
    } finally {
      setDeactivateBusy(false);
    }
  }

  async function handlePhotoUpload(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0] ?? null;
    if (!file || !onAdminUpdateStudentPhoto) return;
    setPhotoBusy(true);
    setPhotoFeedback('');
    setPhotoError('');
    try {
      await onAdminUpdateStudentPhoto({ userId: student.id, photoFile: file });
      setPhotoFeedback(t('Foto atualizada com sucesso.'));
    } catch (err) {
      setPhotoError(err instanceof Error ? err.message : t('Não foi possível salvar a foto.'));
    } finally {
      setPhotoBusy(false);
      event.target.value = '';
    }
  }

  async function handleSaveFullProfile(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!onAdminUpdateStudentProfile && !onAdminUpdateStudentTimeline) return;

    const emailTrimmed = profileEmail.trim();
    const emailChanged =
      !!emailTrimmed && emailTrimmed.toLowerCase() !== (student.email ?? '').toLowerCase();
    if (
      emailChanged
      && !(await confirm({
        title: t('Alterar e-mail'),
        message: `${t('Alterar o e-mail de {name} para "{email}"?', { name: student.name, email: emailTrimmed })}\n\n`
          + t('O aluno passará a entrar no app com este novo e-mail.'),
        confirmLabel: t('Alterar e-mail'),
      }))
    ) {
      return;
    }

    setProfileBusy(true);
    setFeedback('');
    setError('');

    try {
      if (onAdminUpdateStudentProfile) {
        await onAdminUpdateStudentProfile({
          userId: student.id,
          firstName: profileFirstName.trim() || undefined,
          lastName: profileLastName.trim() || undefined,
          phone: profilePhone.trim() || undefined,
          cpf: profileCpf.trim() || undefined,
          birthDate: profileBirthDate || undefined,
          email: emailTrimmed || undefined,
          isCompetitor: profileIsCompetitor,
        });
      }

      if (onAdminUpdateStudentTimeline) {
        await onAdminUpdateStudentTimeline({
          userId: student.id,
          trainingStartDate: editTrainingStartDate || undefined,
          lastGraduationDateOverride: editLastGraduationDate || undefined,
          lastStripeDateOverride: editLastStripeDate || undefined,
        });
      }

      if (onSetStudentAttendanceBonus) {
        await onSetStudentAttendanceBonus({ userId: student.id, attendanceCountBonus: attendanceBonus });
      }

      setFeedback(t('Dados do aluno atualizados com sucesso.'));
    } catch (submitError) {
      setError(submitError instanceof Error ? submitError.message : t('Não foi possível salvar os dados.'));
    } finally {
      setProfileBusy(false);
    }
  }

  const latestGraduationIso = liveGraduations[0]?.promotedAt?.toDate?.()?.toISOString();
  const timelineLastGraduation = student.lastGraduationDateOverride ?? latestGraduationIso;
  const timelineLastStripeDate = student.lastStripeDateOverride ?? latestGraduationIso;

  return (
    <div className="view-shell">
      <div className="flex items-center gap-4">
        <button type="button" onClick={onBack} className="app-button app-button--ghost app-button--icon">
          <ArrowLeft size={18} />
        </button>
        <div>
          <p className="app-section-label">{t('Perfil do aluno')}</p>
          <h1 className="text-2xl font-bold">{student.name}</h1>
        </div>
      </div>

      <section className="app-panel app-panel--hero app-panel-pad text-center">
        <div className="flex justify-center">
          <AvatarWithBelt
            avatar={student.avatar}
            name={student.name}
            belt={student.belt}
            stripes={savedStudentBlackBelt ? savedStudentBlackBelt.degree : student.stripes}
            size="lg"
            blackBelt={savedStudentBlackBelt}
          />
        </div>
        {onAdminUpdateStudentPhoto ? (
          <>
            <button
              type="button"
              onClick={() => photoInputRef.current?.click()}
              disabled={photoBusy}
              className="app-button app-button--ghost mt-4"
            >
              {photoBusy ? (
                <span className="h-4 w-4 animate-spin rounded-full border-2 border-current border-t-transparent" />
              ) : (
                <Camera size={16} />
              )}
              {photoBusy ? t('Enviando...') : t('Alterar foto')}
            </button>
            <input
              ref={photoInputRef}
              type="file"
              accept="image/*"
              className="hidden"
              onChange={handlePhotoUpload}
            />
          </>
        ) : null}
        {photoFeedback ? <p className="mt-2 text-xs text-green-500">{photoFeedback}</p> : null}
        {photoError ? <p className="mt-2 text-xs text-red-500">{photoError}</p> : null}
        <h2 className="mt-4 text-3xl font-bold">{student.name}</h2>
        <p className="mt-2 text-sm text-[color:var(--text-muted)]">{t(student.type)} - {t('{age} anos', { age })}</p>

        {(onDeactivateStudent || onActivateStudent) ? (
          <div className="mt-4 flex justify-center">
            <div className="app-segment" role="radiogroup" aria-label={t('Status do aluno')}>
              <button
                type="button"
                role="radio"
                aria-checked={student.status !== 'suspended'}
                onClick={() => { if (student.status === 'suspended') void handleActivate(); }}
                disabled={deactivateBusy || (student.status === 'suspended' && !onActivateStudent)}
                className={`app-segment__button student-status-toggle__active ${student.status !== 'suspended' ? 'is-active' : ''}`}
              >
                {deactivateBusy && student.status === 'suspended'
                  ? <span className="h-4 w-4 animate-spin rounded-full border-2 border-current border-t-transparent" />
                  : <UserCheck size={16} />}
                {t('Ativo')}
              </button>
              <button
                type="button"
                role="radio"
                aria-checked={student.status === 'suspended'}
                onClick={() => { if (student.status !== 'suspended') void handleDeactivate(); }}
                disabled={deactivateBusy || (student.status !== 'suspended' && !onDeactivateStudent)}
                className={`app-segment__button student-status-toggle__inactive ${student.status === 'suspended' ? 'is-active' : ''}`}
              >
                {deactivateBusy && student.status !== 'suspended'
                  ? <span className="h-4 w-4 animate-spin rounded-full border-2 border-current border-t-transparent" />
                  : <UserX size={16} />}
                {t('Inativo')}
              </button>
            </div>
          </div>
        ) : (
          <div className="mt-3 flex justify-center">
            <span className={`app-badge ${student.status === 'suspended' ? 'app-badge--danger' : 'app-badge--muted'}`}>
              {student.status === 'suspended' ? t('Inativo') : t('Ativo')}
            </span>
          </div>
        )}

        <div className="app-panel app-panel--soft mt-6 px-4 py-4">
          <div className="flex items-center justify-center gap-2 text-sm text-[color:var(--text-muted)]">
            <Mail size={16} />
            {student.email}
          </div>
        </div>

        {student.status === 'suspended' ? (
          <div className="app-alert app-alert--error mt-4 flex items-center gap-2">
            <UserX size={16} />
            {t('Conta desativada — este aluno não pode acessar o aplicativo.')}
          </div>
        ) : null}
      </section>

      {onAdminUpdateStudentPhoto && student.status !== 'suspended' ? (
        <section className="app-panel app-panel-pad space-y-4">
          <h2 className="text-xl font-bold">{t('Reconhecimento facial')}</h2>
          <FacePhotoPanel
            key={student.id}
            studentId={student.id}
            photoCount={student.facePhotoCount ?? 0}
            birthDate={student.birthDate}
            kidsCategory={student.kidsCategory}
          />
        </section>
      ) : null}

      {(onAdminUpdateStudentProfile || onAdminUpdateStudentTimeline) ? (
        <form onSubmit={handleSaveFullProfile} className="space-y-6">
          <section className="app-panel app-panel-pad">
            <div className="flex items-center gap-3">
              <div className="app-icon-shell">
                <UserIcon size={18} />
              </div>
              <div>
                <p className="app-section-label">{t('Dados pessoais')}</p>
                <h2 className="text-xl font-bold">{t('Informações cadastrais')}</h2>
              </div>
            </div>

            <div className="mt-6 app-grid-2">
              <label className="app-field">
                <span className="app-field__label">{t('Nome')}</span>
                <input
                  type="text"
                  value={profileFirstName}
                  onChange={(e) => setProfileFirstName(e.target.value)}
                  className="app-input"
                  placeholder={t('Nome')}
                />
              </label>

              <label className="app-field">
                <span className="app-field__label">{t('Sobrenome')}</span>
                <input
                  type="text"
                  value={profileLastName}
                  onChange={(e) => setProfileLastName(e.target.value)}
                  className="app-input"
                  placeholder={t('Sobrenome')}
                />
              </label>

              <label className="app-field">
                <span className="app-field__label">{t('Telefone')}</span>
                <input
                  type="tel"
                  value={profilePhone}
                  onChange={(e) => setProfilePhone(e.target.value)}
                  className="app-input"
                  placeholder="(11) 99999-9999"
                />
              </label>

              <label className="app-field">
                <span className="app-field__label">CPF</span>
                <input
                  type="text"
                  value={profileCpf}
                  onChange={(e) => setProfileCpf(e.target.value)}
                  className="app-input"
                  placeholder="000.000.000-00"
                />
              </label>

              <label className="app-field">
                <span className="app-field__label">{t('Data de nascimento')}</span>
                <DateField value={profileBirthDate} onChange={setProfileBirthDate} />
              </label>

              <label className="app-field">
                <span className="app-field__label">{t('E-mail')}</span>
                <input
                  type="email"
                  value={profileEmail}
                  onChange={(e) => setProfileEmail(e.target.value)}
                  className="app-input"
                  placeholder="aluno@email.com"
                />
                <span className="app-field__hint">{t('Alterar o e-mail muda o login do aluno: ele passará a entrar com o novo e-mail.')}</span>
              </label>
            </div>

            <label className="mt-4 flex items-center gap-3 cursor-pointer">
              <input
                type="checkbox"
                checked={profileIsCompetitor}
                onChange={(e) => setProfileIsCompetitor(e.target.checked)}
                className="h-4 w-4 rounded"
              />
              <span className="text-sm font-medium">{t('Aluno competidor')}</span>
            </label>
          </section>

          <section className="app-panel app-panel-pad">
            <div className="flex items-center gap-3">
              <div className="app-icon-shell">
                <Calendar size={18} />
              </div>
              <div>
                <p className="app-section-label">{t('Histórico')}</p>
                <h2 className="text-xl font-bold">{t('Datas da linha do tempo')}</h2>
              </div>
            </div>

            <p className="mt-4 text-sm text-[color:var(--text-muted)]">
              {t('Corrija as datas que aparecem na linha do tempo do aluno. Util para alunos cadastrados depois de ja terem iniciado os treinos.')}
            </p>

            <div className="mt-6 space-y-4">
              <label className="app-field">
                <span className="app-field__label">{t('Início dos treinos')}</span>
                <DateField value={editTrainingStartDate} onChange={setEditTrainingStartDate} />
                <span className="app-field__hint">{t('Data real em que o aluno começou a treinar na academia')}</span>
              </label>

              <label className="app-field">
                <span className="app-field__label">{isBlackBelt(student.belt) ? t('Data da faixa preta') : t('Última graduação')}</span>
                <DateField value={editLastGraduationDate} onChange={setEditLastGraduationDate} />
                <span className="app-field__hint">
                  {isBlackBelt(student.belt)
                    ? t('Data em que recebeu a preta — define o grau por tempo (IBJJF) e o número de graus.')
                    : t('Substitui a data calculada automaticamente pelo sistema')}
                </span>
              </label>

              <label className="app-field">
                <span className="app-field__label">{t('Último grau recebido')}</span>
                <DateField value={editLastStripeDate} onChange={setEditLastStripeDate} />
                <span className="app-field__hint">{t('Substitui a data calculada automaticamente pelo sistema')}</span>
              </label>

              {onSetStudentAttendanceBonus ? (
                <label className="app-field">
                  <span className="app-field__label">{t('Aulas anteriores')}</span>
                  <input
                    type="number"
                    min={0}
                    value={attendanceBonus}
                    onChange={(e) => setAttendanceBonus(Math.max(0, Math.floor(Number(e.target.value) || 0)))}
                    className="app-input"
                  />
                  <span className="app-field__hint">{t('Aulas realizadas antes do cadastro no sistema')}</span>
                </label>
              ) : null}
            </div>
          </section>

          <button type="submit" disabled={profileBusy} className="app-button app-button--gold">
            <Save size={16} />
            {profileBusy ? t('Salvando...') : t('Salvar dados do aluno')}
          </button>
        </form>
      ) : null}

      {viewerRole === 'superadmin' && academies && academies.length > 0 && onAdminSetUserMemberships ? (
        <section className="app-panel app-panel-pad">
          <p className="app-section-label">{t('Unidades autorizadas')}</p>
          <h2 className="text-xl font-bold mt-1">{t('Acesso às unidades')}</h2>
          <p className="mt-2 text-sm text-[color:var(--text-muted)]">
            {t('Marque as unidades que este aluno pode acessar. Lembre-se de clicar em')} <strong>{t('Salvar unidades')}</strong> {t('ao final — as alterações só são aplicadas após confirmação.')}
          </p>
          {membershipsError ? (
            <div className="app-alert app-alert--error mt-3">{membershipsError}</div>
          ) : null}
          {membershipsDirty && !membershipsBusy ? (
            <div className="app-alert app-alert--warning mt-3">
              {t('Você tem alterações não salvas.')}
            </div>
          ) : null}
          <div className="mt-4 flex flex-col gap-2">
            {academies.map((academy) => (
              <label key={academy.id} className="flex items-center gap-3 cursor-pointer">
                <input
                  type="checkbox"
                  checked={selectedMemberships.includes(academy.id)}
                  disabled={membershipsBusy}
                  onChange={(event) => toggleMembership(academy.id, event.target.checked)}
                  className="h-4 w-4 rounded"
                />
                <span className="text-sm font-medium">{academy.name}</span>
                {academy.id === student.branchId ? (
                  <span className="app-badge app-badge--muted">{t('Unidade ativa')}</span>
                ) : null}
              </label>
            ))}
          </div>
          <div className="mt-4 flex flex-wrap gap-3">
            <button
              type="button"
              disabled={membershipsBusy || selectedMemberships.length === 0 || !membershipsDirty}
              onClick={() => void confirmAndSubmitMemberships()}
              className="app-button app-button--gold app-button--small"
            >
              {membershipsBusy ? t('Salvando...') : t('Salvar unidades')}
            </button>
            <button
              type="button"
              disabled={membershipsBusy || !membershipsDirty}
              onClick={() => {
                setSelectedMemberships(initialMemberships);
                setMembershipsError('');
              }}
              className="app-button app-button--ghost app-button--small"
            >
              {t('Cancelar')}
            </button>
          </div>
        </section>
      ) : null}

      {graduationRequest ? (
        <section className="app-panel app-panel-pad">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div>
              <p className="app-section-label">{t('Graduação pendente')}</p>
              <h2 className="text-xl font-bold">{t('Aprovação sugerida pela progressão')}</h2>
              <p className="mt-2 text-sm text-[color:var(--text-muted)]">
                {graduationRequest.remainingClasses <= 0
                  ? t('A meta já foi atingida e o aluno aguarda sua aprovação.')
                  : t('Falta {count} presença para liberar a avaliação formal.', { count: graduationRequest.remainingClasses })}
              </p>
            </div>
            <span className="app-badge app-badge--gold">{graduationRequest.targetType === 'belt' ? t('Faixa') : t('Grau')}</span>
          </div>

          <div className="mt-5 flex flex-wrap gap-2">
            <span className="app-badge app-badge--muted">{t('Atual: {belt} • {count} grau(s)', { belt: beltLabel(graduationRequest.currentBelt), count: graduationRequest.currentStripes })}</span>
            <span className="app-badge app-badge--muted">{t('Próximo passo: {target}', { target: graduationTargetLabel(graduationRequest) })}</span>
            <span className="app-badge app-badge--muted">
              {graduationRequest.remainingClasses <= 0 ? t('Meta atingida') : t('Restam {count} aula(s)', { count: graduationRequest.remainingClasses })}
            </span>
          </div>

          {onApproveGraduationRequest ? (
            <div className="mt-5 flex flex-wrap gap-3">
              <button
                type="button"
                onClick={() => setApproveConfirmOpen(true)}
                disabled={approveBusy}
                className="app-button app-button--green"
              >
                <CheckCircle2 size={16} />
                {approveBusy ? t('Aprovando...') : t('Aprovar próxima graduação')}
              </button>
            </div>
          ) : null}
        </section>
      ) : null}

      {approveConfirmOpen && graduationRequest && onApproveGraduationRequest ? (
        <div
          className="fixed inset-0 z-[90] flex items-end justify-center bg-black/60 sm:items-center"
          onClick={() => { if (!approveBusy) setApproveConfirmOpen(false); }}
        >
          <div
            className="app-panel app-panel-pad app-sheet-modal w-full max-w-xl rounded-b-none sm:rounded-[1.8rem]"
            onClick={(event) => event.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-3">
                <div className="app-icon-shell" style={{ color: '#f59e0b' }}>
                  <AlertTriangle size={18} />
                </div>
                <h2 className="text-xl font-bold">{t('Confirmar graduação')}</h2>
              </div>
              <button
                type="button"
                onClick={() => setApproveConfirmOpen(false)}
                disabled={approveBusy}
                className="app-button app-button--ghost app-button--icon"
              >
                <X size={18} />
              </button>
            </div>

            <div className="mt-6 app-list-card">
              <p className="text-sm font-semibold">{student.name}</p>
              <p className="mt-2 text-sm text-[color:var(--text-muted)]">
                {t('Promover para')} <strong>{graduationTargetLabel(graduationRequest)}</strong>? {t('Esta ação não pode ser desfeita.')}
              </p>
            </div>

            <div className="mt-6 flex gap-3">
              <button
                type="button"
                onClick={() => setApproveConfirmOpen(false)}
                disabled={approveBusy}
                className="app-button app-button--ghost flex-1"
              >
                {t('Cancelar')}
              </button>
              <button
                type="button"
                onClick={() => void handleApproveSuggested()}
                disabled={approveBusy}
                className="app-button app-button--green flex-1"
              >
                <CheckCircle2 size={14} />
                {approveBusy ? t('Aprovando...') : t('Confirmar')}
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {(feedback || error) ? (
        <section className="space-y-3">
          {feedback ? <div className="app-alert app-alert--success">{feedback}</div> : null}
          {error ? <div className="app-alert app-alert--error">{error}</div> : null}
        </section>
      ) : null}

      {onUpdateStudentBeltGrade ? (
        <form onSubmit={handleSaveManual} className="app-panel app-panel-pad">
          <div className="flex items-center gap-3">
            <div className="app-icon-shell">
              <Save size={18} />
            </div>
            <div>
              <p className="app-section-label">{t('Graduação manual')}</p>
              <h2 className="text-xl font-bold">{t('Adiantar ou ajustar faixa e grau')}</h2>
            </div>
          </div>

          <div className="mt-6 app-grid-2">
            <label className="app-field">
              <span className="app-field__label">{t('Faixa')}</span>
              <select value={studentBelt} onChange={(event) => handleStudentBeltChange(event.target.value)} className="app-select">
                {studentBeltOptions.map((entry) => (
                  <option key={entry.value} value={entry.value}>{entry.label}</option>
                ))}
              </select>
              {canUseAdultGraduation ? (
                <span className="app-field__hint">{t('Aluno liberado para faixas adultas pelo ano em que completa 16.')}</span>
              ) : null}
            </label>

            {studentBeltIsBlack ? (
              <>
                <label className="app-field">
                  <span className="app-field__label">{t('Data da faixa preta')}</span>
                  <DateField value={studentBlackBeltDate} onChange={setStudentBlackBeltDate} />
                  <span className="app-field__hint">
                    {studentBlackBeltPreview
                      ? `${studentBlackBeltPreview.label} · ${studentBlackBeltPreview.years === 1 ? t('1 ano de faixa preta') : t('{years} anos de faixa preta', { years: studentBlackBeltPreview.years })}${studentBlackBeltPreview.styleNote ? ` (${studentBlackBeltPreview.styleNote})` : ''}.`
                      : t('Informe a data em que recebeu a preta para calcular o grau por tempo (IBJJF).')}
                  </span>
                </label>

                <label className="app-field">
                  <span className="app-field__label">{t('Grau manual (opcional)')}</span>
                  <input
                    type="number"
                    min={0}
                    max={9}
                    value={studentBlackBeltManual}
                    onChange={(event) => setStudentBlackBeltManual(
                      event.target.value === '' ? '' : String(Math.max(0, Math.min(9, Math.floor(Number(event.target.value) || 0)))),
                    )}
                    className="app-input"
                    placeholder={t('Automático ({degree}º)', { degree: studentAutoBlackDegree })}
                  />
                  <span className="app-field__hint">{t('Deixe vazio para usar o grau automático pela data. Preencha só para ajustar manualmente.')}</span>
                </label>
              </>
            ) : (
              <label className="app-field">
                <span className="app-field__label">{t('Grau')}</span>
                <input
                  type="number"
                  min={0}
                  value={studentGrade}
                  onChange={(event) => {
                    setStudentGrade(Math.max(0, Math.floor(Number(event.target.value) || 0)));
                    setGradeCurrentClasses(0);
                  }}
                  className="app-input"
                />
              </label>
            )}

            {!studentBeltIsBlack && progression.classesPerStripe > 0 ? (
              <label className="app-field">
                <span className="app-field__label">{t('Aulas no grau atual')}</span>
                <input
                  type="number"
                  min={0}
                  max={progression.classesPerStripe}
                  value={gradeCurrentClasses}
                  onChange={(event) => setGradeCurrentClasses(
                    Math.max(0, Math.min(progression.classesPerStripe, Math.floor(Number(event.target.value) || 0))),
                  )}
                  className="app-input"
                />
                <span className="app-field__hint">{t('Quantas aulas o aluno já tem no grau atual (0 reinicia o grau)')}</span>
              </label>
            ) : null}

            {studentTrack === 'Kids' ? (
              <label className="app-field md:col-span-2">
                <span className="app-field__label">{t('Categoria kids')}</span>
                <select
                  value={studentKidsCategory}
                  onChange={(event) => setStudentKidsCategory(event.target.value as KidsCategory | '')}
                  className="app-select"
                >
                  <option value="">{t('Inferir pela idade')}</option>
                  {KIDS_CATEGORIES.map((entry) => (
                    <option key={entry.value} value={entry.value}>{entry.label}</option>
                  ))}
                </select>
                <span className="app-field__hint">
                  {studentKidsCategory
                    ? t('Categoria atual: {category}', { category: kidsCategoryLabel(studentKidsCategory) })
                    : t('Categoria sugerida: {category}', { category: kidsCategoryLabel(inferredKidsCategory) })}
                </span>
              </label>
            ) : null}
          </div>

          <button type="submit" disabled={saveBusy} className="app-button app-button--gold mt-6">
            <Save size={16} />
            {saveBusy ? t('Salvando...') : t('Salvar graduação do aluno')}
          </button>
        </form>
      ) : null}


      {commitment ? (
        <section className="app-panel app-panel-pad">
          <CommitmentBar commitment={commitment} title={t('Comprometimento do aluno')} />
        </section>
      ) : null}

      <section className="app-panel app-panel-pad">
        <div className="flex items-center gap-3">
          <div className="app-icon-shell">
            <TrendingUp size={18} />
          </div>
          <div>
            <p className="app-section-label">{t('Progresso')}</p>
            <h2 className="text-xl font-bold">{t('Avanço atual')}</h2>
          </div>
        </div>

        <div className="mt-6 space-y-6">
          <div>
            <ProgressBar current={gradeDisplayProgress} total={gradeDisplayTotal} />
            <p className="mt-3 text-sm text-[color:var(--text-muted)]">
              {gradeDisplayTotal > 0
                ? t('Progresso real para o próximo grau: {current}/{total} aulas', { current: gradeDisplayProgress, total: gradeDisplayTotal })
                : t('Próximo grau: progressão manual')}
            </p>
          </div>
          <div>
            <ProgressBar current={beltProgress} total={beltTotal} color="bg-gold" />
            <p className="mt-3 text-sm text-[color:var(--text-muted)]">
              {beltTotal > 0
                ? t('Progresso real para a próxima faixa: {current}/{total} aulas', { current: beltProgress, total: beltTotal })
                : t('Próxima faixa: progressão manual')}
            </p>
          </div>
          <p className="text-xs text-[color:var(--text-soft)]">
            {progression.classesPerStripe > 0
              ? (progression.beltTotal > 0
                ? t('Regra oficial da faixa {belt}: {perStripe} aulas por grau / {beltTotal} aulas para a próxima faixa.', { belt: beltLabel(progression.currentBelt), perStripe: progression.classesPerStripe, beltTotal: progression.beltTotal })
                : t('Regra oficial da faixa {belt}: {perStripe} aulas por grau.', { belt: beltLabel(progression.currentBelt), perStripe: progression.classesPerStripe }))
              : t('Regra oficial da faixa {belt}: progressão manual.', { belt: beltLabel(progression.currentBelt) })}
          </p>
        </div>
      </section>

      <section className="app-panel app-panel-pad">
        <div className="flex items-center gap-3">
          <div className="app-icon-shell">
            <Calendar size={18} />
          </div>
          <div className="min-w-0 flex-1">
            <p className="app-section-label">{t('Histórico')}</p>
            <h2 className="text-xl font-bold">{t('Aulas frequentadas')}</h2>
            <p className="mt-1 text-xs text-[color:var(--text-soft)]">
              {filteredAttendances.length === 1 ? t('1 aula no período selecionado') : t('{count} aulas no período selecionado', { count: filteredAttendances.length })}
            </p>
          </div>
        </div>

        <div className="mt-5">
          <div className="app-segment flex flex-wrap gap-2" role="tablist" aria-label={t('Período do histórico de aulas')}>
            {([
              { value: 'week', label: t('7 dias') },
              { value: 'month', label: t('Mês') },
              { value: '3months', label: t('3 meses') },
              { value: 'all', label: t('Todos') },
              { value: 'custom', label: t('Personalizado') },
            ] as Array<{ value: AttendancePeriodPreset; label: string }>).map((option) => (
              <button
                key={option.value}
                type="button"
                role="tab"
                aria-selected={historyPeriod === option.value}
                onClick={() => setHistoryPeriod(option.value)}
                className={`app-segment__button ${historyPeriod === option.value ? 'is-active' : ''}`}
              >
                {option.label}
              </button>
            ))}
          </div>
        </div>

        <div className="mt-4">
          <button
            type="button"
            onClick={() => setHistoryAdvancedOpen((value) => !value)}
            className="app-button app-button--ghost app-button--small"
            aria-expanded={historyAdvancedOpen}
          >
            <Filter size={14} />
            {t('Mais filtros')}
            {historyAdvancedOpen ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
          </button>
        </div>

        {historyAdvancedOpen ? (
          <div className="mt-4 space-y-4">
            <label className="app-field">
              <span className="app-field__label">{t('Nome da aula')}</span>
              <select
                value={historyClassTitle}
                onChange={(event) => setHistoryClassTitle(event.target.value)}
                className="app-select"
                disabled={availableClassTitles.length === 0}
              >
                <option value="">{t('Todas as aulas')}</option>
                {availableClassTitles.map((title) => (
                  <option key={title} value={title}>{title}</option>
                ))}
              </select>
              {availableClassTitles.length === 0 ? (
                <span className="app-field__hint">{t('Nenhum nome de aula disponível para este aluno ainda.')}</span>
              ) : null}
            </label>

            {historyPeriod === 'custom' ? (
              <div className="app-grid-2">
                <label className="app-field">
                  <span className="app-field__label">{t('De')}</span>
                  <DateField value={historyCustomFrom} onChange={setHistoryCustomFrom} />
                </label>
                <label className="app-field">
                  <span className="app-field__label">{t('Até')}</span>
                  <DateField value={historyCustomTo} onChange={setHistoryCustomTo} />
                </label>
              </div>
            ) : null}

            <button
              type="button"
              onClick={() => setHistorySortDir((value) => (value === 'desc' ? 'asc' : 'desc'))}
              className="app-button app-button--ghost app-button--small"
            >
              {historySortDir === 'desc' ? <ArrowDown size={14} /> : <ArrowUp size={14} />}
              {historySortDir === 'desc' ? t('Mais recentes primeiro') : t('Mais antigas primeiro')}
            </button>
          </div>
        ) : null}

        <div className="mt-5 app-list">
          {visibleAttendances.length === 0 ? (
            <div className="app-empty">{t('Nenhuma aula encontrada no período selecionado.')}</div>
          ) : (
            visibleAttendances.map((attendance) => {
              const classInfo = classesById.get(attendance.classId);
              const refDate = resolveAttendanceDate(attendance, classInfo?.scheduledStart);
              const dateLabel = refDate ? refDate.toLocaleString(getLocale(), { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : t('Sem data');
              const counts = attendance.countsAsAttendance ?? true;
              const notCountedLabel = nonCountingReasonLabel(attendance.nonCountingReason);
              return (
                <div key={attendance.id} className="app-list-card flex items-start gap-4">
                  <div className="app-icon-shell">
                    {attendance.checkInMethod === 'qr' ? <QrCode size={16} /> : <UserCheck size={16} />}
                  </div>
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-bold truncate">{classInfo?.title ?? t('Aula da academia')}</p>
                    <p className="mt-1 text-xs text-[color:var(--text-soft)]">{dateLabel}</p>
                    <div className="mt-2 flex flex-wrap gap-2">
                      <span className="app-badge app-badge--muted">{attendanceCheckInMethodLabel(attendance.checkInMethod)}</span>
                      {classInfo?.professorName ? (
                        <span className="app-badge app-badge--muted">{t('Prof. {name}', { name: classInfo.professorName })}</span>
                      ) : null}
                      {!counts ? (
                        <span className="app-badge app-badge--muted">
                          {notCountedLabel ? `${t('Não computada')} · ${notCountedLabel}` : t('Não computada')}
                        </span>
                      ) : null}
                    </div>
                  </div>
                </div>
              );
            })
          )}
        </div>

        {filteredAttendances.length > historyVisibleCount ? (
          <div className="mt-4">
            <button
              type="button"
              onClick={() => setHistoryVisibleCount((value) => value + ATTENDANCE_PAGE_SIZE)}
              className="app-button app-button--ghost app-button--block"
            >
              {t('Carregar mais ({count} restantes)', { count: filteredAttendances.length - historyVisibleCount })}
            </button>
          </div>
        ) : null}
      </section>

      {student.videos && student.videos.length > 0 ? (
        <section className="app-panel app-panel-pad">
          <div className="flex items-center gap-3">
            <div className="app-icon-shell">
              <Video size={18} />
            </div>
            <div>
              <p className="app-section-label">{t('Vídeos')}</p>
              <h2 className="text-xl font-bold">{t('Arquivo de vídeos')}</h2>
            </div>
          </div>

          <div className="mt-6 app-list">
            {student.videos.map((video) => (
              <div key={video.id} className="app-list-card">
                <AppVideoContent
                  title={video.title}
                  sourceUrl={video.url}
                  sourceKind={video.sourceKind}
                />
                <div className="mt-4">
                  <div className="flex flex-wrap items-center gap-2">
                    <p className="text-sm font-bold">{video.title}</p>
                    <span className="app-badge app-badge--muted">
                      {video.origin === 'submission' ? t('Enviado pelo aluno') : t('Luta oficial')}
                    </span>
                  </div>
                  <p className="mt-1 text-xs text-[color:var(--text-soft)]">{video.date}</p>
                </div>
              </div>
            ))}
          </div>
        </section>
      ) : null}

      <section className="app-panel app-panel-pad">
        <div className="flex items-center gap-3">
          <div className="app-icon-shell">
            <Clock size={18} />
          </div>
          <div>
            <p className="app-section-label">{t('Histórico')}</p>
            <h2 className="text-xl font-bold">{t('Linha do tempo')}</h2>
          </div>
        </div>

        <div className="mt-6 app-list">
          <div className="app-list-card flex items-start gap-4">
            <div className="app-icon-shell">
              <Calendar size={16} />
            </div>
            <div>
              <p className="text-sm font-bold">{t('Início dos treinos')}</p>
              <p className="mt-1 text-xs text-[color:var(--text-soft)]">{formatDate(student.startDate)}</p>
            </div>
          </div>

          <div className="app-list-card flex items-start gap-4">
            <div className="app-icon-shell">
              <Award size={16} />
            </div>
            <div>
              <p className="text-sm font-bold">{t('Última graduação')}</p>
              <p className="mt-1 text-xs text-[color:var(--text-soft)]">{formatDate(timelineLastGraduation)}</p>
            </div>
          </div>

          <div className="app-list-card flex items-start gap-4">
            <div className="app-icon-shell">
              <TrendingUp size={16} />
            </div>
            <div>
              <p className="text-sm font-bold">{t('Último grau recebido')}</p>
              <p className="mt-1 text-xs text-[color:var(--text-soft)]">{formatDate(timelineLastStripeDate)}</p>
            </div>
          </div>
        </div>
      </section>
    </div>
  );
};

export default StudentDetailView;
