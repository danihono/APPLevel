import { AttendanceDoc, AttendanceRequestDoc, COLLECTIONS } from '../domain/models';
import { app, db } from '../lib/firebase';
import { classUserAttendanceQuery, closePendingAttendanceRequests } from '../services/attendanceRequests';

// Script de limpeza: fecha os pedidos de presenca que ja foram atendidos.
//
// Ate a correcao em onAttendanceCreated (modules/attendance.ts), gravar a presenca por QR, marcacao
// manual ou foto nao fechava o pedido que o aluno tinha feito para a mesma aula, e ele ficava parado
// em Avisos > Solicitacoes. Pedidos novos ja se fecham sozinhos; este script limpa os antigos.
//
// Para cada pedido pendente: se a presenca do aluno naquela aula existe, marca o pedido como aprovado
// (sem criar presenca nem avisar o aluno). Pedido sem presenca continua pendente. Rodar duas vezes nao
// muda o resultado.
//
// Uso (com as credenciais admin do projeto, igual ao bootstrap:tenant):
//   npm run firebase:fix:attendance-requests -- [--academyId=<id do documento>] [--dryRun]
//
// Sem --academyId, varre todas as academias. Use --dryRun para apenas listar sem gravar.

interface SweepArgs {
  academyId?: string;
  dryRun: boolean;
}

function parseArgs(argv: string[]): SweepArgs {
  const parsed = new Map<string, string>();

  for (let index = 0; index < argv.length; index += 1) {
    const item = argv[index];
    if (!item.startsWith('--')) {
      continue;
    }

    const [rawKey, rawValue] = item.slice(2).split('=');
    if (rawValue != null) {
      parsed.set(rawKey, rawValue);
      continue;
    }

    const nextValue = argv[index + 1];
    if (nextValue && !nextValue.startsWith('--')) {
      parsed.set(rawKey, nextValue);
      index += 1;
    } else {
      parsed.set(rawKey, 'true');
    }
  }

  return {
    academyId: parsed.get('academyId')?.trim() || undefined,
    dryRun: parsed.get('dryRun') === 'true',
  };
}

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));

  // Um `gcloud auth application-default login` feito para outra coisa aponta o script para OUTRO
  // banco sem avisar. Imprime sempre o projeto antes de gravar.
  const projectId = app.options.projectId
    ?? process.env.GOOGLE_CLOUD_PROJECT
    ?? process.env.GCLOUD_PROJECT
    ?? '(desconhecido)';
  console.log(`[projeto] conectado em "${projectId}". Confira antes de gravar.`);

  if (args.academyId) {
    const academy = await db.collection(COLLECTIONS.academies).doc(args.academyId).get();
    if (!academy.exists) {
      throw new Error(`Academia com id "${args.academyId}" nao encontrada neste projeto.`);
    }
  }

  const snapshot = await db.collection(COLLECTIONS.attendanceRequests).where('status', '==', 'pending').get();
  const pending = snapshot.docs.filter((doc) => !args.academyId || doc.get('academyId') === args.academyId);

  let answered = 0;
  let closed = 0;

  for (const doc of pending) {
    const request = doc.data() as AttendanceRequestDoc;
    const attendanceSnap = await classUserAttendanceQuery(request.academyId, request.classId, request.userId).get();
    if (attendanceSnap.empty) {
      continue;
    }

    answered += 1;
    console.log(
      JSON.stringify({
        requestId: doc.id,
        academyId: request.academyId,
        aluno: request.userDisplayName,
        aula: request.classTitle,
        pedidoEm: request.requestedAt?.toDate?.().toISOString() ?? null,
        dryRun: args.dryRun,
      }),
    );

    if (!args.dryRun) {
      closed += await closePendingAttendanceRequests(attendanceSnap.docs[0].data() as AttendanceDoc);
    }
  }

  console.log(
    JSON.stringify(
      {
        resumo: {
          academyId: args.academyId ?? '(todas as academias)',
          pendentes: pending.length,
          jaAtendidos: answered,
          fechados: closed,
          continuamPendentes: pending.length - answered,
          dryRun: args.dryRun,
        },
      },
      null,
      2,
    ),
  );
}

main().catch((error) => {
  console.error('Falha ao fechar os pedidos de presenca atendidos:', error);
  process.exitCode = 1;
});
