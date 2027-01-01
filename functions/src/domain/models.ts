export const COLLECTIONS = {
  academies: 'academies',
  attendances: 'attendances',
  attendanceRequests: 'attendance_requests',
  classRsvps: 'class_rsvps',
  classes: 'classes',
  faceProfiles: 'face_profiles',
  competitions: 'competitions',
  fights: 'fights',
  fightVideoSubmissions: 'fight_video_submissions',
  graduationRequests: 'graduation_requests',
  graduations: 'graduations',
  joinRequests: 'join_requests',
  reactivationRequests: 'reactivation_requests',
  learningCourses: 'learning_courses',
  learningLessonBlocks: 'learning_lesson_blocks',
  learningLessons: 'learning_lessons',
  learningProgress: 'learning_progress',
  learningQuizAttempts: 'learning_quiz_attempts',
  learningQuizzes: 'learning_quizzes',
  learningTracks: 'learning_tracks',
  financeProducts: 'finance_products',
  financeServices: 'finance_services',
  financeSales: 'finance_sales',
  financeSaleItems: 'finance_sale_items',
  financePayments: 'finance_payments',
  financeRevenues: 'finance_revenues',
  financeExpenses: 'finance_expenses',
  inventoryMovements: 'inventory_movements',
  financeWithdrawals: 'finance_withdrawals',
  missions: 'missions',
  notifications: 'notifications',
  notificationBroadcasts: 'notification_broadcasts',
  rankings: 'rankings',
  userMissions: 'user_missions',
  users: 'users',
} as const;

export const ROLE_ORDER = ['student', 'professor', 'admin', 'superadmin'] as const;
export type Role = (typeof ROLE_ORDER)[number];

export type AcademyStatus = 'active' | 'inactive' | 'suspended';
export type UserStatus = 'active' | 'invited' | 'suspended';
export type ClassStatus = 'scheduled' | 'active' | 'finished' | 'cancelled';
export type CheckInMethod = 'qr' | 'manual' | 'request';
export type MissionMetric =
  | 'attendance_count'
  | 'attendance_streak'
  | 'qr_checkins'
  | 'competition_points'
  | 'belt_promotions';
export type MissionStatus = 'in_progress' | 'completed';
export type FightResult = 'win' | 'loss' | 'draw' | 'submission' | 'points' | 'walkover';
export type NotificationStatus = 'queued' | 'sent' | 'read' | 'stored' | 'failed';
export type NotificationChannel = 'academy' | 'team' | 'system';
export type NotificationKind = 'notice' | 'join_request' | 'attendance_request' | 'graduation' | 'fight_video_submission' | 'reactivation_request';
export type ReactivationRequestStatus = 'pending' | 'approved' | 'rejected';
export type GraduationRequestStatus = 'pending' | 'approved' | 'superseded' | 'archived';
export type GraduationTargetType = 'stripe' | 'belt';
export type JoinRequestStatus = 'pending' | 'approved' | 'rejected';
export type AttendanceRequestStatus = 'pending' | 'approved' | 'rejected';
export type FightVideoSourceKind = 'youtube' | 'external' | 'upload';
export type FightVideoSubmissionStatus = 'pending' | 'approved' | 'rejected';
export type LearningContentStatus = 'draft' | 'published';
export type LearningLessonBlockType = 'youtube' | 'uploaded_video' | 'pdf' | 'image';
export type LearningAudienceRole = 'student' | 'professor';
export type KidsCategory = 'level_infantil';
export type FinanceStatus = 'active' | 'inactive';
export type FinanceSalePaymentStatus = 'paid' | 'partial' | 'pending' | 'cancelled';
export type FinanceSaleItemType = 'product' | 'service';
export type FinanceRevenueOrigin = 'sale' | 'product' | 'service' | 'manual' | 'estorno' | 'vale';
export type FinanceRevenueStatus = 'received' | 'reversed';
export type FinanceExpenseStatus = 'paid' | 'pending' | 'overdue';
export type InventoryMovementType =
  | 'manual_entry'
  | 'manual_adjustment'
  | 'sale_decrement'
  | 'sale_cancel_reversal'
  | 'sale_edit_adjustment'
  | 'withdrawal_decrement'
  | 'withdrawal_return';

