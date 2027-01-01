import { getUnitAttendanceCount } from './attendanceUtils';
import { getBeltMeta } from './beltCatalog';
import { MONTH_WEEK_HEADER, resolveFocusPeriod, type FocusPeriodPreset } from './calendarUtils';
import { getLocale, t } from './i18n';
import type { FirestoreEntity } from './services/firebase/data';
import type { AttendanceRecord, ClassRecord, UserRecord } from './services/firebase/models';

// Numeros de UMA unidade num periodo: presencas, aulas realizadas, dias e horarios de pico,
// professores, faixas, tendencia mensal e top frequentadores. A mesma conta alimenta a Central
// do superadmin (unidade em foco) e a aba Academia do Head Coach — mexa aqui, nao nas telas.

export const beltBreakdownConfig = [
  { key: 'branca', label: 'Branca', color: 'rgba(236, 239, 246, 0.92)' },
  { key: 'azul', label: 'Azul', color: 'rgba(90, 144, 255, 0.92)' },
  { key: 'roxa', label: 'Roxa', color: 'rgba(148, 92, 255, 0.9)' },
  { key: 'marrom', label: 'Marrom', color: 'rgba(172, 109, 72, 0.9)' },
  { key: 'preta', label: 'Preta', color: 'rgba(42, 44, 51, 0.95)' },
  { key: 'kids', label: 'Kids', color: 'rgba(120, 199, 115, 0.92)' },
  { key: 'outras', label: 'Outras', color: 'rgba(196, 151, 70, 0.85)' },
] as const;

export function formatNumber(value: number) {
  return value.toLocaleString(getLocale());
}

export function percentOf(value: number, total: number) {
  if (total <= 0) {
    return 0;
  }

  return Math.round((value / total) * 100);
}

