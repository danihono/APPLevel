// Galeria do redesign: http://localhost:3000/?preview=redesign (desenvolvimento) e o build de
// demonstracao para o cliente (`npm run build:demo`). index.tsx so carrega este arquivo nesses dois
// casos. Simula a visao do aluno e a do professor com dados ficticios, sem login e sem gravar nada.
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Timestamp } from 'firebase/firestore';
import Layout from '../components/Layout';
import CheckInScreen from '../components/redesign/CheckInScreen';
import SignupWizard from '../components/redesign/SignupWizard';
import { RedesignShellProvider, type RedesignShellValue } from '../components/redesign/ShellContext';
import GraduationCelebrationModal from '../components/GraduationCelebrationModal';
import { LoadingScreen } from '../components/LoadingScreen';
import CalendarView from '../views/CalendarView';
import EvolutionView from '../views/EvolutionView';
import HomeView from '../views/HomeView';
import LearningHubView from '../views/LearningHubView';
import ManagementView from '../views/ManagementView';
import NotificationsView from '../views/NotificationsView';
import ProfileView from '../views/ProfileView';
import StaffDashboardView from '../views/StaffDashboardView';
import StudentsView from '../views/StudentsView';
import SuperadminDashboardView from '../views/SuperadminDashboardView';
import ControleTotalView from '../views/ControleTotalView';
import { getBeltOptions, getUserProgressionSummary, inferKidsCategoryFromBirthDate, inferTrainingTypeFromBirthDate, kidsCategoryLabel } from '../beltCatalog';
import { resolveMonthlyCommitment } from '../commitmentScale';
import { previewNonCountingReason } from '../classRules';
import { toUiUser } from '../services/firebase/adapters';
import type { FirestoreEntity } from '../services/firebase/data';
import type { AttendanceRecord, ClassRecord, ClassRsvpRecord, UserRecord } from '../services/firebase/models';
import type { FocusPeriodPreset } from '../calendarUtils';
import { UserRole } from '../types';
import { SUPPORTED_LANGUAGES, t, useI18n } from '../i18n';
import { publicAsset } from '../publicAsset';
import {
  ACADEMY_ID,
  TODAY_EVENING_CLASS_ID,
  previewAcademy,
  previewAcademyAttendances,
  previewAttendanceRequests,
  previewBroadcasts,
  previewClasses,
  previewCompetitions,
  previewFights,
  previewGraduationRequests,
  previewGraduations,
  previewHistoryClasses,
  previewJoinRequests,
  previewLearningBlocks,
  previewLearningCourses,
  previewLearningLessons,
  previewLearningProgress,
  previewLearningQuizzes,
  previewLearningTracks,
  previewNotifications,
  previewProfessor,
  previewStudent,
  previewStudentAttendances,
  previewUsers,
} from './previewData';
import {
  saAcademies,
  saAttendancesFor,
  saClassesFor,
  saCompetitions,
  saDailyTrainingSnapshot,
  saFinance,
  saProducts,
  saRecentParticipation,
  saServices,
  saUsers,
} from './previewSuperadmin';

// ─── Leituras do Firestore trocadas por dados ficticios ─────────────────────
const studentIds = previewUsers.filter((user) => user.role === 'student' && user.status === 'active').map((user) => user.id);
const ts = (date: Date) => Timestamp.fromDate(date);

function mockRsvps(classId: string): Array<FirestoreEntity<ClassRsvpRecord>> {
  const lesson = previewClasses.find((entry) => entry.id === classId);
  const count = Math.min(lesson?.rsvpCount ?? 0, studentIds.length);
  return studentIds.slice(0, count).map((userId) => {
    const user = previewUsers.find((entry) => entry.id === userId)!;
    return {
      id: `${classId}_${userId}`,
      academyId: ACADEMY_ID,
      classId,
      userId,
      userDisplayName: user.displayName,
      scheduledStart: lesson?.scheduledStart,
    };
  });
}

function mockClassAttendances(classId: string): Array<FirestoreEntity<AttendanceRecord>> {
  const lesson = previewClasses.find((entry) => entry.id === classId);
  const start = lesson?.scheduledStart?.toDate() ?? new Date();
  const count = classId === TODAY_EVENING_CLASS_ID ? 8 : Math.min(lesson?.currentAttendanceCount ?? 0, studentIds.length);
  return studentIds.slice(0, count).map((userId, index) => ({
    id: `att-${classId}-${userId}`,
    academyId: ACADEMY_ID,
    classId,
    userId,
    checkInMethod: index % 4 === 3 ? 'manual' : 'qr',
    checkedInBy: userId,
    countsAsAttendance: index !== 5,
    nonCountingReason: index === 5 ? 'beginner_class_belt' : undefined,
    classStartAt: lesson?.scheduledStart,
    checkedInAt: ts(new Date(start.getTime() + (index + 1) * 60_000)),
  }));
}

const pastClassIds = previewClasses
  .filter((lesson) => lesson.status === 'finished' && lesson.description === 'iniciante')
  .map((lesson) => lesson.id);

(globalThis as { __LEVEL_PREVIEW_DATA__?: Record<string, unknown> }).__LEVEL_PREVIEW_DATA__ = {
  // Central do superadmin: participacao das ultimas 72h em toda a rede.
  subscribeToRecentParticipation: (_startDate: Date, listener: (records: unknown[]) => void) => {
    listener(saRecentParticipation());
    return () => undefined;
  },
  // Alunos por dia (rede toda, ultimos 7 dias): aulas finalizadas e presencas de todas as academias.
  subscribeToDailyTraining: (startDate: Date, listener: (snapshot: unknown) => void) => {
    listener(saDailyTrainingSnapshot(startDate));
    return () => undefined;
  },
  subscribeToClassAttendances: (classId: string, _academyId: string, listener: (records: unknown[]) => void) => {
    listener(mockClassAttendances(classId));
    return () => undefined;
  },
  subscribeToClassRsvps: (classId: string, _academyId: string, listener: (records: unknown[]) => void) => {
    listener(mockRsvps(classId));
    return () => undefined;
  },
  subscribeToUserClassRsvps: (_academyId: string, userId: string, listener: (records: unknown[]) => void) => {
    listener(pastClassIds.slice(0, 2).map((classId) => {
      const lesson = previewClasses.find((entry) => entry.id === classId)!;
      return { id: `${classId}_${userId}`, academyId: ACADEMY_ID, classId, userId, userDisplayName: previewStudent.displayName, scheduledStart: lesson.scheduledStart };
    }));
    return () => undefined;
  },
  getMyClassRsvp: (classId: string) => Promise.resolve(classId === TODAY_EVENING_CLASS_ID),
  // Detalhe do aluno (Academia): historico de presencas e graduacoes do aluno aberto.
  subscribeToUserAttendances: (_academyId: string, userId: string, listener: (records: unknown[]) => void) => {
    listener(userId === previewStudent.id
      ? previewStudentAttendances
      : previewAcademyAttendances.filter((entry) => entry.userId === userId));
    return () => undefined;
  },
  subscribeToUserGraduations: (_academyId: string, userId: string, listener: (records: unknown[]) => void) => {
    listener(userId === previewStudent.id ? previewGraduations : []);
    return () => undefined;
  },
};

const isDemoBuild = import.meta.env.VITE_DEMO_PREVIEW === 'true';

// ─── Telas ──────────────────────────────────────────────────────────────────
type PreviewRole = 'student' | 'staff' | 'superadmin';

interface ScreenDef {
  id: string;
  role: PreviewRole;
  tab: string;
  label: string;
  overlay?: 'checkin' | 'checkin-link' | 'celebration' | 'loading';
  variant?: 'black' | 'empty' | 'ranking' | 'head-coach';
  /** Check-in pelo link: forca o resultado (marco de 100 treinos ou um dos erros do backend). */
  checkin?: 'milestone' | 'expired' | 'wrong-class' | 'closed' | 'ended' | 'already' | 'generic';
}

