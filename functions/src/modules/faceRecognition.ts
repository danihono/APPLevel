import { Timestamp } from 'firebase-admin/firestore';
import { logger } from 'firebase-functions/v2';
import { onCall } from 'firebase-functions/v2/https';
import { type ClassDoc, COLLECTIONS, type FaceProfileDoc, type UserDoc } from '../domain/models';
import { getRequestContext, getUserDoc, type RequestContext } from '../lib/context';
import { assertCondition } from '../lib/errors';
import { db } from '../lib/firebase';
import { optionalString, requiredString } from '../lib/payload';
import { distanceToPerson, type FaceCandidate, matchFaces, SAME_PERSON_DISTANCE } from '../services/faceMatching';
import { analyzeFaces, type DetectedFace, FACE_MODEL_VERSION, InvalidImageError } from '../services/faceRecognition';

const callableOptions = { region: 'southamerica-east1', invoker: 'public' as const };
// A IA ocupa CPU e memoria: uma foto por instancia. O callableProxy desiste em 60s, entao nao
// adianta deixar rodar mais que isso.
const recognitionOptions = {
  ...callableOptions,
  memory: '2GiB' as const,
  cpu: 2,
  concurrency: 1,
  timeoutSeconds: 60,
  maxInstances: 10,
};

export const MAX_FACE_PHOTOS = 5;
const MAX_IMAGE_BYTES = 8 * 1024 * 1024;
/** Lado minimo (px) do rosto na foto de cadastro. */
const MIN_ENROLL_FACE_SIDE = 90;

function requiredImage(data: unknown): Buffer {
  const value = requiredString(data, 'imageBase64').replace(/^data:image\/[a-z+.-]+;base64,/i, '');
  assertCondition(value.length <= Math.ceil((MAX_IMAGE_BYTES * 4) / 3), 'invalid-argument', 'A foto e grande demais.');
  const image = Buffer.from(value, 'base64');
  assertCondition(image.length > 0, 'invalid-argument', 'Nao foi possivel ler a foto.');
  return image;
}

async function detectFaces(image: Buffer): Promise<DetectedFace[]> {
  try {
    return await analyzeFaces(image);
  } catch (error) {
    assertCondition(!(error instanceof InvalidImageError), 'invalid-argument', 'Nao foi possivel ler a foto.');
    logger.error('Falha no reconhecimento facial', error);
    throw error;
  }
}

function isMinor(user: UserDoc): boolean {
  // Mesma conta do FacePhotoPanel. kidsCategory pode ter ficado de quando o aluno era crianca, entao
  // so decide quando nao ha nascimento valido.
  const birth = user.birthDate ? new Date(user.birthDate) : null;
  if (!birth || Number.isNaN(birth.valueOf())) {
    return !!user.kidsCategory;
  }
  const adultAt = new Date(birth);
  adultAt.setUTCFullYear(adultAt.getUTCFullYear() + 18);
  return adultAt.getTime() > Date.now();
}

/** O proprio aluno, ou a equipe da unidade dele. */
async function resolveTargetStudent(
  actor: RequestContext,
  data: unknown,
): Promise<{ userId: string; user: UserDoc }> {
  const userId = optionalString(data, 'userId') ?? actor.uid;
  const user = userId === actor.uid ? actor.user : await getUserDoc(userId);
  if (userId !== actor.uid) {
    assertCondition(
      actor.role === 'superadmin' || (actor.role === 'professor' && user.academyId === actor.academyId),
      'permission-denied',
      'Voce so pode cadastrar rostos de alunos da sua academia.',
    );
  }
  assertCondition(user.role === 'student', 'failed-precondition', 'O reconhecimento facial e so para alunos.');
  return { userId, user };
}

/** Vetores gravados por um modelo antigo nao sao comparaveis: contam como nao cadastrados. */
function currentDescriptors(profile: FaceProfileDoc | undefined): number[][] {
  return profile?.modelVersion === FACE_MODEL_VERSION ? profile.samples.map((sample) => sample.descriptor) : [];
}

/**
 * Cadastra uma foto de rosto. A foto em si NAO e guardada: so o vetor numerico, numa colecao que
 * nenhum cliente consegue ler. Exige consentimento (dado biometrico e sensivel na LGPD).
 */
