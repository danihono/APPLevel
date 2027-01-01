import { FieldValue, Timestamp } from 'firebase-admin/firestore';
import { AcademyDoc, COLLECTIONS, UserDoc } from '../domain/models';
import { assertCondition } from '../lib/errors';
import { db } from '../lib/firebase';
import { normalizeBeltId, resolveBeltPosition } from './progression';

const FAILED_PRECONDITION = 9; // codigo gRPC

// O total do aluno (perfil e progresso de faixa) soma as presencas de todas as unidades. Ranking,
// missoes, limite diario e numeros da academia continuam por unidade.

function userAttendancesQuery(userId: string, academyId?: string): FirebaseFirestore.Query {
  const query = db.collection(COLLECTIONS.attendances).where('userId', '==', userId);
  return academyId ? query.where('academyId', '==', academyId) : query;
}

// Presencas que contam (sem bonus). Sem academyId, soma todas as unidades.
export async function countCountedAttendances(
  userId: string,
  academyId?: string,
  transaction?: FirebaseFirestore.Transaction,
): Promise<number> {
  const query = userAttendancesQuery(userId, academyId);
  const totalQuery = query.count();
  const nonCountingQuery = query.where('countsAsAttendance', '==', false).count();
  const [total, nonCounting] = await Promise.all(
    transaction
      ? [transaction.get(totalQuery), transaction.get(nonCountingQuery)]
      : [totalQuery.get(), nonCountingQuery.get()],
  );
  return total.data().count - nonCounting.data().count;
}

// Ultima presenca que conta em qualquer uma das unidades informadas. Uma consulta por unidade usa o
// indice que ja existe (academyId, userId, checkedInAt).
export async function findLastAttendanceAt(userId: string, academyIds: string[]): Promise<Timestamp | undefined> {
  const latestByUnit = await Promise.all(academyIds.map(async (academyId) => {
    const snapshot = await userAttendancesQuery(userId, academyId).orderBy('checkedInAt', 'desc').limit(20).get();
    return snapshot.docs
      .find((doc) => doc.get('countsAsAttendance') !== false)
      ?.get('checkedInAt') as Timestamp | undefined;
  }));
  return latestByUnit.reduce<Timestamp | undefined>(
    (latest, current) => (current && (!latest || current.toMillis() > latest.toMillis()) ? current : latest),
    undefined,
  );
}

// Passa o aluno, uma unica vez, da contagem antiga (so a unidade ativa) para a soma de todas.
//
// As aulas antigas de outra unidade entram no total, mas NAO adiantam o grau atual: o marco da faixa
// anda junto com o total e o progresso exibido fica o mesmo. Dali em diante, toda aula nova soma.
// O marco pode ficar negativo (aluno colocado manualmente no grau); a conta e a mesma.
//
// `fallbackAcademyId` vale para quem nao tem unidade ativa gravada.
export async function ensureAllUnitsTotals(userId: string, fallbackAcademyId?: string): Promise<UserDoc> {
  const userRef = db.collection(COLLECTIONS.users).doc(userId);

  for (let attempt = 1; ; attempt += 1) {
    const conversion = await readAllUnitsConversion(userRef, userId, fallbackAcademyId);
    if (!conversion.patch) {
      return conversion.user;
    }

    // Grava so se o cadastro nao mudou desde a leitura: dois recalculos ao mesmo tempo nao convertem
    // em dobro, e nenhum deles segura trava enquanto a proxima presenca do aluno e gravada.
    const batch = db.batch();
    batch.update(userRef, conversion.patch, { lastUpdateTime: conversion.updateTime });
    for (const pending of conversion.pendingGraduations) {
      batch.update(pending, { attendanceTarget: FieldValue.increment(conversion.targetShift) });
    }
    try {
      await batch.commit();
      return { ...conversion.user, ...conversion.patch };
    } catch (error) {
      if ((error as { code?: unknown }).code !== FAILED_PRECONDITION || attempt >= 5) {
        throw error;
      }
    }
  }
}