// Erros do backend como chegam do App (texto mostrado + codigo/texto originais em backendCode/backendMessage).
const PREVIEW_CHECKIN_ERRORS: Record<string, { shown: string; code: string; message: string }> = {
  expired: { shown: 'QR Code expirado.', code: 'functions/failed-precondition', message: 'QR Code expirado.' },
  'wrong-class': { shown: 'Sua sessão não tem permissão para acessar este recurso.', code: 'functions/permission-denied', message: 'Aula fora da sua academia.' },
  ended: { shown: 'A aula precisa estar ativa para registrar presenca.', code: 'functions/failed-precondition', message: 'A aula precisa estar ativa para registrar presenca.' },
  closed: { shown: 'QR Code indisponivel para esta aula.', code: 'functions/failed-precondition', message: 'QR Code indisponivel para esta aula.' },
  already: { shown: 'Presenca ja registrada para este atleta nesta aula.', code: 'functions/already-exists', message: 'Presenca ja registrada para este atleta nesta aula.' },
  generic: { shown: 'O servidor não respondeu agora. Tente novamente em alguns instantes.', code: 'functions/unavailable', message: 'unavailable' },
};

const SCREENS: ScreenDef[] = [
  { id: 'aluno-cadastro', role: 'student', tab: 'signup', label: 'Aluno · Cadastro' },
  { id: 'aluno-inicio', role: 'student', tab: 'home', label: 'Aluno · Início' },
  { id: 'aluno-aulas', role: 'student', tab: 'calendar', label: 'Aluno · Aulas' },
  { id: 'aluno-evolucao', role: 'student', tab: 'evolution', label: 'Aluno · Evolução' },
  { id: 'aluno-evolucao-preta', role: 'student', tab: 'evolution', label: 'Aluno · Evolução (faixa preta)', variant: 'black' },
  { id: 'aluno-competicao', role: 'student', tab: 'competition', label: 'Aluno · Competição' },
  { id: 'aluno-learning', role: 'student', tab: 'learning', label: 'Aluno · Learning' },
  { id: 'aluno-perfil', role: 'student', tab: 'profile', label: 'Aluno · Perfil' },
  { id: 'aluno-avisos', role: 'student', tab: 'notifications', label: 'Aluno · Avisos' },
  { id: 'aluno-avisos-vazio', role: 'student', tab: 'notifications', label: 'Aluno · Avisos (vazio)', variant: 'empty' },
  { id: 'aluno-checkin', role: 'student', tab: 'home', label: 'Aluno · Check-in (câmera)', overlay: 'checkin' },
  { id: 'aluno-checkin-link', role: 'student', tab: 'home', label: 'Aluno · Check-in (pelo link do QR)', overlay: 'checkin-link' },
  { id: 'aluno-checkin-marco', role: 'student', tab: 'home', label: 'Aluno · Check-in no treino nº 100', overlay: 'checkin-link', checkin: 'milestone' },
  { id: 'aluno-checkin-expirado', role: 'student', tab: 'home', label: 'Aluno · Check-in: QR expirado', overlay: 'checkin-link', checkin: 'expired' },
  { id: 'aluno-checkin-outra-aula', role: 'student', tab: 'home', label: 'Aluno · Check-in: QR de outra aula', overlay: 'checkin-link', checkin: 'wrong-class' },
  { id: 'aluno-checkin-fechado', role: 'student', tab: 'home', label: 'Aluno · Check-in: ainda fechado', overlay: 'checkin-link', checkin: 'closed' },
  { id: 'aluno-checkin-encerrada', role: 'student', tab: 'home', label: 'Aluno · Check-in: aula encerrada', overlay: 'checkin-link', checkin: 'ended' },
  { id: 'aluno-checkin-ja', role: 'student', tab: 'home', label: 'Aluno · Check-in: já registrada', overlay: 'checkin-link', checkin: 'already' },
  { id: 'aluno-checkin-erro', role: 'student', tab: 'home', label: 'Aluno · Check-in: erro genérico', overlay: 'checkin-link', checkin: 'generic' },
  { id: 'aluno-celebracao', role: 'student', tab: 'home', label: 'Aluno · Celebração de graduação', overlay: 'celebration' },
  { id: 'carregando', role: 'student', tab: 'home', label: 'Tela de carregamento', overlay: 'loading' },
  { id: 'prof-inicio', role: 'staff', tab: 'home', label: 'Professor · Início' },
  { id: 'prof-calendario', role: 'staff', tab: 'calendar', label: 'Professor · Calendário (toque numa aula)' },
  { id: 'prof-academia', role: 'staff', tab: 'management', label: 'Professor · Academia' },
  { id: 'prof-ranking', role: 'staff', tab: 'students', label: 'Professor · Ranking', variant: 'ranking' },
  { id: 'prof-aluno', role: 'staff', tab: 'students', label: 'Professor · Detalhe do aluno' },
  { id: 'prof-avisos', role: 'staff', tab: 'notifications', label: 'Professor · Avisos' },
  { id: 'prof-learning', role: 'staff', tab: 'learning', label: 'Professor · Learning' },
  { id: 'prof-perfil', role: 'staff', tab: 'profile', label: 'Professor · Perfil' },
  { id: 'hc-inicio', role: 'staff', tab: 'home', label: 'Head Coach · Início', variant: 'head-coach' },
  { id: 'hc-central', role: 'staff', tab: 'unit-central', label: 'Head Coach · Central da unidade', variant: 'head-coach' },
  { id: 'hc-calendario', role: 'staff', tab: 'calendar', label: 'Head Coach · Calendário (não finalizadas)', variant: 'head-coach' },
  { id: 'hc-academia', role: 'staff', tab: 'management', label: 'Head Coach · Academia (ajustes e equipe)', variant: 'head-coach' },
  { id: 'sa-central', role: 'superadmin', tab: 'home', label: 'Superadmin · Central' },
  { id: 'sa-controle', role: 'superadmin', tab: 'controle-total', label: 'Superadmin · Controle Total' },
  { id: 'sa-comunicacao', role: 'superadmin', tab: 'notifications', label: 'Superadmin · Comunicação' },
  { id: 'sa-alunos', role: 'superadmin', tab: 'students', label: 'Superadmin · Alunos' },
  { id: 'sa-gestao', role: 'superadmin', tab: 'management', label: 'Superadmin · Gestão' },
  { id: 'sa-learning', role: 'superadmin', tab: 'learning', label: 'Superadmin · Learning' },
  { id: 'sa-perfil', role: 'superadmin', tab: 'profile', label: 'Superadmin · Perfil' },
];

// Tela inicial: escolher a visao (aluno ou professor).
const CHOOSER_ID = 'escolha';

const noopAsync = async () => undefined;
const delay = <T,>(value: T, ms = 700) => new Promise<T>((resolve) => { window.setTimeout(() => resolve(value), ms); });

// Visao do superadmin no celular: o link abre a versao de COMPUTADOR reduzida (gire o aparelho e use
// zoom). Para isso o app roda dentro de um iframe de 1440px (onde as regras de tela larga valem) e a
// pagina de fora so escala esse quadro. O iframe recebe a tela e o tema por esta variavel.
interface EmbedConfig { screen: string; dark: boolean }
const embedConfig = (globalThis as { __LEVEL_EMBED__?: EmbedConfig }).__LEVEL_EMBED__;
const DESKTOP_WIDTH = 1440;

function readParam(name: string) {
  if (embedConfig) {
    if (name === 'screen') return embedConfig.screen;
    if (name === 'theme') return embedConfig.dark ? 'dark' : null;
  }
  return new URLSearchParams(window.location.search).get(name);
}

function buildEmbedDocument(screenId: string, dark: boolean) {
  const assets = [...document.querySelectorAll('link[rel="stylesheet"], script[src], style')].map((node) => node.outerHTML).join('');
  const config = JSON.stringify({ screen: screenId, dark }).replace(/</g, '\\u003c');
  return `<!doctype html><html${dark ? ' class="dark"' : ''}><head><meta charset="utf-8"><meta name="viewport" content="width=${DESKTOP_WIDTH}">${assets}<script>window.__LEVEL_EMBED__=${config}</script></head><body class="bg-white dark:bg-dark text-gray-900 dark:text-gray-100"><div id="root"></div></body></html>`;
}