export const addFacePhoto = onCall(recognitionOptions, async (request) => {
  const actor = await getRequestContext(request, 'student');
  const { userId, user } = await resolveTargetStudent(actor, request.data);
  const payload = request.data as { consent?: unknown; guardianConsent?: unknown };
  assertCondition(payload.consent === true, 'failed-precondition', 'E preciso autorizar o reconhecimento facial.');
  const minor = isMinor(user);
  assertCondition(
    !minor || payload.guardianConsent === true,
    'failed-precondition',
    'Aluno menor de idade: o responsavel precisa autorizar o reconhecimento facial.',
  );

  const faces = await detectFaces(requiredImage(request.data));
  assertCondition(faces.length > 0, 'failed-precondition', 'Nao encontramos um rosto nessa foto. Tente de frente e com mais luz.');
  assertCondition(faces.length === 1, 'failed-precondition', 'A foto precisa ter so uma pessoa.');
  assertCondition(faces[0].side >= MIN_ENROLL_FACE_SIDE, 'failed-precondition', 'O rosto esta muito longe. Chegue mais perto da camera.');
  const { descriptor } = faces[0];

  const userRef = db.collection(COLLECTIONS.users).doc(userId);
  const profileRef = db.collection(COLLECTIONS.faceProfiles).doc(userId);
  const photoCount = await db.runTransaction(async (transaction) => {
    const [userSnap, profileSnap] = await Promise.all([transaction.get(userRef), transaction.get(profileRef)]);
    // A conta pode ter sido excluida enquanto a foto era analisada.
    assertCondition(userSnap.exists, 'not-found', 'Usuario nao encontrado.');
    const profile = profileSnap.data() as FaceProfileDoc | undefined;
    const existing = currentDescriptors(profile);
    assertCondition(existing.length < MAX_FACE_PHOTOS, 'failed-precondition', 'Limite de fotos atingido. Apague as atuais para cadastrar de novo.');
    assertCondition(
      existing.length === 0 || distanceToPerson(descriptor, existing) <= SAME_PERSON_DISTANCE,
      'failed-precondition',
      'Esse rosto nao parece o das outras fotos cadastradas.',
    );

    const now = Timestamp.now();
    const next: FaceProfileDoc = {
      modelVersion: FACE_MODEL_VERSION,
      samples: [...(existing.length > 0 ? profile!.samples : []), { descriptor, createdAt: now }],
      consent: { acceptedAt: now, acceptedBy: actor.uid, byGuardian: minor },
      updatedAt: now,
    };
    transaction.set(profileRef, next);
    transaction.update(userRef, { facePhotoCount: next.samples.length, updatedAt: now });
    return next.samples.length;
  });

  return { userId, photoCount };
});

/** Apaga o cadastro facial. E tambem como o aluno retira o consentimento. */
export const removeFacePhotos = onCall(callableOptions, async (request) => {
  const actor = await getRequestContext(request, 'student');
  const { userId } = await resolveTargetStudent(actor, request.data);
  const batch = db.batch();
  batch.delete(db.collection(COLLECTIONS.faceProfiles).doc(userId));
  batch.update(db.collection(COLLECTIONS.users).doc(userId), { facePhotoCount: 0, updatedAt: Timestamp.now() });
  await batch.commit();
  return { userId, photoCount: 0 };
});

async function loadCandidates(academyId: string): Promise<FaceCandidate[]> {
  const students = await db
    .collection(COLLECTIONS.users)
    .where('academyId', '==', academyId)
    .where('role', '==', 'student')
    .select('status', 'facePhotoCount')
    .get();
  const refs = students.docs
    .filter((doc) => doc.get('status') !== 'suspended' && (doc.get('facePhotoCount') ?? 0) > 0)
    .map((doc) => db.collection(COLLECTIONS.faceProfiles).doc(doc.id));
  if (refs.length === 0) {
    return [];
  }
  const profiles = await db.getAll(...refs);
  return profiles
    .map((doc) => ({ userId: doc.id, descriptors: currentDescriptors(doc.data() as FaceProfileDoc | undefined) }))
    .filter((candidate) => candidate.descriptors.length > 0);
}

/**
 * Sugere quem esta na foto do grupo. NAO grava presenca: o professor confere e cada nome aprovado
 * passa pelo registerAttendance, com todas as regras de sempre. A foto nao e guardada.
 */
export const recognizeClassPhoto = onCall(recognitionOptions, async (request) => {
  const actor = await getRequestContext(request, 'professor');
  const classId = requiredString(request.data, 'classId');
  const image = requiredImage(request.data);

  const classSnap = await db.collection(COLLECTIONS.classes).doc(classId).get();
  assertCondition(classSnap.exists, 'not-found', 'Aula nao encontrada.');
  const classData = classSnap.data() as ClassDoc;
  assertCondition(
    classData.academyId === actor.academyId || actor.role === 'superadmin',
    'permission-denied',
    'Aula fora da sua academia.',
  );
  assertCondition(
    classData.status === 'active' || classData.status === 'finished',
    'failed-precondition',
    'A aula precisa estar ativa para registrar presenca.',
  );

  const candidates = await loadCandidates(classData.academyId);
  assertCondition(
    candidates.length > 0,
    'failed-precondition',
    'Nenhum aluno desta academia cadastrou o rosto ainda.',
  );

  const faces = await detectFaces(image);
  const matches = new Map(
    matchFaces(faces.map((face) => face.descriptor), candidates).map((match) => [match.faceIndex, match]),
  );

  return {
    classId,
    enrolledCount: candidates.length,
    faces: faces.map((face, index) => ({
      box: face.box,
      userId: matches.get(index)?.userId ?? null,
      confidence: matches.get(index)?.confidence ?? null,
    })),
  };
});
