import { COLLECTIONS, type AcademyDoc } from '../domain/models';
import type { RequestContext } from './context';
import { assertCondition } from './errors';
import { db } from './firebase';

/**
 * Head Coach = professor marcado em `academies/{id}.headCoachUserId`. Nao e um papel no JWT:
 * o usuario continua `professor` (e passa por todas as checagens de staff) e ganha os poderes
 * extras so na propria unidade. Se ele mudar de unidade ou de papel, o campo fica velho mas
 * sem efeito, porque as tres condicoes abaixo deixam de valer.
 */
export async function getAcademyHeadCoachId(academyId: string): Promise<string | null> {
  const normalizedAcademyId = academyId.trim();
  if (!normalizedAcademyId) {
    return null;
  }

  const snapshot = await db.collection(COLLECTIONS.academies).doc(normalizedAcademyId).get();
  if (!snapshot.exists) {
    return null;
  }

  const headCoachUserId = (snapshot.data() as Partial<AcademyDoc>).headCoachUserId;
  return typeof headCoachUserId === 'string' && headCoachUserId.trim().length > 0
    ? headCoachUserId
    : null;
}

export async function isAcademyHeadCoach(actor: RequestContext, academyId: string): Promise<boolean> {
  if (actor.role !== 'professor' || !academyId || actor.academyId !== academyId) {
    return false;
  }

  return (await getAcademyHeadCoachId(academyId)) === actor.uid;
}

export async function assertSuperadminOrHeadCoach(actor: RequestContext, academyId: string): Promise<void> {
  if (actor.role === 'superadmin') {
    return;
  }

  assertCondition(
    await isAcademyHeadCoach(actor, academyId),
    'permission-denied',
    'Apenas o superadmin ou o Head Coach da unidade pode executar esta operacao.',
  );
}

/**
 * "Acima dos professores": so o superadmin altera papel ou unidade do Head Coach.
 */
export async function assertNotProtectedHeadCoach(
  actor: RequestContext,
  targetUserId: string,
  targetAcademyId: string,
): Promise<void> {
  if (actor.role === 'superadmin') {
    return;
  }

  assertCondition(
    (await getAcademyHeadCoachId(targetAcademyId)) !== targetUserId,
    'permission-denied',
    'Apenas o superadmin pode alterar o Head Coach da unidade.',
  );
}