export interface ProgressionMilestone {
  belt: string;
  minAttendances: number;
  stripeEvery: number;
  maxStripes: number;
}

export interface ProgressionBeltRule {
  belt: string;
  stripeEvery: number;
  maxStripes: number;
  beltPromotionOffset?: number;
}

export interface ProgressionRuleSegment {
  belts: ProgressionBeltRule[];
}

export type KidsProgressionSegments = Record<KidsCategory, ProgressionRuleSegment>;

export interface LegacyProgressionRules {
  version: number;
  milestones: ProgressionMilestone[];
}

export interface ProgressionRulesV2 {
  version: number;
  schema: 'v2';
  adult: ProgressionRuleSegment;
  kids: KidsProgressionSegments;
}

export type ProgressionRules = LegacyProgressionRules | ProgressionRulesV2;

export interface AcademyDoc {
  id: string;
  name: string;
  slug: string;
  ownerUserId: string;
  // Head Coach da unidade: o professor responsavel por ela. Fica abaixo do superadmin e
  // acima dos professores, mas so enxerga esta unidade. null/ausente = sem Head Coach.
  headCoachUserId?: string | null;
  status: AcademyStatus;
  timezone: string;
  progressionRules: ProgressionRules;
  classCheckinWindowMinutes: number;
  masterBlackLimit: number;
  createdAt: FirebaseFirestore.Timestamp;
  updatedAt: FirebaseFirestore.Timestamp;
}

export interface UserDoc {
  academyId: string;
  memberships?: string[];
  firstName: string;
  lastName: string;
  displayName: string;
  email: string;
  cpf: string;
  phone?: string;
  birthDate?: string;
  kidsCategory?: KidsCategory;
  isCompetitor?: boolean;
  role: Role;
  status: UserStatus;
  belt: string;
  stripes: number;
  grade: number;
  // Faixa preta: override manual do grau (0..9). null/ausente = grau derivado da data da preta.
  blackBeltDegreeManual?: number | null;
  photoPath?: string;
  // Quantas fotos de rosto o aluno cadastrou (os vetores ficam em face_profiles, sem leitura no app).
  facePhotoCount?: number;
  // Presencas de TODAS as unidades + bonus: total do perfil e base do progresso de faixa.
  attendanceCount: number;
  // So as da unidade ativa + bonus: rankings e numeros da academia.
  unitAttendanceCount?: number;
  attendanceCountBonus?: number;
  attendanceCountAtBeltStart?: number;
  // O marco acima ja considera todas as unidades (ver ensureAllUnitsTotals).
  attendanceTotalsAllUnits?: boolean;
  qrCheckinsCount: number;
  currentStreak: number;
  longestStreak: number;
  competitionPoints: number;
  missionPoints: number;
  rankingPoints: number;
  beltPromotions: number;
  nextStripeAttendanceTarget?: number | null;
  nextBeltAttendanceTarget?: number | null;
  currentStripeProgress?: number;
  classesToNextStripe?: number;
  currentBeltProgress?: number;
  totalClassesToNextBelt?: number;
  lastAttendanceAt?: FirebaseFirestore.Timestamp;
  lastLoginAt?: FirebaseFirestore.Timestamp;
  fcmTokens?: string[];
  trainingStartDate?: FirebaseFirestore.Timestamp;
  lastGraduationDateOverride?: FirebaseFirestore.Timestamp;
  lastStripeDateOverride?: FirebaseFirestore.Timestamp;
  // Marca a data da ultima graduacao/promocao do aluno. Usada para impedir
  // aprovar uma nova graduacao antes de o aluno comparecer a uma aula.
  lastGradeApprovalAt?: FirebaseFirestore.Timestamp;
  plainPassword?: string;
  createdAt: FirebaseFirestore.Timestamp;
  updatedAt: FirebaseFirestore.Timestamp;
}