export function normalizeBelt(belt: string) {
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

export function safeToDate(value: { toDate?: () => Date; seconds?: number } | null | undefined): Date | undefined {
  if (!value) return undefined;
  if (typeof value.toDate === 'function') return value.toDate();
  if (typeof value.seconds === 'number') return new Date(value.seconds * 1000);
  return undefined;
}

export function getDaysSince(date: Date | null) {
  if (!date) {
    return null;
  }

  const difference = Date.now() - date.getTime();
  return Math.max(0, Math.floor(difference / (1000 * 60 * 60 * 24)));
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

export interface UnitStatBar {
  key: string;
  label: string;
  attendances: number;
  classCount: number;
}

export interface UnitProfessorStat {
  id: string;
  name: string;
  classCount: number;
  totalAttendances: number;
  avgPerClass: number;
}

export interface UnitBeltSlice {
  key: string;
  label: string;
  color: string;
  total: number;
  share: number;
}

export interface UnitTopStudent {
  id: string;
  name: string;
  attendanceCount: number;
}

export interface UnitStatistics {
  finishedClassCount: number;
  totalAttendances: number;
  avgPerClass: number;
  occupancyRate: number;
  // Aulas do periodo com limite de vagas: sem nenhuma, a ocupacao nao tem como ser medida.
  occupancyClassCount: number;
  cancellationRate: number;
  byWeekday: UnitStatBar[];
  peakWeekday: UnitStatBar | null;
  byHour: UnitStatBar[];
  peakHour: UnitStatBar | null;
  monthlyTrend: Array<{ key: string; label: string; attendances: number }>;
  professors: UnitProfessorStat[];
  topProfessor: UnitProfessorStat | null;
  classStatusCounts: { scheduled: number; active: number; finished: number; cancelled: number };
  topTatame: { name: string; classCount: number } | null;
  belts: UnitBeltSlice[];
  beltRingGradient: string;
  activeStudents: number;
  invitedStudents: number;
  suspendedStudents: number;
  newStudents: number;
  atRiskStudents: number;
  topStudents: UnitTopStudent[];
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

export interface UnitStatisticsInput {
  academyId: string;
  /** `academy.timezone`: os dias e horarios sao contados no fuso da unidade. */
  timeZone?: string;
  attendances: Array<FirestoreEntity<AttendanceRecord>>;
  /** Aulas da unidade (fonte de horario, professor, tatame e capacidade). */
  classes: Array<FirestoreEntity<ClassRecord>>;
  /** Pessoas da unidade (alunos para faixas/ranking; professores para os nomes). */
  users: Array<FirestoreEntity<UserRecord>>;
  period: FocusPeriodPreset;
}

// Calculado no cliente a partir das presencas reais (colecao `attendances`) da janela
// escolhida, com as aulas entrando como fonte de horario/professor/tatame.
export function computeUnitStatistics({
  academyId,
  timeZone,
  attendances,
  classes,
  users,
  period,
}: UnitStatisticsInput): UnitStatistics {
  const periodRange = resolveFocusPeriod(period);
  const zone = resolveTimeZone(timeZone);
  const nowMillis = Date.now();
  const classById = new Map(classes.map((item) => [item.id, item]));

  // Data de referência da presença: o horário da aula (melhor para "horários de pico");
  // quando a aula não está carregada, o próprio check-in.
  const periodAttendances = attendances
    .filter((entry) => entry.academyId === academyId && entry.countsAsAttendance !== false)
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
      return millis >= periodRange.startMillis && millis <= periodRange.endMillis;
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

    if (startMillis < periodRange.startMillis || startMillis > periodRange.endMillis) {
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
  const professorBuckets = new Map<string, UnitProfessorStat>();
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
      || users.find((user) => user.id === item.professorId)?.displayName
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

  const byWeekday: UnitStatBar[] = weekdayBuckets.map((bucket, index) => ({
    key: String(index),
    label: bucket.label,
    attendances: bucket.attendances,
    classCount: bucket.classCount,
  }));
  const peakWeekday = [...byWeekday]
    .filter((bucket) => bucket.classCount > 0)
    .sort((left, right) => right.attendances - left.attendances)[0] ?? null;

  const byHour: UnitStatBar[] = [...hourBuckets.entries()]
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

  const students = users.filter((user) => user.role === 'student');
  const activeStudentsList = students.filter((user) => user.status === 'active');

  let beltCursor = 0;
  const belts: UnitBeltSlice[] = beltBreakdownConfig.map((belt) => {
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
  const userById = new Map(users.map((user) => [user.id, user]));
  const attendanceCountByUserId = new Map<string, number>();
  periodAttendances.forEach(({ entry }) => {
    attendanceCountByUserId.set(entry.userId, (attendanceCountByUserId.get(entry.userId) ?? 0) + 1);
  });

  const topStudents: UnitTopStudent[] = period === 'total' || usesClassCounterFallback
    ? [...activeStudentsList]
      .sort((left, right) => getUnitAttendanceCount(right) - getUnitAttendanceCount(left))
      .slice(0, 5)
      .map((user) => ({ id: user.id, name: user.displayName, attendanceCount: getUnitAttendanceCount(user) }))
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
    occupancyClassCount: occupancyClasses.length,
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
    periodLabel: periodRange.label,
    usesClassCounterFallback,
    loadedClassCount: classes.length,
    timeZoneWarning: zone.isValid
      ? null
      : t('Fuso horário "{requested}" não é reconhecido — usando {zone}. Corrija em Gestão › Academia.', { requested: zone.requested, zone: zone.timeZone }),
    profileAttendanceTotal: activeStudentsList.reduce((sum, user) => sum + getUnitAttendanceCount(user), 0),
  };
}

// Explica POR QUE um bloco está vazio: sem aula cadastrada, sem aula no período escolhido,
// ou aulas realizadas sem nenhuma presença lançada.
export function describeUnitStatisticsEmpty(stats: UnitStatistics | null, attendancesError: string | null): string {
  if (!stats) {
    return t('Sem dados.');
  }

  if (stats.loadedClassCount === 0) {
    return t('Nenhuma aula cadastrada nesta unidade.');
  }

  if (stats.finishedClassCount === 0) {
    return t('Nenhuma aula realizada em "{period}". A unidade tem {count} aulas no histórico — experimente um período maior.', { period: stats.periodLabel, count: formatNumber(stats.loadedClassCount) });
  }

  if (attendancesError) {
    return t('Não foi possível carregar as presenças: {error}', { error: attendancesError });
  }

  // Os perfis somam presenças mas a consulta não trouxe nenhuma: o problema está no
  // acesso aos documentos (índice/regra/janela), não na ausência de check-in.
  if (stats.profileAttendanceTotal > 0) {
    return t('{classes} aulas no período. Os alunos somam {total} presenças no perfil, mas nenhuma foi carregada — verifique os índices do Firestore.', { classes: formatNumber(stats.finishedClassCount), total: formatNumber(stats.profileAttendanceTotal) });
  }

  return t('{classes} aulas realizadas no período, nenhum check-in registrado.', { classes: formatNumber(stats.finishedClassCount) });
}