interface AllUnitsConversion {
  user: UserDoc;
  updateTime: Timestamp;
  // Ausente = nada a converter.
  patch?: Pick<UserDoc, 'attendanceTotalsAllUnits' | 'attendanceCountAtBeltStart'>;
  // Pendencias de graduacao cuja meta anda junto com o marco.
  pendingGraduations: FirebaseFirestore.DocumentReference[];
  targetShift: number;
}

// Transacao somente leitura: as contagens e o cadastro sao do mesmo instante, sem travar ninguem.
function readAllUnitsConversion(
  userRef: FirebaseFirestore.DocumentReference,
  userId: string,
  fallbackAcademyId?: string,
): Promise<AllUnitsConversion> {
  return db.runTransaction(async (transaction) => {
    const userSnap = await transaction.get(userRef);
    assertCondition(userSnap.exists, 'not-found', 'Usuario nao encontrado.');
    const user = userSnap.data() as UserDoc;
    const unchanged = { user, updateTime: userSnap.updateTime as Timestamp, pendingGraduations: [], targetShift: 0 };
    const academyId = user.academyId?.trim() || fallbackAcademyId;
    if (user.attendanceTotalsAllUnits || !academyId) {
      return unchanged;
    }

    const [allUnits, activeUnit] = await Promise.all([
      countCountedAttendances(userId, undefined, transaction),
      countCountedAttendances(userId, academyId, transaction),
    ]);

    // So uma unidade (quase todo mundo) ou faixa preta (progride por tempo): nada a ajustar.
    if (allUnits === activeUnit || normalizeBeltId(user.belt) === 'black') {
      return { ...unchanged, patch: { attendanceTotalsAllUnits: true } };
    }

    const [academySnap, rankingSnap, pendingGraduations] = await Promise.all([
      transaction.get(db.collection(COLLECTIONS.academies).doc(academyId)),
      transaction.get(
        db.collection(COLLECTIONS.rankings).where('academyId', '==', academyId).where('userId', '==', userId).limit(1),
      ),
      transaction.get(
        db.collection(COLLECTIONS.graduationRequests).where('userId', '==', userId).where('status', '==', 'pending'),
      ),
    ]);

    const bonus = Math.max(0, Math.floor(user.attendanceCountBonus ?? 0));
    const previous = resolveBeltPosition(
      user.belt,
      user.stripes,
      activeUnit + bonus,
      (academySnap.data() as AcademyDoc | undefined)?.progressionRules,
      {
        birthDate: user.birthDate,
        kidsCategory: user.kidsCategory,
        attendanceCountBonus: bonus,
        attendanceCountAtBeltStart: user.attendanceCountAtBeltStart ?? null,
      },
    );
    let position = previous.position;

    // Transferido que ainda nao foi recalculado na unidade nova (todo recalculo grava o ranking dela):
    // o que ele ve hoje ainda e o progresso da unidade antiga. Parte dele, mais as aulas ja feitas aqui.
    if (rankingSnap.empty) {
      // A ordem decrescente e a do indice que ja existe (academyId, userId, checkedInAt desc).
      const newQuery = userAttendancesQuery(userId, academyId).orderBy('checkedInAt', 'desc');
      const newSnap = await transaction.get(
        user.lastAttendanceAt ? newQuery.where('checkedInAt', '>', user.lastAttendanceAt) : newQuery,
      );
      const newClasses = newSnap.docs.filter((doc) => doc.get('countsAsAttendance') !== false).length;
      const displayed = Math.max(
        user.currentBeltProgress ?? 0,
        previous.stripeFloor + (user.currentStripeProgress ?? 0),
      );
      position = Math.max(position, displayed + newClasses);
    }

    const attendanceCountAtBeltStart = allUnits + bonus - position;
    return {
      ...unchanged,
      patch: { attendanceCountAtBeltStart, attendanceTotalsAllUnits: true },
      // Sem mover a meta gravada, a pendencia seria trocada por outra igual e o professor receberia o
      // mesmo aviso de graduacao duas vezes.
      pendingGraduations: pendingGraduations.docs.map((doc) => doc.ref),
      targetShift: attendanceCountAtBeltStart - previous.start,
    };
  }, { readOnly: true });
}