/** `face_profiles/{userId}`: dado biometrico. So as Cloud Functions leem e gravam. */
export interface FaceProfileDoc {
  modelVersion: string;
  samples: Array<{ descriptor: number[]; createdAt: FirebaseFirestore.Timestamp }>;
  consent: {
    acceptedAt: FirebaseFirestore.Timestamp;
    acceptedBy: string;
    byGuardian: boolean;
  };
  updatedAt: FirebaseFirestore.Timestamp;
}

export interface ClassDoc {
  academyId: string;
  title: string;
  description?: string;
  professorId: string;
  professorName?: string;
  tatame: string;
  recurrenceSeriesId?: string;
  status: ClassStatus;
  scheduledStart: FirebaseFirestore.Timestamp;
  scheduledEnd: FirebaseFirestore.Timestamp;
  startedAt?: FirebaseFirestore.Timestamp;
  endedAt?: FirebaseFirestore.Timestamp;
  capacity?: number;
  currentAttendanceCount: number;
  rsvpCount?: number;
  checkinWindowMinutes: number;
  activeQrHash?: string;
  activeQrToken?: string;
  activeQrExpiresAt?: FirebaseFirestore.Timestamp;
  activeQrVersion?: number;
  createdAt: FirebaseFirestore.Timestamp;
  updatedAt: FirebaseFirestore.Timestamp;
}

export interface ClassRsvpDoc {
  academyId: string;
  classId: string;
  userId: string;
  userDisplayName: string;
  scheduledStart: FirebaseFirestore.Timestamp;
  createdAt: FirebaseFirestore.Timestamp;
  updatedAt: FirebaseFirestore.Timestamp;
}

// Presenca registrada mas que nao entra na contagem de aulas do aluno.
// 'beginner_class_belt' — aula LEVEL Iniciante e o aluno esta acima de faixa branca 2o grau.
// 'daily_limit'         — o aluno ja tinha o maximo de presencas computadas naquele dia.
export type AttendanceNonCountingReason = 'beginner_class_belt' | 'daily_limit';

export interface AttendanceDoc {
  academyId: string;
  classId: string;
  userId: string;
  checkInMethod: CheckInMethod;
  checkedInAt: FirebaseFirestore.Timestamp;
  checkedInBy: string;
  checkedInByRole: Role;
  qrVersion?: number;
  sourceDevice?: string;
  countsAsAttendance?: boolean;
  // Motivo de a presenca nao contar. Ausente quando ela conta normalmente.
  nonCountingReason?: AttendanceNonCountingReason;
  // Dia da AULA (scheduledStart) no fuso da academia, no formato 'YYYY-MM-DD'.
  // E a chave do limite diario: uma presenca lancada com atraso continua pertencendo
  // ao dia em que a aula aconteceu, nao ao dia do lancamento.
  classDayKey?: string;
  // scheduledStart da aula. Define a ordem canonica das aulas do dia — sem ele nao da
  // para dizer quais foram "as 2 primeiras".
  classStartAt?: FirebaseFirestore.Timestamp;
  createdAt: FirebaseFirestore.Timestamp;
  updatedAt: FirebaseFirestore.Timestamp;
}

export interface AttendanceRequestDoc {
  academyId: string;
  classId: string;
  classTitle: string;
  userId: string;
  userDisplayName: string;
  professorId: string;
  professorName?: string;
  status: AttendanceRequestStatus;
  requestedAt: FirebaseFirestore.Timestamp;
  reviewedAt?: FirebaseFirestore.Timestamp;
  reviewedBy?: string;
  reviewedByRole?: Role;
  notificationDismissedAt?: FirebaseFirestore.Timestamp;
  createdAt: FirebaseFirestore.Timestamp;
  updatedAt: FirebaseFirestore.Timestamp;
}

