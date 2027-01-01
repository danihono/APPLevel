import { Timestamp } from 'firebase-admin/firestore';
import { AttendanceDoc, COLLECTIONS } from '../domain/models';
import { db } from '../lib/firebase';
import type { CountingDecision } from './attendanceRules';

// Pedido de presenca ("Solicitar presenca") x presenca gravada: quando a presenca existe, o pedido
// ja foi atendido e nao pode continuar na lista do professor.

export interface RecordedAttendance extends CountingDecision {
  attendanceId: string;
}

export function classUserAttendanceQuery(academyId: string, classId: string, userId: string) {
  return db
    .collection(COLLECTIONS.attendances)
    .where('academyId', '==', academyId)
    .where('classId', '==', classId)
    .where('userId', '==', userId)
    .limit(1);
}

export function pendingAttendanceRequestsQuery(classId: string, userId: string) {
  return db
    .collection(COLLECTIONS.attendanceRequests)
    .where('userId', '==', userId)
    .where('classId', '==', classId)
    .where('status', '==', 'pending');
}

export async function findAttendance(
  academyId: string,
  classId: string,
  userId: string,
): Promise<RecordedAttendance | null> {
  const snapshot = await classUserAttendanceQuery(academyId, classId, userId).get();

  if (snapshot.empty) {
    return null;
  }

  const attendance = snapshot.docs[0].data() as AttendanceDoc;
  return {
    attendanceId: snapshot.docs[0].id,
    // Presencas antigas nao tem o campo: contam normalmente.
    countsAsAttendance: attendance.countsAsAttendance ?? true,
    nonCountingReason: attendance.nonCountingReason,
  };
}

// Presenca gravada por qualquer caminho atende o pedido que o aluno tinha feito para a mesma aula.
export async function closePendingAttendanceRequests(attendance: AttendanceDoc): Promise<number> {
  const snapshot = await pendingAttendanceRequestsQuery(attendance.classId, attendance.userId).get();
  const requests = snapshot.docs.filter((doc) => doc.get('academyId') === attendance.academyId);
  if (requests.length === 0) {
    return 0;
  }

  const now = Timestamp.now();
  const batch = db.batch();
  for (const doc of requests) {
    batch.update(doc.ref, {
      status: 'approved',
      reviewedAt: now,
      reviewedBy: attendance.checkedInBy,
      reviewedByRole: attendance.checkedInByRole,
      updatedAt: now,
    });
  }
  await batch.commit();
  return requests.length;
}