const DesktopFrame: React.FC<{ screenId: string; dark: boolean }> = ({ screenId, dark }) => {
  const [viewport, setViewport] = useState(() => document.documentElement.clientWidth);
  const [contentHeight, setContentHeight] = useState(1600);
  const doc = useMemo(() => buildEmbedDocument(screenId, dark), [screenId, dark]);
  useEffect(() => {
    const onResize = () => setViewport(document.documentElement.clientWidth);
    const onMessage = (event: MessageEvent) => {
      const height = (event.data as { lvEmbedHeight?: number } | null)?.lvEmbedHeight;
      if (typeof height === 'number' && height > 200) setContentHeight(Math.ceil(height));
    };
    window.addEventListener('resize', onResize);
    window.addEventListener('message', onMessage);
    return () => {
      window.removeEventListener('resize', onResize);
      window.removeEventListener('message', onMessage);
    };
  }, []);
  const scale = Math.min(1, viewport / DESKTOP_WIDTH);
  return (
    <div style={{ width: '100%', height: contentHeight * scale, overflow: 'hidden' }}>
      <iframe
        key={`${screenId}-${dark}`}
        title={t('Visão do superadmin')}
        srcDoc={doc}
        style={{ width: DESKTOP_WIDTH, height: contentHeight, border: 0, transform: `scale(${scale})`, transformOrigin: '0 0', display: 'block' }}
      />
    </div>
  );
};

function writeParams(screenId: string, dark: boolean) {
  // No link de demonstracao a pagina roda num iframe isolado, onde trocar a URL lanca erro.
  if (isDemoBuild) return;
  const params = new URLSearchParams(window.location.search);
  params.set('preview', 'redesign');
  params.set('screen', screenId);
  if (dark) params.set('theme', 'dark'); else params.delete('theme');
  try {
    window.history.replaceState({}, '', `${window.location.pathname}?${params.toString()}`);
  } catch {
    // Sem permissao para reescrever a URL: a galeria segue funcionando.
  }
}