export interface GraduationDoc {
  academyId: string;
  userId: string;
  previousBelt: string;
  previousStripes: number;
  newBelt: string;
  newStripes: number;
  attendanceCount: number;
  promotedAt: FirebaseFirestore.Timestamp;
  ruleVersion: number;
  reason: 'automatic_progression' | 'manual_progression';
}

export interface GraduationApprovalRequestDoc {
  academyId: string;
  userId: string;
  userDisplayName: string;
  currentBelt: string;
  currentStripes: number;
  targetType: GraduationTargetType;
  targetBelt: string;
  targetStripes: number;
  attendanceCount: number;
  attendanceTarget: number;
  remainingClasses: number;
  ruleVersion: number;
  status: GraduationRequestStatus;
  createdAt: FirebaseFirestore.Timestamp;
  updatedAt: FirebaseFirestore.Timestamp;
  approvedAt?: FirebaseFirestore.Timestamp;
  approvedBy?: string;
  approvedByRole?: Role;
  archivedAt?: FirebaseFirestore.Timestamp;
  archivedBy?: string;
  notificationDismissedAt?: FirebaseFirestore.Timestamp;
}

export interface MissionDoc {
  academyId: string;
  name: string;
  description?: string;
  metric: MissionMetric;
  targetValue: number;
  rewardPoints: number;
  active: boolean;
  targetRole?: Role;
  createdAt: FirebaseFirestore.Timestamp;
  updatedAt: FirebaseFirestore.Timestamp;
}

export interface UserMissionDoc {
  academyId: string;
  userId: string;
  missionId: string;
  missionName: string;
  metric: MissionMetric;
  progressCurrent: number;
  targetValue: number;
  rewardPoints: number;
  status: MissionStatus;
  completedAt?: FirebaseFirestore.Timestamp;
  updatedAt: FirebaseFirestore.Timestamp;
}

export interface RankingDoc {
  academyId: string;
  userId: string;
  displayName: string;
  belt: string;
  score: number;
  position: number;
  attendancePoints: number;
  consistencyPoints: number;
  competitionPoints: number;
  missionPoints: number;
  updatedAt: FirebaseFirestore.Timestamp;
}

export interface CompetitionDoc {
  academyId: string;
  name: string;
  location?: string;
  organizer?: string;
  status: 'draft' | 'published' | 'finished';
  startDate: FirebaseFirestore.Timestamp;
  endDate: FirebaseFirestore.Timestamp;
  createdAt: FirebaseFirestore.Timestamp;
  updatedAt: FirebaseFirestore.Timestamp;
}

export interface FightDoc {
  academyId: string;
  competitionId?: string;
  athleteId: string;
  athleteName: string;
  opponentName?: string;
  result: FightResult;
  rankingPointsAwarded?: number;
  videoPath?: string;
  videoUrl?: string;
  occurredAt: FirebaseFirestore.Timestamp;
  createdAt: FirebaseFirestore.Timestamp;
  updatedAt: FirebaseFirestore.Timestamp;
}

export interface FightVideoSubmissionDoc {
  academyId: string;
  athleteId: string;
  athleteName: string;
  title: string;
  opponentName?: string;
  occurredAt?: FirebaseFirestore.Timestamp;
  sourceKind: FightVideoSourceKind;
  sourceUrl: string;
  storagePath?: string;
  mimeType?: string;
  fileName?: string;
  status: FightVideoSubmissionStatus;
  createdAt: FirebaseFirestore.Timestamp;
  updatedAt: FirebaseFirestore.Timestamp;
  reviewedAt?: FirebaseFirestore.Timestamp;
  reviewedBy?: string;
  reviewedByRole?: Role;
  notificationDismissedAt?: FirebaseFirestore.Timestamp;
}

/**
 * Publico-alvo de um conteudo do Learning Hub.
 * `mode: 'inherit'` (curso/modulo) reaproveita a audiencia do pai.
 * Listas vazias significam "sem restricao naquele eixo".
 */
