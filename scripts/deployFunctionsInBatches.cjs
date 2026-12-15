// Publica as Cloud Functions em lotes pequenos, com pausa entre eles.
//
// O `firebase deploy` atualiza as ~100 functions de uma vez e estoura o limite do Google
// ("429 Quota exceeded ... Per project mutation requests per minute per region"): as que passam do
// limite ficam na versao antiga. Este script manda poucas por vez, espera entre os lotes e, se um
// lote ainda bater no limite, espera e tenta de novo so aquele lote. Functions que nao mudaram sao
// puladas pelo proprio Firebase, entao rodar de novo e barato.
//
// Como usa `--only functions:...`, o Firebase nunca oferece apagar functions do projeto.
//
// Uso:
//   npm run deploy:functions:lotes
//   npm run deploy:functions:lotes -- --batch=8 --wait=90       (lotes menores / pausa maior)
//   npm run deploy:functions:lotes -- --from=upsertExpense      (recomeca a partir dessa)
//   npm run deploy:functions:lotes -- --only=toggleClassRsvp,upsertExpense
//   npm run deploy:functions:lotes -- --dryRun                  (so mostra os lotes)

const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const PROJECT_ID = 'applevel-c5e73';
const INDEX_PATH = path.join(__dirname, '..', 'functions', 'src', 'index.ts');

function parseArgs(argv) {
  const args = {};
  for (const item of argv) {
    if (!item.startsWith('--')) continue;
    const [key, value] = item.slice(2).split('=');
    args[key] = value ?? 'true';
  }
  return {
    batch: Math.max(1, Number(args.batch) || 10),
    wait: Math.max(0, Number(args.wait) || 75),
    retries: Math.max(0, Number(args.retries ?? 3)),
    from: args.from?.trim() || undefined,
    only: args.only ? args.only.split(',').map((name) => name.trim()).filter(Boolean) : undefined,
    dryRun: args.dryRun === 'true',
  };
}

// Nomes exportados em functions/src/index.ts (o mesmo que o Firebase publica).
function readExportedFunctions() {
  const source = fs.readFileSync(INDEX_PATH, 'utf8');
  const names = [];
  for (const match of source.matchAll(/export\s*\{([^}]*)\}/g)) {
    for (const raw of match[1].split(',')) {
      const name = raw.trim().split(/\s+as\s+/).pop()?.trim();
      if (name) names.push(name);
    }
  }
  return [...new Set(names)];
}

function sleep(seconds) {
  if (seconds <= 0) return;
  process.stdout.write(`\n... aguardando ${seconds}s para o limite do Google zerar ...\n\n`);
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, seconds * 1000);
}

function deployBatch(names) {
  const only = names.map((name) => `functions:${name}`).join(',');
  const result = spawnSync(
    'firebase',
    ['deploy', '--project', PROJECT_ID, '--only', only, '--non-interactive'],
    { stdio: 'inherit', shell: true },
  );
  if (result.error) {
    throw new Error(`Nao foi possivel rodar o firebase (${result.error.message}). Ele esta instalado? Rode "firebase --version".`);
  }
  return result.status === 0;
}

function main() {
  const options = parseArgs(process.argv.slice(2));
  const exported = readExportedFunctions();

  let names = exported;
  if (options.only) {
    const unknown = options.only.filter((name) => !exported.includes(name));
    if (unknown.length > 0) {
      throw new Error(`Nao existem em functions/src/index.ts: ${unknown.join(', ')}`);
    }
    names = options.only;
  }
  if (options.from) {
    const start = names.indexOf(options.from);
    if (start < 0) throw new Error(`--from=${options.from} nao esta na lista.`);
    names = names.slice(start);
  }

  const batches = [];
  for (let index = 0; index < names.length; index += options.batch) {
    batches.push(names.slice(index, index + options.batch));
  }

  console.log(`[projeto] ${PROJECT_ID}`);
  console.log(`${names.length} function(s) em ${batches.length} lote(s) de ate ${options.batch}, pausa de ${options.wait}s.`);
  batches.forEach((batch, index) => console.log(`  lote ${index + 1}: ${batch.join(', ')}`));
  if (options.dryRun) return;

  const failed = [];
  batches.forEach((batch, index) => {
    if (index > 0) sleep(options.wait);
    console.log(`\n=== Lote ${index + 1}/${batches.length}: ${batch.join(', ')} ===\n`);

    let ok = deployBatch(batch);
    for (let attempt = 1; !ok && attempt <= options.retries; attempt += 1) {
      console.log(`\nLote ${index + 1} teve falha. Nova tentativa ${attempt}/${options.retries}.`);
      sleep(options.wait * 2);
      ok = deployBatch(batch);
    }
    if (!ok) failed.push(...batch);
  });

  console.log('\n=================================================');
  if (failed.length === 0) {
    console.log('Todas as functions foram publicadas.');
    console.log('Agora rode:  npm run deploy:hosting   e depois   npm run firebase:fix-invokers');
    return;
  }

  console.log('Estes lotes ainda falharam (as que ja estavam certas o Firebase pula):');
  console.log(`  ${failed.join(', ')}`);
  console.log('Espere uns minutos e rode so elas:');
  console.log(`  npm run deploy:functions:lotes -- --only=${failed.join(',')}`);
  process.exitCode = 1;
}

try {
  main();
} catch (error) {
  console.error(`Erro: ${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = 1;
}