// Cadastro do aluno com estado local: unidades ficticias e envio simulado (nada vai ao Firebase).
const PreviewSignup: React.FC<{ onExit: () => void }> = ({ onExit }) => {
  const [firstName, setFirstName] = useState('');
  const [lastName, setLastName] = useState('');
  const [birthDate, setBirthDate] = useState('');
  const [cpf, setCpf] = useState('');
  const [selected, setSelected] = useState<string[]>([]);
  const [belt, setBelt] = useState('white');
  const [grade, setGrade] = useState(0);
  const [isCompetitor, setIsCompetitor] = useState(false);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(false);
  const trainingType = inferTrainingTypeFromBirthDate(birthDate);
  const kidsCategory = inferKidsCategoryFromBirthDate(birthDate);
  const beltOptions = getBeltOptions(trainingType, kidsCategory);
  useEffect(() => {
    if (!beltOptions.some((option) => option.value === belt)) {
      setBelt(beltOptions[0]?.value ?? 'white');
      setGrade(0);
    }
  }, [belt, beltOptions]);
  const academies = [
    { academyId: ACADEMY_ID, name: previewAcademy.name },
    { academyId: 'preview-level-taquaral', name: 'Level Taquaral Campinas' },
    { academyId: 'preview-level-valinhos', name: 'Level Valinhos' },
  ];

  if (sent) {
    return (
      <div className="rd-signup">
        <div className="rd-signup__frame">
          <div className="rd-signup__success">
            <div className="rd-signup__done-mark" aria-hidden="true">✓</div>
            <h1 className="rd-signup__title rd-signup__title--center">{t('Cadastro enviado')}</h1>
            <p className="rd-signup__lead rd-signup__lead--center">
              {t('Cadastro enviado com sucesso. Cada unidade selecionada vai analisar sua solicitação separadamente — você receberá uma notificação assim que algum professor aprovar.')}
            </p>
          </div>
          <div className="rd-signup__footer">
            <button type="button" className="rd-signup__continue" onClick={onExit}>{t('Voltar para o login')}</button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <SignupWizard
      firstName={firstName}
      onFirstNameChange={setFirstName}
      lastName={lastName}
      onLastNameChange={setLastName}
      birthDate={birthDate}
      onBirthDateChange={setBirthDate}
      cpf={cpf}
      onCpfChange={setCpf}
      trackLabel={trainingType === 'Kids' ? `${t('Kids')} · ${kidsCategoryLabel(kidsCategory)}` : t(trainingType)}
      academyOptions={academies}
      academyLoading={false}
      selectedAcademyIds={selected}
      onToggleAcademy={(id) => setSelected((current) => (current.includes(id) ? current.filter((entry) => entry !== id) : [...current, id]))}
      manualAcademyId=""
      onManualAcademyIdChange={() => undefined}
      onRetryAcademies={() => undefined}
      academyIdsForSubmit={selected}
      beltOptions={beltOptions}
      belt={belt}
      onBeltChange={setBelt}
      grade={grade}
      onGradeChange={setGrade}
      isCompetitor={isCompetitor}
      onCompetitorChange={setIsCompetitor}
      email={email}
      onEmailChange={setEmail}
      password={password}
      onPasswordChange={setPassword}
      passwordError={(value) => (value.length < 8
        ? t('A senha deve ter no mínimo 8 caracteres.')
        : !/[0-9]/.test(value) ? t('A senha deve conter pelo menos um número.') : '')}
      busy={busy}
      error=""
      onSubmit={async () => {
        setBusy(true);
        await delay(undefined, 900);
        setBusy(false);
        setSent(true);
      }}
      onBackToLogin={onExit}
    />
  );
};

const RedesignPreview: React.FC = () => {
  const { language, setLanguage } = useI18n();
  const [screenId, setScreenId] = useState(() => {
    const fromUrl = readParam('screen');
    return fromUrl === CHOOSER_ID || SCREENS.some((screen) => screen.id === fromUrl) ? fromUrl! : CHOOSER_ID;
  });
  const [dark, setDark] = useState(() => readParam('theme') === 'dark');
  const [menuOpen, setMenuOpen] = useState(false);
  const [overlayClosed, setOverlayClosed] = useState(false);
  // Demo: ida do aluno por aula depois de tocar em Confirmar/Cancelar (antes disso vale o mockRsvps).
  const previewRsvpRef = useRef(new Map<string, boolean>());
  const [selectedStudentId, setSelectedStudentId] = useState(() => readParam('student') || 'aluno-marina');
  const [studentStatusById, setStudentStatusById] = useState<Record<string, UserRecord['status']>>({});
  // Superadmin: unidade em foco ('' = rede inteira) e periodo das estatisticas.
  const [saAcademyId, setSaAcademyId] = useState('');
  const [saFocusPeriod, setSaFocusPeriod] = useState<FocusPeriodPreset>('3m');
  // Demo: iniciar/finalizar aula muda o status localmente (para testar "Finalizar aula" e o resumo).
  const [classStatusById, setClassStatusById] = useState<Record<string, ClassRecord['status']>>({});
  const staffClasses = useMemo(
    () => previewClasses.map((lesson) => (classStatusById[lesson.id] ? { ...lesson, status: classStatusById[lesson.id] } : lesson)),
    [classStatusById],
  );
  const isChooser = screenId === CHOOSER_ID;
  // Dentro do iframe de computador: avisa a pagina de fora quanto o conteudo mede (ela dimensiona o quadro).
  useEffect(() => {
    if (!embedConfig) return undefined;
    const report = () => window.parent.postMessage({ lvEmbedHeight: document.documentElement.scrollHeight }, '*');
    report();
    const observer = new ResizeObserver(report);
    observer.observe(document.body);
    return () => observer.disconnect();
  }, []);
  const screen = SCREENS.find((entry) => entry.id === screenId) ?? SCREENS[0];

  useEffect(() => {
    document.documentElement.classList.toggle('dark', dark);
    writeParams(screenId, dark);
  }, [dark, screenId]);

  useEffect(() => {
    setOverlayClosed(false);
    window.scrollTo(0, 0);
  }, [screenId]);

  const studentRecord: FirestoreEntity<UserRecord> = useMemo(() => (
    screen.variant === 'black'
      ? { ...previewStudent, belt: 'black', stripes: 3, grade: 3, attendanceCount: 900, lastGraduationDateOverride: ts(new Date(2015, 2, 1)) }
      : previewStudent
  ), [screen.variant]);
  // Brilho do fundo na cor da faixa de quem esta usando (mesma regra do App).
  useEffect(() => {
    const glowByBelt: Record<string, string> = { blue: 'azul', purple: 'roxa', brown: 'marrom', black: 'preta' };
    const belt = isChooser ? undefined : screen.role === 'student' ? studentRecord.belt : previewProfessor.belt;
    const glow = belt ? glowByBelt[belt] : undefined;
    if (glow) document.documentElement.dataset.lvBelt = glow;
    else delete document.documentElement.dataset.lvBelt;
  }, [isChooser, screen.role, studentRecord.belt]);

  const student = useMemo(() => toUiUser({ id: studentRecord.id, user: studentRecord, graduations: previewGraduations, fights: previewFights }), [studentRecord]);
  const professor = useMemo(() => toUiUser({ id: previewProfessor.id, user: previewProfessor, graduations: [], fights: [] }), []);

  const now = new Date();
  const classStartById = new Map(previewClasses.map((lesson) => [lesson.id, lesson.scheduledStart!.toDate()]));
  const monthAttendances = previewStudentAttendances.filter((entry) => {
    const date = entry.classStartAt?.toDate();
    return date && date.getMonth() === now.getMonth() && date.getFullYear() === now.getFullYear();
  });
  const attendanceDays = [...new Set(monthAttendances.map((entry) => entry.classStartAt!.toDate().getDate()))];
  const commitment = resolveMonthlyCommitment({
    attendances: previewStudentAttendances,
    track: getUserProgressionSummary(student, previewAcademy.progressionRules).track,
    classStartById,
    timeZone: previewAcademy.timezone,
    now,
  });

  const professorAttendances = previewStudentAttendances.slice(0, 9).map((entry) => ({ ...entry, id: `prof-${entry.id}`, userId: previewProfessor.id }));
  const professorCommitment = resolveMonthlyCommitment({
    attendances: professorAttendances,
    track: getUserProgressionSummary(toUiUser({ id: previewProfessor.id, user: previewProfessor, graduations: [], fights: [] }), previewAcademy.progressionRules).track,
    classStartById,
    timeZone: previewAcademy.timezone,
    now,
  });

  const goTab = (tab: string) => {
    // Head Coach navega entre as proprias telas (mesmo papel de staff, variante 'head-coach').
    const headCoachTarget = screen.variant === 'head-coach'
      ? SCREENS.find((entry) => entry.variant === 'head-coach' && entry.tab === tab)
      : undefined;
    const target = headCoachTarget
      ?? SCREENS.find((entry) => entry.role === screen.role && entry.tab === tab && !entry.overlay && !entry.variant)
      ?? (tab === 'graduation' ? SCREENS.find((entry) => entry.id === 'aluno-evolucao') : undefined);
    if (target) setScreenId(target.id);
  };
  const openStudent = (studentId: string) => {
    setSelectedStudentId(studentId);
    setScreenId('prof-aluno');
  };

  const shell: RedesignShellValue = {
    role: screen.role,
    unitLabel: screen.role === 'superadmin' ? (saAcademies.find((entry) => entry.id === saAcademyId)?.name ?? 'Toda a rede') : previewAcademy.name,
    unreadCount: screen.role === 'student' && screen.variant !== 'empty' ? 1 : 0,
    openNotifications: () => goTab('notifications'),
    goBack: () => goTab('home'),
    navigate: goTab,
    timeZone: previewAcademy.timezone,
    firstName: screen.role === 'student' ? previewStudent.firstName : screen.role === 'staff' ? previewProfessor.firstName : 'Daniel',
  };

  const rosterClasses = [...previewClasses, ...previewHistoryClasses];
  // Head Coach: o professor da demo e o responsavel pela unidade. Duas aulas ja passadas do
  // Ricardo ficam sem finalizar para mostrar "Não finalizadas" com as aulas da unidade inteira.
  const isHeadCoachScreen = screen.variant === 'head-coach';
  const headCoachAcademy = { ...previewAcademy, headCoachUserId: previewProfessor.id };
  const unitAcademy = isHeadCoachScreen ? headCoachAcademy : previewAcademy;
  const unfinishedDemoIds = new Set(
    previewClasses
      .filter((lesson) => lesson.professorId !== previewProfessor.id && (lesson.scheduledEnd?.toDate().getTime() ?? 0) < Date.now() - 3_600_000)
      .sort((left, right) => (right.scheduledStart?.toMillis() ?? 0) - (left.scheduledStart?.toMillis() ?? 0))
      .slice(0, 2)
      .map((lesson) => lesson.id),
  );
  const unitClasses = isHeadCoachScreen
    ? staffClasses.map((lesson) => (unfinishedDemoIds.has(lesson.id) && !classStatusById[lesson.id] ? { ...lesson, status: 'scheduled' as const } : lesson))
    : staffClasses;
  const professors = previewUsers.filter((user) => user.role === 'professor').map((user) => ({ id: user.id, displayName: user.displayName }));
  const toUi = (record: FirestoreEntity<UserRecord>) => toUiUser({ id: record.id, user: record, graduations: [], fights: [] });
  // Demo: o toggle Ativo/Inativo do perfil do aluno muda o status localmente.
  const demoUsers = previewUsers.map((user) => (studentStatusById[user.id] ? { ...user, status: studentStatusById[user.id] } : user));
  const activeStudents = demoUsers.filter((user) => user.role === 'student' && user.status !== 'suspended').map(toUi);
  const suspendedStudents = demoUsers.filter((user) => user.role === 'student' && user.status === 'suspended').map(toUi);
  const setDemoStudentStatus = (status: UserRecord['status']) => async (userId: string) => {
    await delay(undefined);
    setStudentStatusById((current) => ({ ...current, [userId]: status }));
  };
  const studentClassNames = new Map<string, string>([
    ...previewClasses.map((lesson) => [lesson.id, lesson.title] as [string, string]),
    ...previewStudentAttendances.map((entry) => [entry.classId, 'Iniciante'] as [string, string]),
  ]);
  const studentClassStarts = new Map<string, Date>([
    ...classStartById,
    ...previewStudentAttendances.map((entry) => [entry.classId, entry.classStartAt!.toDate()] as [string, Date]),
  ]);
  const saveDelay = async () => { await delay(undefined); };
  const learningHandlers = {
    onUpsertTrack: async () => delay({ trackId: 'track-fundamentos' }),
    onUpsertCourse: async () => delay({ courseId: 'course-base', trackId: 'track-fundamentos' }),
    onUpsertLesson: async () => delay({ lessonId: 'lesson-queda', courseId: 'course-base', trackId: 'track-fundamentos' }),
    onDeleteTrack: async (trackId: string) => delay({ trackId }),
    onDeleteCourse: async (courseId: string) => delay({ courseId }),
    onDeleteLesson: async (lessonId: string) => delay({ lessonId }),
    onBackfillAudience: async () => delay({ trackCount: 1 }),
    onReplaceLessonBlocks: async () => delay({}) as never,
    onUpsertQuiz: async () => delay({}) as never,
    onUploadLearningAsset: async () => delay({}) as never,
    onRecordPlayback: async (payload: unknown) => {
      // Rastro na galeria para conferir que o progresso do video chega (ex.: player hospedado do iPhone).
      console.info('[galeria] progresso do video', JSON.stringify(payload));
      return { contentCompletionPercent: 100, contentCompleted: true, quizReady: true };
    },
    onMarkBlockComplete: async () => delay({ contentCompletionPercent: 100, contentCompleted: true, lessonCompleted: false, quizReady: true }),
    onStartQuiz: async (lessonId: string) => {
      const quiz = previewLearningQuizzes.find((entry) => entry.lessonId === lessonId);
      return delay({
        questions: (quiz?.questions ?? []).map((question, index) => ({ id: `q${index}`, prompt: question.prompt, options: question.options })),
        passingScore: quiz?.passingScore ?? 70,
        attemptCount: 0,
      });
    },
    onSubmitQuiz: async ({ lessonId, answers }: { lessonId: string; answers: number[] }) => {
      const quiz = previewLearningQuizzes.find((entry) => entry.lessonId === lessonId);
      const questions = quiz?.questions ?? [];
      const correct = questions.filter((question, index) => question.correctOptionIndex === answers[index]).length;
      const scorePercent = questions.length ? Math.round((correct / questions.length) * 100) : 100;
      return delay({ scorePercent, passed: scorePercent >= (quiz?.passingScore ?? 70) });
    },
  };
  const renderLearning = (role: UserRole, viewer: FirestoreEntity<UserRecord>) => (
    <LearningHubView
      academyName={previewAcademy.name}
      userName={viewer.displayName}
      userRole={role}
      viewerRole={viewer.role}
      viewerBelt={viewer.belt}
      selectedAcademyId={ACADEMY_ID}
      selectedAcademy={previewAcademy}
      academies={[previewAcademy]}
      allUsers={previewUsers}
      academyUsers={previewUsers}
      tracks={previewLearningTracks}
      courses={previewLearningCourses}
      lessons={previewLearningLessons}
      lessonBlocks={previewLearningBlocks}
      quizzes={previewLearningQuizzes}
      progressRecords={viewer.id === previewStudent.id ? previewLearningProgress : []}
      {...learningHandlers}
    />
  );
  const renderProfile = (viewer: typeof student, record: FirestoreEntity<UserRecord>, isStudentViewer: boolean) => (
    <ProfileView
      user={viewer}
      progressionRules={previewAcademy.progressionRules}
      profile={record}
      totalClasses={record.attendanceCount}
      commitment={isStudentViewer ? commitment : professorCommitment}
      academyName={previewAcademy.name}
      attendanceRate={isStudentViewer ? 72 : 58}
      attendances={isStudentViewer ? previewStudentAttendances : professorAttendances}
      classNameById={studentClassNames}
      classStartById={studentClassStarts}
      graduations={isStudentViewer ? previewGraduations : []}
      isDarkMode={dark}
      onSetThemeMode={(mode) => setDark(mode === 'dark')}
      onSaveProfile={saveDelay}
      onChangeEmail={saveDelay}
      onDeleteAccount={isStudentViewer ? saveDelay : undefined}
      onOpenNotifications={() => goTab('notifications')}
      onLogout={() => setScreenId(CHOOSER_ID)}
      studentMemberships={isStudentViewer ? [ACADEMY_ID] : undefined}
      availableAcademiesForRequest={isStudentViewer ? [] : undefined}
      onRequestAdditionalAcademy={isStudentViewer ? saveDelay : undefined}
    />
  );
  const lessonTonight = previewClasses.find((lesson) => lesson.id === TODAY_EVENING_CLASS_ID) ?? null;

  const renderScreen = () => {
    if (screen.role === 'student') {
      switch (screen.tab) {
        case 'calendar':
          return (
            <CalendarView
              userRole={UserRole.ALUNO}
              currentUserId={student.id}
              currentUserName={student.name}
              currentUserBelt={student.belt}
              currentUserStripes={student.stripes}
              professors={professors}
              classes={previewClasses}
              attendances={previewStudentAttendances}
              attendanceRequests={[]}
              attendanceRate={72}
              onCreateClass={async () => ({ requestedCount: 0, createdCount: 0, skippedCount: 0, skipped: [] }) as never}
              onEditClass={async () => ({}) as never}
              onDeleteClass={async () => ({}) as never}
              onStartClass={async () => ({}) as never}
              onFinishClass={noopAsync}
              onRefreshQr={async () => ({}) as never}
              onRegisterAttendance={async () => delay(null)}
              onSubmitAttendanceRequest={noopAsync}
              onStartCheckin={() => setScreenId('aluno-checkin')}
            />
          );
        case 'evolution':
        case 'competition':
          return (
            <EvolutionView
              key={screen.id}
              initialSegment={screen.tab === 'competition' ? 'competition' : 'graduation'}
              graduation={{ user: student, profile: studentRecord, academy: previewAcademy, graduations: previewGraduations }}
              competition={{ userRole: UserRole.ALUNO, competitions: previewCompetitions, fights: previewFights, videoLibrary: [], submissions: [] }}
              attendances={previewStudentAttendances}
              attendanceRequests={[]}
              classes={previewClasses}
              academyTimeZone={previewAcademy.timezone}
            />
          );
        case 'notifications':
          return renderNotifications(UserRole.ALUNO, student.id, screen.variant === 'empty' ? [] : previewNotifications);
        case 'learning':
          return renderLearning(UserRole.ALUNO, studentRecord);
        case 'profile':
          return renderProfile(student, studentRecord, true);
        default:
          return (
            <HomeView
              user={student}
              monthlyAttendanceCount={monthAttendances.filter((entry) => entry.countsAsAttendance !== false).length}
              commitment={commitment}
              attendanceDays={attendanceDays}
              progressionRules={previewAcademy.progressionRules}
              classes={previewClasses}
              attendances={previewStudentAttendances}
              attendanceRequests={[]}
              academyTimeZone={previewAcademy.timezone}
              academyId={previewAcademy.id}
              onStartCheckin={() => setScreenId('aluno-checkin')}
              onToggleRsvp={async (classId) => {
                // Demo: alterna a ida localmente (nada vai ao Firebase).
                const going = previewRsvpRef.current;
                const current = going.get(classId)
                  ?? (mockRsvps(classId) as Array<{ userId: string }>).some((entry) => entry.userId === previewStudent.id);
                going.set(classId, !current);
                return delay(!current, 450);
              }}
              onOpenEvolution={() => goTab('evolution')}
              onOpenClasses={() => goTab('calendar')}
            />
          );
      }
    }

    if (screen.role === 'superadmin') {
      const focusAcademy = saAcademies.find((entry) => entry.id === saAcademyId) ?? null;
      const focusUsers = saUsers.filter((entry) => entry.academyId === saAcademyId);
      const focusClasses = saClassesFor(saAcademyId);
      const focusAttendances = saAttendancesFor(saAcademyId);
      const academyName = focusAcademy?.name ?? 'Toda a rede LEVEL';
      switch (screen.tab) {
        case 'controle-total':
          return (
            <ControleTotalView
              academies={saAcademies}
              users={saUsers}
              products={saProducts}
              services={saServices}
              sales={saFinance.sales}
              saleItems={saFinance.saleItems}
              payments={saFinance.payments}
              revenues={saFinance.revenues}
              expenses={saFinance.expenses}
              inventoryMovements={saFinance.inventoryMovements}
              withdrawals={saFinance.withdrawals}
              selectedAcademyId={saAcademyId}
              onSelectAcademy={setSaAcademyId}
            />
          );
        case 'notifications':
          return renderNotifications(UserRole.SUPERADMIN, professor.id, previewNotifications);
        case 'learning':
          return renderLearning(UserRole.SUPERADMIN, previewProfessor);
        case 'profile':
          return renderProfile(professor, previewProfessor, false);
        case 'management':
          return (
            <ManagementView
              userRole={UserRole.SUPERADMIN}
              academy={focusAcademy ?? saAcademies[0]}
              classes={focusClasses}
              academyUsers={focusUsers}
              academies={saAcademies}
              allUsers={saUsers}
              rankingAttendances={focusAttendances}
              studentVideoLibraryById={new Map()}
              selectedAcademyId={saAcademyId}
              onSelectAcademy={setSaAcademyId}
              onUpdateAcademy={saveDelay}
              onCreateAcademy={async () => delay({ academyId: ACADEMY_ID })}
              onCreateUser={saveDelay}
              onUpdateStudentBeltGrade={saveDelay}
              onSetStudentAttendanceBonus={saveDelay}
              onAdminUpdateStudentProfile={saveDelay}
              onAdminUpdateStudentTimeline={saveDelay}
              onAdminUpdateStudentPhoto={saveDelay}
              onUpdateInstructor={saveDelay}
              onSetAcademyHeadCoach={saveDelay}
            />
          );
        case 'students':
          return (
            <StudentsView
              key={`sa-students-${saAcademyId}`}
              students={focusUsers.filter((user) => user.role === 'student' && user.status !== 'suspended').map(toUi)}
              deactivatedStudents={focusUsers.filter((user) => user.role === 'student' && user.status === 'suspended').map(toUi)}
              progressionRules={previewAcademy.progressionRules}
              graduationRequests={[]}
              rankingAttendances={focusAttendances}
              classes={focusClasses}
              academyName={academyName}
              academies={saAcademies.map((entry) => ({ id: entry.id, name: entry.name }))}
              selectedAcademyId={saAcademyId}
              onSelectAcademy={setSaAcademyId}
              enableAcademyFilter
              requireAcademySelection={false}
              selectedStudentId=""
              onSelectStudent={() => undefined}
              onApproveGraduationRequest={saveDelay}
              onUpdateStudentBeltGrade={saveDelay}
              onSetStudentAttendanceBonus={saveDelay}
              onAdminUpdateStudentProfile={saveDelay}
              onAdminUpdateStudentTimeline={saveDelay}
              onAdminUpdateStudentPhoto={saveDelay}
              onDeactivateStudent={saveDelay}
              onActivateStudent={saveDelay}
              viewerRole="superadmin"
            />
          );
        default:
          return (
            <SuperadminDashboardView
              academies={saAcademies}
              allUsers={saUsers}
              academy={focusAcademy}
              academyUsers={focusUsers}
              classes={focusClasses}
              attendances={focusAttendances}
              focusPeriod={saFocusPeriod}
              onFocusPeriodChange={setSaFocusPeriod}
              competitions={saCompetitions}
              selectedAcademyId={saAcademyId}
              onEnterAcademy={setSaAcademyId}
              onClearFocus={() => setSaAcademyId('')}
              onUpdateInstructor={saveDelay}
            />
          );
      }
    }

    switch (screen.tab) {
      case 'calendar':
        return (
          <CalendarView
            userRole={UserRole.PROFESSOR}
            currentUserId={professor.id}
            canSeeAllUnitClasses={isHeadCoachScreen}
            currentUserName={professor.name}
            professors={professors}
            classes={unitClasses}
            attendances={[]}
            attendanceRequests={previewAttendanceRequests}
            academyStudents={demoUsers.filter((user) => user.role === 'student')}
            progressionRules={previewAcademy.progressionRules}
            onCreateClass={async () => delay({ requestedCount: 1, createdCount: 1, skippedCount: 0, skipped: [] }) as never}
            onEditClass={async () => delay({ requestedCount: 1, updatedCount: 1, skippedCount: 0, skipped: [] }) as never}
            onDeleteClass={async () => delay({ requestedCount: 1, deletedCount: 1, skippedCount: 0, skipped: [] }) as never}
            onStartClass={async (classId) => {
              const session = await delay({
                classId,
                academyId: ACADEMY_ID,
                expiresAt: new Date(Date.now() + 3_600_000).toISOString(),
                qrValue: 'preview',
                qrToken: 'preview-token-123',
              });
              setClassStatusById((current) => ({ ...current, [classId]: 'active' }));
              return session;
            }}
            onFinishClass={async (classId) => {
              await delay(undefined);
              setClassStatusById((current) => ({ ...current, [classId]: 'finished' }));
            }}
            onRefreshQr={async (classId) => delay({
              classId,
              academyId: ACADEMY_ID,
              expiresAt: new Date(Date.now() + 120_000).toISOString(),
              qrValue: 'preview',
              qrToken: `preview-token-${Date.now()}`,
            })}
            onRegisterAttendance={async () => delay(null)}
            onSubmitAttendanceRequest={noopAsync}
            onMarkStudentPresent={async () => { await delay(undefined); }}
            onRemoveStudentPresent={async () => { await delay(undefined); }}
            onOpenStudent={openStudent}
          />
        );
      case 'notifications':
        return renderNotifications(UserRole.PROFESSOR, professor.id, previewNotifications);
      case 'learning':
        return renderLearning(UserRole.PROFESSOR, previewProfessor);
      case 'profile':
        return renderProfile(professor, previewProfessor, false);
      case 'management':
        return (
          <ManagementView
            userRole={UserRole.PROFESSOR}
            academy={unitAcademy}
            isHeadCoach={isHeadCoachScreen}
            classes={rosterClasses}
            academyUsers={previewUsers}
            academies={[unitAcademy]}
            allUsers={previewUsers}
            rankingAttendances={previewAcademyAttendances}
            studentVideoLibraryById={new Map()}
            selectedAcademyId={ACADEMY_ID}
            onUpdateAcademy={saveDelay}
            onCreateAcademy={async () => delay({ academyId: ACADEMY_ID })}
            onCreateUser={saveDelay}
            onUpdateStudentBeltGrade={saveDelay}
            onSetStudentAttendanceBonus={saveDelay}
            onAdminUpdateStudentProfile={saveDelay}
            onAdminUpdateStudentTimeline={saveDelay}
            onAdminUpdateStudentPhoto={saveDelay}
            onUpdateInstructor={saveDelay}
          />
        );
      case 'students':
        return (
          <StudentsView
            key={screen.id}
            focusSection={screen.variant === 'ranking' ? 'ranking' : null}
            students={activeStudents}
            deactivatedStudents={suspendedStudents}
            progressionRules={previewAcademy.progressionRules}
            graduationRequests={previewGraduationRequests}
            rankingAttendances={previewAcademyAttendances}
            classes={rosterClasses}
            academyName={previewAcademy.name}
            academies={[{ id: ACADEMY_ID, name: previewAcademy.name }]}
            selectedAcademyId={ACADEMY_ID}
            requireAcademySelection={false}
            selectedStudentId={screen.variant === 'ranking' ? '' : selectedStudentId}
            onSelectStudent={(studentId) => {
              setSelectedStudentId(studentId);
              if (studentId && screen.variant === 'ranking') setScreenId('prof-aluno');
            }}
            onApproveGraduationRequest={saveDelay}
            onUpdateStudentBeltGrade={saveDelay}
            onSetStudentAttendanceBonus={saveDelay}
            onAdminUpdateStudentProfile={saveDelay}
            onAdminUpdateStudentTimeline={saveDelay}
            onAdminUpdateStudentPhoto={saveDelay}
            onDeactivateStudent={setDemoStudentStatus('suspended')}
            onActivateStudent={setDemoStudentStatus('active')}
            viewerRole="professor"
          />
        );
      case 'unit-central':
        return (
          <SuperadminDashboardView
            scope="unit"
            academies={[headCoachAcademy]}
            allUsers={previewUsers}
            academy={headCoachAcademy}
            academyUsers={previewUsers}
            classes={rosterClasses}
            attendances={previewAcademyAttendances}
            focusPeriod={saFocusPeriod}
            onFocusPeriodChange={setSaFocusPeriod}
            competitions={[]}
            selectedAcademyId={ACADEMY_ID}
            onEnterAcademy={() => undefined}
            onClearFocus={() => undefined}
            onUpdateInstructor={saveDelay}
          />
        );
      default:
        return (
          <StaffDashboardView
            user={professor}
            isHeadCoach={isHeadCoachScreen}
            canReviewAllAttendanceRequests={isHeadCoachScreen}
            academy={unitAcademy}
            academyUsers={previewUsers}
            classes={previewClasses}
            notifications={previewNotifications}
            joinRequests={previewJoinRequests}
            attendanceRequests={previewAttendanceRequests}
            graduationRequests={previewGraduationRequests}
            fightVideoSubmissions={[]}
            onNavigateToPending={() => goTab('notifications')}
            onNavigateToClasses={() => goTab('calendar')}
            onStartClass={async () => { await delay(undefined); goTab('calendar'); }}
            onOpenStudent={openStudent}
          />
        );
    }
  };

  function renderNotifications(role: UserRole, userId: string, notifications: typeof previewNotifications) {
    return (
      <NotificationsView
        academy={previewAcademy}
        userRole={role}
        currentUserId={userId}
        academyUsers={previewUsers}
        classes={previewClasses}
        notifications={notifications}
        broadcasts={role === UserRole.ALUNO ? [] : previewBroadcasts}
        joinRequests={role === UserRole.ALUNO ? [] : previewJoinRequests}
        attendanceRequests={role === UserRole.ALUNO ? [] : previewAttendanceRequests}
        graduationRequests={role === UserRole.ALUNO ? [] : previewGraduationRequests}
        fightVideoSubmissions={[]}
        canActionRequests={role !== UserRole.ALUNO}
        onSendNotification={async () => delay({ recipientCount: 86, tokenCount: 70, pushSent: 68, pushFailed: 2 }) as never}
        onMarkRead={noopAsync}
        onClearNotifications={async () => ({ deleted: 0 })}
        onApproveJoinRequest={noopAsync}
        onRejectJoinRequest={noopAsync}
        onApproveAttendanceRequest={noopAsync}
        onRejectAttendanceRequest={noopAsync}
        onApproveGraduationRequest={noopAsync}
        onApproveFightVideoSubmission={noopAsync}
        onRejectFightVideoSubmission={noopAsync}
      />
    );
  }

  const ownsHeader = ['home', 'calendar', 'evolution', 'competition', 'notifications', 'learning', 'profile'].includes(screen.tab);
  const showOverlay = screen.overlay && !overlayClosed;

  const galleryMenu = (
    <div className="rd-preview" data-open={menuOpen ? 'true' : 'false'}>
      <button type="button" className="rd-preview__toggle" onClick={() => setMenuOpen((open) => !open)} aria-expanded={menuOpen}>
        {menuOpen ? '×' : t('Telas')}
      </button>
      {menuOpen ? (
        <div className="rd-preview__panel">
          <p className="rd-preview__title">{t('Demonstração do redesign')}</p>
          <p className="rd-preview__note">{t('Dados fictícios. Nada é salvo.')}</p>
          <button
            type="button"
            className="rd-preview__item rd-preview__item--switch"
            onClick={() => { setScreenId(CHOOSER_ID); setMenuOpen(false); }}
          >
            {t('Trocar visão (aluno / professor / superadmin)')}
          </button>
          {(['student', 'staff', 'superadmin'] as PreviewRole[]).map((role) => (
            <div key={role} className="rd-preview__group">
              <p className="rd-preview__group-title">{role === 'student' ? t('Aluno') : role === 'staff' ? t('Professor') : t('Superadmin')}</p>
              {SCREENS.filter((entry) => entry.role === role).map((entry) => (
                <button
                  key={entry.id}
                  type="button"
                  className={`rd-preview__item ${!isChooser && entry.id === screen.id ? 'is-active' : ''}`.trim()}
                  onClick={() => { setScreenId(entry.id); setMenuOpen(false); }}
                >
                  {t(entry.label.replace(/^(Aluno|Professor|Superadmin) · /, ''))}
                </button>
              ))}
            </div>
          ))}
          <div className="rd-preview__row">
            <button type="button" className="rd-preview__item" onClick={() => setDark((value) => !value)}>
              {dark ? t('Tema claro') : t('Tema escuro')}
            </button>
            <select className="rd-preview__select" value={language} onChange={(event) => setLanguage(event.target.value as typeof language)}>
              {SUPPORTED_LANGUAGES.map((entry) => <option key={entry.code} value={entry.code}>{entry.short}</option>)}
            </select>
          </div>
        </div>
      ) : null}
    </div>
  );

  const useDesktopFrame = !embedConfig && !isChooser && screen.role === 'superadmin' && document.documentElement.clientWidth < 980;
  if (useDesktopFrame) {
    return (
      <>
        <DesktopFrame screenId={screenId} dark={dark} />
        {galleryMenu}
        {previewStyles}
      </>
    );
  }

  if (!isChooser && screen.tab === 'signup') {
    return (
      <>
        <PreviewSignup key={screenId} onExit={() => setScreenId(CHOOSER_ID)} />
        {galleryMenu}
        {previewStyles}
      </>
    );
  }

  if (isChooser) {
    return (
      <>
        <main className="rd-demo">
          <div className="rd-demo__inner">
            <img src={publicAsset('logo3.png')} alt="LEVEL Jiu-Jitsu" className="rd-demo__logo" />
            <p className="rd-demo__eyebrow">{t('Novo design · demonstração')}</p>
            <h1 className="rd-demo__title">{t('Escolha uma visão.')}</h1>
            <p className="rd-demo__lead">
              {t('Navegue pelo app como aluno ou como professor. Toque nas abas, abra aulas, faça check-in — tudo funciona com dados fictícios e nada é salvo.')}
            </p>
            <div className="rd-demo__choices">
              <button type="button" className="rd-demo__choice" onClick={() => setScreenId('aluno-inicio')}>
                <span className="rd-demo__choice-kicker">{t('Aluno')}</span>
                <strong>{t('Ver como aluno')}</strong>
                <span>{t('Início, aulas, check-in, evolução, learning, perfil e avisos.')}</span>
              </button>
              <button type="button" className="rd-demo__choice rd-demo__choice--ink" onClick={() => setScreenId('prof-inicio')}>
                <span className="rd-demo__choice-kicker">{t('Professor')}</span>
                <strong>{t('Ver como professor')}</strong>
                <span>{t('Início, calendário com QR e presença, academia, avisos, learning e perfil.')}</span>
              </button>
              <button type="button" className="rd-demo__choice rd-demo__choice--glass" onClick={() => setScreenId('sa-central')}>
                <span className="rd-demo__choice-kicker">{t('Superadmin')}</span>
                <strong>{t('Ver como superadmin')}</strong>
                <span>{t('Visão da rede no computador: central, controle total, comunicação, alunos, gestão, learning e perfil.')}</span>
              </button>
            </div>
            <button type="button" className="rd-demo__signup" onClick={() => setScreenId('aluno-cadastro')}>
              {t('Ver o cadastro do aluno (novo)')} →
            </button>
            <p className="rd-demo__hint">{t('Dica: o botão “Telas” na lateral leva direto a qualquer tela e troca a visão a qualquer momento.')}</p>
            <div className="rd-demo__prefs">
              <button type="button" className="rd-demo__pref" onClick={() => setDark((value) => !value)}>
                {dark ? t('Tema claro') : t('Tema escuro')}
              </button>
              {SUPPORTED_LANGUAGES.map((entry) => (
                <button
                  key={entry.code}
                  type="button"
                  className={`rd-demo__pref ${entry.code === language ? 'is-active' : ''}`.trim()}
                  onClick={() => setLanguage(entry.code)}
                >
                  {entry.short}
                </button>
              ))}
            </div>
          </div>
        </main>
        {previewStyles}
      </>
    );
  }

  return (
    <RedesignShellProvider value={shell}>
      <Layout
        activeTab={screen.tab}
        setActiveTab={goTab}
        userRole={screen.role === 'superadmin' ? UserRole.SUPERADMIN : screen.role === 'staff' ? UserRole.PROFESSOR : UserRole.ALUNO}
        isHeadCoach={isHeadCoachScreen}
        superadminViewMode={screen.role === 'superadmin' ? 'superadmin' : null}
        onSetSuperadminViewMode={screen.role === 'superadmin' ? () => setScreenId('prof-inicio') : undefined}
        superadminAcademies={screen.role === 'superadmin' ? saAcademies.map((entry) => ({ id: entry.id, name: entry.name })) : undefined}
        selectedAcademyId={screen.role === 'superadmin' ? saAcademyId : undefined}
        paletteUsers={screen.role === 'superadmin' ? saUsers.slice(0, 400).map((user) => ({ id: user.id, name: user.displayName, role: user.role === 'student' ? t('Aluno') : t('Professor'), academyId: user.academyId, academyName: saAcademies.find((entry) => entry.id === user.academyId)?.name ?? '' })) : undefined}
        onOpenPerson={screen.role === 'superadmin' ? (person) => { setSaAcademyId(person.academyId); setScreenId('sa-alunos'); } : undefined}
        onSelectAcademy={screen.role === 'superadmin' ? setSaAcademyId : undefined}
        unreadNotificationsCount={shell.unreadCount}
        mobileUnitLabel={screen.role === 'superadmin' ? (saAcademies.find((entry) => entry.id === saAcademyId)?.name ?? 'Toda a rede') : previewAcademy.name}
        isDarkMode={dark}
        screenOwnsHeader={screen.role !== 'superadmin' && ownsHeader}
      >
        {renderScreen()}
      </Layout>

      {showOverlay && (screen.overlay === 'checkin' || screen.overlay === 'checkin-link') ? (
        <CheckInScreen
          lesson={lessonTonight}
          classId={lessonTonight?.id ?? null}
          initialToken={screen.overlay === 'checkin-link' ? 'preview-token-123' : null}
          user={screen.checkin === 'milestone' ? { ...student, attendanceCount: 99 } : student}
          progressionRules={previewAcademy.progressionRules}
          nonCountingReason={previewNonCountingReason({
            classDescription: lessonTonight?.description,
            classStart: lessonTonight?.scheduledStart?.toDate() ?? null,
            belt: studentRecord.belt,
            stripes: studentRecord.stripes,
            attendances: previewStudentAttendances,
          })}
          alreadyCheckedIn={false}
          hasPendingRequest={false}
          onRegister={async () => {
            const failure = screen.checkin ? PREVIEW_CHECKIN_ERRORS[screen.checkin] : undefined;
            if (failure) {
              await delay(undefined, 500);
              throw Object.assign(new Error(t(failure.shown)), { backendCode: failure.code, backendMessage: failure.message });
            }
            return delay(null);
          }}
          onRequestAttendance={noopAsync}
          onClose={() => setOverlayClosed(true)}
          onOpenCalendar={() => goTab('calendar')}
          onFinish={() => setOverlayClosed(true)}
          timeZone={previewAcademy.timezone}
        />
      ) : null}

      {showOverlay && screen.overlay === 'loading' ? (
        <div onClick={() => setOverlayClosed(true)}>
          <LoadingScreen message={t('Carregando perfil, academia e permissoes.')} />
        </div>
      ) : null}

      {showOverlay && screen.overlay === 'celebration' ? (
        <GraduationCelebrationModal
          graduation={{ ...previewGraduations[0], id: 'celebration', newBelt: 'blue', newStripes: 0, previousBelt: 'white', previousStripes: 4 }}
          studentName={student.name}
          onClose={() => setOverlayClosed(true)}
          onOpenGraduation={() => setScreenId('aluno-evolucao')}
        />
      ) : null}

      {embedConfig ? null : galleryMenu}
      {previewStyles}
    </RedesignShellProvider>
  );
};

const previewStyles = (
  <style>{`
    .rd-preview { position: fixed; right: 4px; top: 50%; transform: translateY(-50%); z-index: 400; font-family: var(--font-body); }
    .rd-preview__toggle { writing-mode: vertical-rl; padding: 12px 6px; border: 0; border-radius: 12px; background: #16161e; color: #f0b429; font-weight: 800; font-size: 12px; cursor: pointer; box-shadow: 0 6px 18px rgba(0,0,0,.25); }
    .rd-preview[data-open='true'] .rd-preview__toggle { writing-mode: horizontal-tb; position: absolute; top: -40px; right: 0; width: 32px; height: 32px; padding: 0; font-size: 20px; }
    .rd-preview__panel { width: 260px; max-height: 80vh; overflow-y: auto; padding: 14px; border-radius: 18px; background: #ffffff; color: #10131a; box-shadow: 0 20px 50px rgba(0,0,0,.3); }
    .rd-preview__title { margin: 0; font-family: var(--font-display); font-weight: 700; font-size: 16px; }
    .rd-preview__note { margin: 2px 0 10px; font-size: 12px; color: #606a7f; }
    .rd-preview__group { display: flex; flex-direction: column; gap: 4px; margin-bottom: 10px; }
    .rd-preview__group-title { margin: 0 0 2px; font-size: 11px; font-weight: 800; letter-spacing: .06em; text-transform: uppercase; color: #533517; }
    .rd-preview__item { padding: 8px 10px; border: 1px solid #e2e5ec; border-radius: 10px; background: #fff; color: #10131a; font-size: 13px; font-weight: 700; text-align: left; cursor: pointer; }
    .rd-preview__item.is-active { background: #f0b429; border-color: #f0b429; color: #1a1300; }
    .rd-preview__item--switch { width: 100%; margin-bottom: 12px; background: #16161e; border-color: #16161e; color: #ffffff; text-align: center; }
    .rd-preview__row { display: flex; gap: 6px; }
    .rd-preview__row .rd-preview__item { flex: 1; text-align: center; }
    .rd-preview__select { border: 1px solid #e2e5ec; border-radius: 10px; padding: 0 6px; font-weight: 700; }

    .rd-demo { min-height: 100dvh; display: flex; justify-content: center; padding: calc(env(safe-area-inset-top, 0px) + 32px) 16px calc(env(safe-area-inset-bottom, 0px) + 32px); background: #f0b429; color: #1a1300; font-family: var(--font-body); }
    .rd-demo__inner { width: 100%; max-width: 460px; display: flex; flex-direction: column; gap: 14px; }
    .rd-demo__logo { width: 72px; height: 72px; object-fit: contain; border-radius: 20px; background: #16161e; padding: 8px; }
    .rd-demo__eyebrow { margin: 8px 0 0; font-size: 12px; font-weight: 800; letter-spacing: .08em; text-transform: uppercase; color: rgba(26,19,0,.72); }
    .rd-demo__title { margin: 0; font-family: var(--font-display); font-size: 40px; font-weight: 800; line-height: 1.02; letter-spacing: -.03em; }
    .rd-demo__lead { margin: 0; font-size: 16px; font-weight: 600; line-height: 1.45; }
    .rd-demo__choices { display: flex; flex-direction: column; gap: 12px; margin-top: 8px; }
    .rd-demo__choice { display: flex; flex-direction: column; gap: 4px; padding: 20px; border: 0; border-radius: 24px; background: #ffffff; color: #10131a; text-align: left; font-family: var(--font-body); cursor: pointer; box-shadow: 0 14px 30px rgba(26,19,0,.16); }
    .rd-demo__choice strong { font-family: var(--font-display); font-size: 24px; font-weight: 800; letter-spacing: -.02em; }
    .rd-demo__choice span { font-size: 14px; font-weight: 600; line-height: 1.4; color: #4a5266; }
    .rd-demo__choice .rd-demo__choice-kicker { font-size: 11px; font-weight: 800; letter-spacing: .08em; text-transform: uppercase; color: #8a5a00; }
    .rd-demo__choice--ink { background: #16161e; color: #ffffff; }
    .rd-demo__choice--glass { background: rgba(255,255,255,.55); box-shadow: inset 0 0 0 1.5px #1a1300; }
    .rd-demo__choice--ink span { color: rgba(255,255,255,.72); }
    .rd-demo__choice--ink .rd-demo__choice-kicker { color: #f0b429; }
    .rd-demo__choice:focus-visible, .rd-demo__pref:focus-visible { outline: 3px solid #16161e; outline-offset: 3px; }
    .rd-demo__signup { align-self: flex-start; padding: 10px 0; border: 0; background: transparent; color: #1a1300; font-family: var(--font-body); font-size: 15px; font-weight: 800; text-decoration: underline; text-underline-offset: 3px; cursor: pointer; }
    .rd-demo__hint { margin: 4px 0 0; font-size: 13px; font-weight: 700; color: rgba(26,19,0,.72); }
    .rd-demo__prefs { display: flex; flex-wrap: wrap; gap: 8px; }
    .rd-demo__pref { padding: 8px 14px; border: 1.5px solid #1a1300; border-radius: 999px; background: transparent; color: #1a1300; font-weight: 800; font-size: 13px; cursor: pointer; }
    .rd-demo__pref.is-active { background: #1a1300; color: #f0b429; }
  `}</style>
);

export default RedesignPreview;