export interface LearningAudienceConfig {
  mode: 'inherit' | 'custom';
  roles: LearningAudienceRole[];
  belts: string[];
}

export interface LearningTrackDoc {
  title: string;
  description?: string;
  /** Icone escolhido no Estudio (nome do lucide). Sem valor = automatico pelo nome. */
  icon?: string;
  /** Cor da trilha (#rrggbb). Sem valor = automatica pela ordem. */
  color?: string;
  order: number;
  status: LearningContentStatus;
  audience?: LearningAudienceConfig;
  createdAt: FirebaseFirestore.Timestamp;
  updatedAt: FirebaseFirestore.Timestamp;
}

export interface LearningCourseDoc {
  trackId: string;
  title: string;
  description?: string;
  /** Capa enviada no Estudio. Sem valor = automatica (1o video ou cor da trilha). */
  coverUrl?: string;
  coverStoragePath?: string;
  order: number;
  status: LearningContentStatus;
  audience?: LearningAudienceConfig;
  createdAt: FirebaseFirestore.Timestamp;
  updatedAt: FirebaseFirestore.Timestamp;
}

export interface LearningLessonDoc {
  trackId: string;
  courseId: string;
  title: string;
  description?: string;
  videoUrl?: string;
  order: number;
  status: LearningContentStatus;
  audience?: LearningAudienceConfig;
  // Publico efetivo (trilha ∩ curso ∩ modulo) denormalizado pelo backend
  // para que as regras do Firestore filtrem sem leituras em cascata.
  effectiveAudienceRoles?: string[];
  effectiveAudienceBelts?: string[];
  passingScore: number;
  requiredWatchPercent: number;
  quizQuestionCount: number;
  contentBlockCount: number;
  createdAt: FirebaseFirestore.Timestamp;
  updatedAt: FirebaseFirestore.Timestamp;
}

export interface LearningLessonBlockDoc {
  lessonId: string;
  trackId: string;
  courseId: string;
  type: LearningLessonBlockType;
  title: string;
  order: number;
  sourceUrl?: string;
  storagePath?: string;
  mimeType?: string;
  fileName?: string;
  thumbnailUrl?: string;
  effectiveAudienceRoles?: string[];
  effectiveAudienceBelts?: string[];
  // Status do modulo dono, denormalizado para que a regra do Firestore possa
  // autorizar o bloco sem um `get()` na aula. Opcional por causa do conteudo
  // anterior ao backfill.
  lessonStatus?: LearningContentStatus;
  createdAt: FirebaseFirestore.Timestamp;
  updatedAt: FirebaseFirestore.Timestamp;
}

export interface LearningQuizQuestionDoc {
  prompt: string;
  options: string[];
  correctOptionIndex: number;
}

export interface LearningQuizDoc {
  lessonId: string;
  trackId: string;
  courseId: string;
  passingScore: number;
  questions: LearningQuizQuestionDoc[];
  createdAt: FirebaseFirestore.Timestamp;
  updatedAt: FirebaseFirestore.Timestamp;
}

export interface LearningProgressDoc {
  academyId: string;
  userId: string;
  userDisplayName: string;
  trackId: string;
  courseId: string;
  lessonId: string;
  videoSecondsWatched: number;
  durationSeconds: number;
  watchPercent: number;
  videoCompleted: boolean;
  quizReady: boolean;
  quizPassed: boolean;
  lessonCompleted?: boolean;
  completedContentIds?: string[];
  contentProgressMap?: Record<string, number>;
  contentCompletionPercent?: number;
  contentCompleted?: boolean;
  lastScore: number;
  bestScore: number;
  attemptCount: number;
  unlockedAt: FirebaseFirestore.Timestamp;
  passedAt?: FirebaseFirestore.Timestamp;
  lastAttemptAt?: FirebaseFirestore.Timestamp;
  createdAt: FirebaseFirestore.Timestamp;
  updatedAt: FirebaseFirestore.Timestamp;
}

