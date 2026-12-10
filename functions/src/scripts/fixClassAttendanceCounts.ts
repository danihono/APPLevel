import { ClassDoc, COLLECTIONS } from '../domain/models';
import { app, db } from '../lib/firebase';
import { classAttendancesQuery, syncClassAttendanceCount } from '../services/userState';

// Script de correcao: reconta o contador de presencas das aulas (`currentAttendanceCount`).
//
// O contador e o numero da lista do calendario ("5 presenças"), do "Capacidade X/--" nos detalhes
// da aula, do Inicio e da Central. Ate a correcao em createAttendanceRecord (modules/attendance.ts)
// ele era gravado como "valor lido antes da transacao + 1": quando o professor marcava varios alunos
// em sequencia, as chamadas se sobrepunham, gravavam o mesmo numero e presencas sumiam do contador.
// As presencas em si estao certas (a aba Presencas lista todas), so o numero ficou para tras. Editar
// a aula durante as marcacoes tambem regravava o valor velho (upsertClassSchedule, modules/classes.ts).
//
// Para cada aula: conta as presencas gravadas (mesma consulta da aba Presencas) e, se o contador
// estiver diferente, grava o numero certo com syncClassAttendanceCount, que reconta de novo dentro de
// uma transacao. Uma presenca marcada durante a varredura nao estraga nada, e rodar duas vezes nao
// muda o resultado.
//
// Uso (com as credenciais admin do projeto, igual ao bootstrap:tenant):
//   npm run firebase:fix:class-attendance-counts -- [--academyId=<id do documento>] [--dryRun]
//
// Sem --academyId, varre todas as academias. Use --dryRun para apenas listar sem gravar.

interface SweepArgs {
  academyId?: string;
  dryRun: boolean;
}

// Aulas contadas em paralelo (cada uma e uma consulta de contagem).
const COUNT_CONCURRENCY = 20;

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

  const baseQuery = args.academyId
    ? db.collection(COLLECTIONS.classes).where('academyId', '==', args.academyId)
    : db.collection(COLLECTIONS.classes);
  const snapshot = await baseQuery.get();

  let scanned = 0;
  let divergent = 0;
  let fixed = 0;
  let skipped = 0;

  for (let index = 0; index < snapshot.docs.length; index += COUNT_CONCURRENCY) {
    const chunk = snapshot.docs.slice(index, index + COUNT_CONCURRENCY);
    const counted = await Promise.all(
      chunk.map(async (doc) => {
        const lesson = doc.data() as Partial<ClassDoc>;
        if (!lesson.academyId) {
          return { doc, lesson, actual: null };
        }
        const countSnap = await classAttendancesQuery(doc.id, lesson.academyId).count().get();
        return { doc, lesson, actual: countSnap.data().count };
      }),
    );

    for (const { doc, lesson, actual } of counted) {
      scanned += 1;

      if (actual === null) {
        // Sem academyId nao da para saber de que unidade sao as presencas. Aparece, por exemplo,
        // quando uma remocao de presenca recriou uma aula ja apagada so com o contador.
        skipped += 1;
        console.warn(`[skip] aula ${doc.id}: documento sem academyId (campos: ${Object.keys(lesson).sort().join(', ') || 'nenhum'}).`);
        continue;
      }

      const stored = lesson.currentAttendanceCount ?? 0;
      if (stored === actual) {
        continue;
      }

      divergent += 1;
      console.log(
        JSON.stringify(
          {
            aula: {
              classId: doc.id,
              title: lesson.title ?? null,
              academyId: lesson.academyId,
              professorName: lesson.professorName ?? null,
              scheduledStart: lesson.scheduledStart?.toDate?.().toISOString() ?? null,
            },
            contador: { antes: stored, presencasGravadas: actual },
            dryRun: args.dryRun,
          },
          null,
          2,
        ),
      );

      if (!args.dryRun) {
        const result = await syncClassAttendanceCount(doc.id);
        if (result && result.before !== result.after) {
          fixed += 1;
        }
      }
    }
  }

  console.log(
    JSON.stringify(
      {
        resumo: {
          academyId: args.academyId ?? '(todas as academias)',
          aulasVarridas: scanned,
          divergentes: divergent,
          corrigidas: fixed,
          ignoradasSemAcademyId: skipped,
          dryRun: args.dryRun,
        },
      },
      null,
      2,
    ),
  );
}

main().catch((error) => {
  console.error('Falha ao recontar as presencas das aulas:', error);
  process.exitCode = 1;
});
