/**
 * Head Coach = professor responsavel pela unidade, marcado em `academies/{id}.headCoachUserId`.
 * Nao e um papel separado no login: o usuario continua `professor` e ganha a visao da unidade
 * inteira (pendencias de todos os professores, numeros da unidade na aba Academia, ajustes e equipe).
 * Se ele mudar de unidade ou de papel, o campo fica velho mas sem efeito.
 */
export function isHeadCoachOf(
  academy: { id: string; headCoachUserId?: string | null } | null | undefined,
  user: { id: string; role: string; academyId: string } | null | undefined,
): boolean {
  if (!academy || !user || !academy.headCoachUserId) {
    return false;
  }

  return user.role === 'professor'
    && user.academyId === academy.id
    && academy.headCoachUserId === user.id;
}