export interface LearningQuizAttemptDoc {
  academyId: string;
  userId: string;
  userDisplayName: string;
  trackId: string;
  courseId: string;
  lessonId: string;
  answers: number[];
  scorePercent: number;
  passed: boolean;
  attemptNumber: number;
  createdAt: FirebaseFirestore.Timestamp;
  updatedAt: FirebaseFirestore.Timestamp;
}

export interface ProductPriceHistoryEntry {
  changedAt: FirebaseFirestore.Timestamp;
  changedBy?: string;
  changedByName?: string;
  purchasePrice: number;
  salePrice: number;
  salePriceFilial?: number;
  salePriceDiretoria?: number;
}

export interface FinanceProductDoc {
  name: string;
  category: string;
  description?: string;
  purchasePrice: number;
  salePrice: number;
  salePriceFilial?: number;
  salePriceDiretoria?: number;
  stockCurrent: number;
  stockMinimum: number;
  status: FinanceStatus;
  priceHistory?: ProductPriceHistoryEntry[];
  createdBy: string;
  createdAt: FirebaseFirestore.Timestamp;
  updatedAt: FirebaseFirestore.Timestamp;
}

export interface FinanceServiceDoc {
  academyId: string;
  name: string;
  category?: string;
  description?: string;
  cost: number;
  salePrice: number;
  salePriceFilial?: number;
  salePriceDiretoria?: number;
  status: FinanceStatus;
  createdBy: string;
  createdAt: FirebaseFirestore.Timestamp;
  updatedAt: FirebaseFirestore.Timestamp;
}

export type FinanceBuyerType = 'filial' | 'diretoria' | 'individuo';
export type FinanceSaleType = 'product' | 'service';

export interface FinanceSaleDoc {
  academyId: string;
  saleType?: FinanceSaleType;
  buyerType: FinanceBuyerType;
  buyerAcademyId?: string;
  customerId?: string;
  customerName: string;
  sellerId?: string;
  sellerName?: string;
  saleDate: FirebaseFirestore.Timestamp;
  paymentMethod?: string;
  paymentStatus: FinanceSalePaymentStatus;
  paidAt?: FirebaseFirestore.Timestamp;
  dueDate?: FirebaseFirestore.Timestamp;
  subtotal: number;
  discountTotal: number;
  total: number;
  amountReceived: number;
  balanceDue: number;
  notes?: string;
  cancelledAt?: FirebaseFirestore.Timestamp;
  cancelledBy?: string;
  createdBy: string;
  createdAt: FirebaseFirestore.Timestamp;
  updatedAt: FirebaseFirestore.Timestamp;
}

export interface FinanceSaleItemDoc {
  academyId: string;
  saleId: string;
  type: FinanceSaleItemType;
  itemId: string;
  itemName: string;
  quantity: number;
  unitPrice: number;
  unitCost: number;
  discount: number;
  finalUnitPrice: number;
  total: number;
  beneficiaryName?: string;
  beneficiaryUserId?: string;
  createdAt: FirebaseFirestore.Timestamp;
  updatedAt: FirebaseFirestore.Timestamp;
}

export interface FinancePaymentDoc {
  academyId: string;
  saleId: string;
  amount: number;
  paymentDate: FirebaseFirestore.Timestamp;
  paymentMethod: string;
  notes?: string;
  status: FinanceRevenueStatus;
  reversalOfPaymentId?: string;
  createdBy: string;
  createdAt: FirebaseFirestore.Timestamp;
  updatedAt: FirebaseFirestore.Timestamp;
}

export interface FinanceRevenueDoc {
  academyId: string;
  category: string;
  description: string;
  amount: number;
  receivedAt: FirebaseFirestore.Timestamp;
  paymentMethod?: string;
  origin: FinanceRevenueOrigin;
  status: FinanceRevenueStatus;
  saleId?: string;
  paymentId?: string;
  reversalOfRevenueId?: string;
  createdBy: string;
  createdAt: FirebaseFirestore.Timestamp;
  updatedAt: FirebaseFirestore.Timestamp;
}

export interface FinanceExpenseDoc {
  academyId: string;
  category: string;
  description: string;
  amount: number;
  dueDate: FirebaseFirestore.Timestamp;
  paidAt?: FirebaseFirestore.Timestamp;
  status: FinanceExpenseStatus;
  supplier?: string;
  notes?: string;
  createdBy: string;
  createdAt: FirebaseFirestore.Timestamp;
  updatedAt: FirebaseFirestore.Timestamp;
}

export interface InventoryMovementDoc {
  academyId: string;
  productId: string;
  productName: string;
  type: InventoryMovementType;
  quantityDelta: number;
  stockBefore: number;
  stockAfter: number;
  saleId?: string;
  reason?: string;
  createdBy: string;
  createdAt: FirebaseFirestore.Timestamp;
}

// Item de uma retirada de estoque com acerto ("vale").
export interface FinanceWithdrawalItemDoc {
  productId: string;
  productName: string;
  quantity: number;
  unitValue: number;
  total: number;
}

// Retirada de estoque que gera um valor a receber ("vale") atrelado a quem retirou.
export interface FinanceWithdrawalDoc {
  academyId: string;
  debtorUserId: string;
  debtorName: string;
  items: FinanceWithdrawalItemDoc[];
  total: number;
  amountReceived: number;
  balanceDue: number;
  status: FinanceSalePaymentStatus;
  notes?: string;
  withdrawnAt: FirebaseFirestore.Timestamp;
  cancelledAt?: FirebaseFirestore.Timestamp;
  cancelledBy?: string;
  cancelReason?: string;
  createdBy: string;
  createdAt: FirebaseFirestore.Timestamp;
  updatedAt: FirebaseFirestore.Timestamp;
}

export interface NotificationDoc {
  academyId: string;
  title: string;
  body: string;
  channel: NotificationChannel;
  kind: NotificationKind;
  status: NotificationStatus;
  createdBy: string;
  createdAt: FirebaseFirestore.Timestamp;
  updatedAt: FirebaseFirestore.Timestamp;
  deliveredAt?: FirebaseFirestore.Timestamp;
  readAt?: FirebaseFirestore.Timestamp;
  recipientUserId?: string;
  targetRole?: Role;
  targetBelt?: string;
  actionRef?: string;
  data?: Record<string, string>;
  // Comunicado de origem (notification_broadcasts): agrupa as copias de cada
  // destinatario para a lista de enviados, edicao, exclusao e contagem de lidos.
  broadcastId?: string;
}

export type BroadcastAudience = 'all' | 'adult' | 'kids';
export type BroadcastStatus = 'scheduled' | 'sending' | 'sent' | 'failed';

export interface BroadcastFilters {
  roles?: Role[];
  belts?: string[];
  // Pessoas escolhidas uma a uma: quando preenchido, os demais filtros nao se aplicam.
  userIds?: string[];
  audience: BroadcastAudience;
  onlyActive: boolean;
  onlyCompetitors: boolean;
}

export interface NotificationBroadcastDoc {
  academyId: string;
  title: string;
  body: string;
  channel: NotificationChannel;
  filters: BroadcastFilters;
  status: BroadcastStatus;
  scheduledAt?: FirebaseFirestore.Timestamp;
  sentAt?: FirebaseFirestore.Timestamp;
  createdBy: string;
  createdByName: string;
  createdAt: FirebaseFirestore.Timestamp;
  updatedAt: FirebaseFirestore.Timestamp;
  recipientCount: number;
  tokenCount: number;
  pushSent: number;
  pushFailed: number;
  readCount: number;
  failureReason?: string;
}

export interface JoinRequestDoc {
  academyId: string;
  academyName: string;
  authUid: string;
  email: string;
  cpf: string;
  firstName: string;
  lastName: string;
  displayName: string;
  phone?: string;
  birthDate: string;
  kidsCategory?: KidsCategory;
  isCompetitor: boolean;
  requestedBelt: string;
  requestedGrade: number;
  approvedBelt?: string;
  approvedGrade?: number;
  status: JoinRequestStatus;
  requestGroupId?: string;
  origin?: 'signup' | 'additional';
  createdAt: FirebaseFirestore.Timestamp;
  updatedAt: FirebaseFirestore.Timestamp;
  resolvedAt?: FirebaseFirestore.Timestamp;
  resolvedBy?: string;
  resolvedByRole?: Role;
  editedBy?: string;
  editedByRole?: Role;
  editedAt?: FirebaseFirestore.Timestamp;
  transferredFromAcademyId?: string;
  transferredFromAcademyName?: string;
  transferredBy?: string;
  transferredByRole?: Role;
  transferredAt?: FirebaseFirestore.Timestamp;
  notificationDismissedAt?: FirebaseFirestore.Timestamp;
}

export interface ReactivationRequestDoc {
  academyId: string;
  userId: string;
  userDisplayName: string;
  userEmail: string;
  status: ReactivationRequestStatus;
  requestedAt: FirebaseFirestore.Timestamp;
  resolvedAt?: FirebaseFirestore.Timestamp;
  resolvedBy?: string;
  resolvedByRole?: Role;
  notificationDismissedAt?: FirebaseFirestore.Timestamp;
  createdAt: FirebaseFirestore.Timestamp;
  updatedAt: FirebaseFirestore.Timestamp;
}

export const DEFAULT_PROGRESSION_RULES: ProgressionRules = {
  version: 2,
  schema: 'v2',
  adult: {
    belts: [
      { belt: 'white', stripeEvery: 30, maxStripes: 4, beltPromotionOffset: 1 },
      { belt: 'blue', stripeEvery: 65, maxStripes: 4, beltPromotionOffset: 1 },
      { belt: 'purple', stripeEvery: 75, maxStripes: 4, beltPromotionOffset: 1 },
      { belt: 'brown', stripeEvery: 85, maxStripes: 4, beltPromotionOffset: 1 },
      { belt: 'black', stripeEvery: 0, maxStripes: 0 },
    ],
  },
  kids: {
    level_infantil: {
      belts: [
        { belt: 'white', stripeEvery: 15, maxStripes: 4, beltPromotionOffset: 1 },
        { belt: 'gray-white', stripeEvery: 15, maxStripes: 4, beltPromotionOffset: 1 },
        { belt: 'gray', stripeEvery: 15, maxStripes: 4, beltPromotionOffset: 1 },
        { belt: 'gray-black', stripeEvery: 15, maxStripes: 4, beltPromotionOffset: 1 },
        { belt: 'yellow-white', stripeEvery: 30, maxStripes: 4, beltPromotionOffset: 1 },
        { belt: 'yellow', stripeEvery: 30, maxStripes: 4, beltPromotionOffset: 1 },
        { belt: 'yellow-black', stripeEvery: 30, maxStripes: 4, beltPromotionOffset: 1 },
        { belt: 'orange-white', stripeEvery: 30, maxStripes: 4, beltPromotionOffset: 1 },
        { belt: 'orange', stripeEvery: 30, maxStripes: 4, beltPromotionOffset: 1 },
        { belt: 'orange-black', stripeEvery: 30, maxStripes: 4, beltPromotionOffset: 1 },
        { belt: 'green-white', stripeEvery: 25, maxStripes: 4, beltPromotionOffset: 1 },
        { belt: 'green', stripeEvery: 25, maxStripes: 4, beltPromotionOffset: 1 },
        { belt: 'green-black', stripeEvery: 25, maxStripes: 4, beltPromotionOffset: 1 },
      ],
    },
  },
};

export const RANKING_WEIGHTS = {
  attendance: 10,
  currentStreak: 15,
  longestStreak: 5,
};
