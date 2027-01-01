# CLAUDE.md

Orientações para o Claude Code (claude.ai/code) ao trabalhar neste repositório.

## Visão geral

**APPLevel** é uma plataforma SaaS **multi-tenant** de gestão de academias de Jiu-Jitsu.
Cobre: agendamento de aulas, registro de presença, progressão de faixa, gamificação
(missões e rankings), trilhas de aprendizado (learning) e gestão financeira.

- **Frontend:** React 19 + Vite + TypeScript
- **Backend:** Firebase — Firestore, Cloud Functions, Auth, Storage, Cloud Messaging (FCM)
- **Multi-tenant:** cada academia é um tenant. Praticamente todo dado é segmentado por
  `academyId`, e o `academyId` é gravado nos *custom claims* do JWT do usuário.

## Comandos

### Frontend (raiz do projeto)

| Comando | Descrição |
|---|---|
| `npm run dev` | Sobe o dev server (Vite) |
| `npm run build` | Build de produção → `dist/` |
| `npm run preview` | Pré-visualiza o build de produção |
| `npm run typecheck` | Type-check do frontend (`tsc --noEmit`) |
| `npm run i18n:check` | Confere se todo `t('...')` tem tradução en/es no catálogo |
| `npm run firebase:emulators` | Sobe todos os emuladores Firebase locais |
| `npm run functions:build` | Compila as Cloud Functions (delega para `functions/`) |
| `npm run firebase:deploy` | Deploy completo + corrige invokers |
| `npm run deploy:hosting` | Build + deploy apenas do hosting |
| `npm run firebase:bootstrap:tenant -- ...` | Cria o primeiro tenant/superadmin |

### Backend (`functions/`)

| Comando | Descrição |
|---|---|
| `npm --prefix functions run build` | Compila TypeScript → `functions/lib/` |
| `npm --prefix functions run lint` | Type-check das functions (`tsc --noEmit`) |
| `npm --prefix functions run clean` | Limpa `functions/lib/` |
| `npm --prefix functions run emulators` | Emuladores de functions, firestore, auth e storage |
| `npm --prefix functions run deploy` | Deploy só das functions + corrige invokers |

Bootstrap do primeiro tenant (exemplo):

```bash
npm run firebase:bootstrap:tenant -- \
  --superadminEmail=owner@academia.com \
  --superadminPassword=senha-forte \
  --firstName=Nome --lastName=Sobrenome \
  --academyName="Minha Academia" \
  --academySlug=minha-academia \
  --timezone=America/Sao_Paulo
```

> **Não há suíte de testes automatizados.** Use `typecheck` / `lint` e os emuladores
> para validar mudanças.

## Estrutura de diretórios

```
applevel/
├── App.tsx                  # Componente raiz (~2800 linhas) — roteamento e estado global
├── index.tsx                # Entry point React
├── types.ts                 # Tipos globais do frontend
├── utils.ts                 # Funções utilitárias
├── beltCatalog.ts           # Catálogo de faixas de Jiu-Jitsu
├── calendarUtils.ts         # Utilitários de calendário
├── components/              # Componentes React reutilizáveis (UI, modais, cards)
├── views/                   # Páginas/telas completas (sufixo *View)
├── services/firebase/       # Camada de acesso ao Firebase (client SDK)
│   ├── client.ts            #   inicialização do Firebase
│   ├── auth.ts              #   autenticação
│   ├── data.ts              #   subscrições Firestore (subscribeTo*)
│   ├── functions.ts         #   chamadas às Cloud Functions
│   ├── mutations.ts         #   escritas e uploads
│   ├── models.ts            #   tipos dos documentos Firestore
│   ├── adapters.ts          #   conversão de dados
│   ├── notifications.ts     #   lógica de notificações
│   └── messaging.ts         #   Firebase Cloud Messaging
├── functions/src/           # Cloud Functions (Node 22, CommonJS)
│   ├── index.ts             #   registra e exporta todas as functions
│   ├── domain/models.ts     #   tipos de domínio compartilhados
│   ├── lib/                 #   utilitários (errors, firebase, security, payload, context)
│   ├── modules/             #   implementação das functions por domínio
│   ├── services/            #   serviços reutilizáveis entre functions
│   └── scripts/             #   bootstrapTenant.ts
├── scripts/fixFunctionInvokers.cjs   # pós-deploy: ajusta permissões de invocação
├── firebase.json            # config Firebase (hosting, functions, emuladores)
├── firestore.rules          # regras de segurança Firestore
├── firestore.indexes.json   # índices Firestore
└── storage.rules            # regras de segurança Storage
```

## Arquitetura

### Frontend → Backend
O frontend chama as Cloud Functions de duas formas: *callable* direto via SDK e um
**proxy HTTP** exposto em `/api/callable` (rewrite no `firebase.json` → função
`callableProxy`). A camada `services/firebase/functions.ts` centraliza essas chamadas.

### Autenticação e papéis
Firebase Auth com *custom claims* no JWT contendo `role` e `academyId`. Papéis:
`student`, `professor`, `admin`, `superadmin`. O fluxo de login passa por
`validateSessionAccess` para validar o acesso à academia.

**Head Coach** (responsável pela unidade) **não é um papel no JWT**: é o professor
gravado em `academies/{id}.headCoachUserId` (um por unidade, nomeado só pelo superadmin
via `setAcademyHeadCoach`). Ele continua `professor` e ganha, só na própria unidade:
pendências de todos os professores (aulas não finalizadas, pedidos de presença e o aviso
de pedido), os números da unidade na aba **Academia** (presenças, aulas, dias e horários,
números de cada professor, faixas e tendência — `unitStatistics.ts`, a mesma conta da Central
do superadmin), os ajustes da unidade e o cadastro/edição de professores. Ele **não** tem
aba Central própria. Helpers: `headCoach.ts`
(frontend) e `functions/src/lib/headCoach.ts` (backend). Professor comum não altera
papel nem unidade do Head Coach.

### Tempo real
O estado é sincronizado via listeners do Firestore — funções `subscribeTo*` em
`services/firebase/data.ts` retornam uma função de *unsubscribe*.

### Cloud Functions por domínio (`functions/src/modules/`)
Todas as functions são registradas e re-exportadas em `functions/src/index.ts`.
Região global: `southamerica-east1`; `maxInstances: 10`.

| Módulo | Responsabilidade |
|---|---|
| `auth.ts` | Academias, criação de usuários, papéis, signup, perfis, graduações |
| `classes.ts` | Agendamento de aulas, sessões de aula, QR code dinâmico |
| `attendance.ts` | Registro/solicitação/aprovação de presença (+ triggers) |
| `faceRecognition.ts` | Presença por foto do grupo: cadastro do rosto e sugestão de quem está na foto |
| `progression.ts` | Avaliação e reconstrução da progressão de faixa do usuário |
| `ranking.ts` | Recálculo de rankings de usuários e academias |
| `missions.ts` | Missões gamificadas e progresso do usuário |
| `learning.ts` | Trilhas, cursos, lições, blocos e quizzes |
| `finance.ts` | Produtos, serviços, vendas, pagamentos, despesas, receitas, estoque |
| `fightVideos.ts` | Submissão e moderação de vídeos de luta |
| `notifications.ts` | Tokens de dispositivo, notificações segmentadas, leitura |
| `rsvp.ts` | Confirmação de presença em aulas (`toggleClassRsvp`) |
| `proxy.ts` | `callableProxy` — proxy HTTP para as functions callable |

### Triggers do Firestore
- `onAttendanceCreated` / `onAttendanceDeleted` — recalculam progressão e ranking
- `onFightWritten` — recalcula ranking quando uma luta é gravada

### Fluxos-chave
- **Login:** autenticação → `validateSessionAccess` → custom claims → acesso à academia
- **Presença:** `registerAttendance` → trigger `onAttendanceCreated` → fecha o pedido de presença pendente daquela aula + progressão + ranking
- **Presença por foto:** `addFacePhoto` (aluno no Perfil ou equipe na ficha) → `recognizeClassPhoto` só *sugere* →
  professor aprova → `registerAttendance` por aluno (`sourceDevice: 'class_photo'`)
- **Aula:** `startClassSession` + QR dinâmico (`generateClassQrCode`) → `finishClassSession`
- **Learning:** trilhas → cursos → lições → blocos/quizzes (`submitLessonQuiz`)
- **Finanças:** produtos/serviços → vendas → pagamentos → receitas/despesas

## Coleções Firestore

Todas segmentadas por `academyId`:

`users`, `academies`, `classes`, `attendances`, `face_profiles`, `graduations`, `missions`,
`rankings`, `competitions`, `fights`, `notifications`,
`learning_*` (tracks, courses, lessons, quizzes, progress),
`finance_*` (products, services, sales, payments, revenues, expenses),
`inventory_movements`.

## Convenções de código

- Componentes React **funcionais** com hooks; hooks customizados começam com `use*`.
- Modelos de documentos Firestore usam o sufixo `Record` (ex.: `UserRecord`,
  `ClassRecord`); entidades são embrulhadas em `FirestoreEntity<T>`.
- Operações de dados seguem os prefixos `subscribe*` / `create*` / `update*` / `delete*`.
- Páginas usam o sufixo `*View`; modais usam o sufixo `*Modal`.
- Cloud Functions tipam entrada/saída como `PayloadType` / `ResultType`.
- TypeScript em **strict mode** (frontend e backend).
- Path alias do frontend: `@/*` → raiz do projeto.
- Strings de UI e logs ficam em **português** — e toda string de UI passa por `t()`
  (ver *Idiomas* abaixo).
- **Layouts desktop e mobile:** várias telas têm duas renderizações separadas
  (ex.: em `NotificationsView.tsx` os cards de graduação aparecem na versão
  desktop e na versão `notice-mobile__*`). Ao alterar UI/comportamento de um
  card/lista/ação, aplique a mudança nas **duas** versões — a menos que o
  usuário peça explicitamente para mexer só em uma.
- **Academia no visual novo:** a aba Academia do professor e do Head Coach usa o redesign
  (`ScreenHeader`, `TopBackdrop`, primitivos `lv-*` e `views/redesign/academy.css`, classes
  `rd-academy__*`). A Gestão do superadmin e a lista da aba Alunos (`StudentRoster`) seguem no
  visual antigo, por isso `AcademyAttendancePanels`, `InstructorEditModal` e os formulários da
  `ManagementView` têm os dois visuais (`look: 'classic' | 'redesign'`).

## Idiomas (i18n)

A interface suporta **pt-BR (padrão)**, **inglês** e **espanhol**; cada usuário escolhe no
Perfil (salvo em `users/{uid}.language` e no `localStorage`). Sem biblioteca externa:

- `i18n/index.tsx` — `t('Texto em português', { vars })`, `getLocale()`, `createDateFormatter()`,
  `tKey()`, `LanguageProvider`/`useI18n()`. A **chave é o próprio texto pt-BR**; sem tradução,
  cai no português.
- `i18n/messages/<area>.ts` — catálogo `{ 'texto pt': { en, es } }`.
- Ao criar/alterar texto de UI: envolva em `t()` (plural = duas frases, variáveis com `{nome}`),
  adicione `en`/`es` no catálogo e rode `npm run i18n:check`.
- **Nunca** chame `t()` em escopo de módulo (constantes): guarde o texto pt (ou `tKey`) e traduza
  no render com `t(valor)`. Valores gravados no banco (categorias, status, `'Adulto'`/`'Kids'`)
  não são traduzidos — só o rótulo exibido.
- Datas/números: `getLocale()` em vez de `'pt-BR'` fixo.
- Push/notificações e mensagens geradas pelas Cloud Functions continuam em pt-BR; erros do
  backend só saem traduzidos se o texto estiver no catálogo.

## Ambiente

- Copie `.env.example` → `.env` e preencha as chaves `VITE_FIREBASE_*`,
  `VITE_GEMINI_API_KEY`, `VITE_FIREBASE_FUNCTIONS_REGION`, etc.
- Copie `.firebaserc.example` → `.firebaserc`.
- As Cloud Functions exigem **Node 22** (o Node 20 foi desativado pelo Google em 30/10/2026).
- Frontend e backend têm `package.json` e `tsconfig.json` **separados** — rode
  `npm install` na raiz **e** em `functions/`.

## Armadilhas / notas

- Após `firebase deploy`, o script `scripts/fixFunctionInvokers.cjs` corrige as
  permissões de invocação das functions — por isso `firebase:deploy` o executa
  automaticamente. Se fizer deploy manual, rode `npm run firebase:fix-invokers`.
- `App.tsx` é grande (~2800 linhas) e concentra roteamento e estado global.
- Emuladores: auth `9099`, functions `5001`, firestore `8080`, storage `9199`.
- `classes/{id}.currentAttendanceCount` (o "N presenças" da lista do calendário, do Início e da
  Central) é um contador desnormalizado. Some com `FieldValue.increment(1)` na mesma transação
  que cria a presença e reconte com `syncClassAttendanceCount` (`functions/src/services/userState.ts`).
  Nunca grave "valor lido + 1": o professor marca vários alunos em sequência e as chamadas se
  sobrepõem. Para consertar contadores antigos: `npm run firebase:fix:class-attendance-counts -- --dryRun`.
- `users/{id}.attendanceCount` (perfil e progresso de faixa) soma as presenças de **todas** as unidades +
  bônus; ranking, missões, limite diário e números da academia são **por unidade**
  (`unitAttendanceCount`; no frontend, `getUnitAttendanceCount`). Para contar presenças do aluno no backend
  use `countCountedAttendances` (`functions/src/services/attendanceTotals.ts`) e, ao trocar a unidade ativa,
  `changeActiveAcademy`. Quem ainda não tem `attendanceTotalsAllUnits` é convertido no primeiro recálculo,
  sem mudar o progresso do grau (`attendanceCountAtBeltStart` pode ficar negativo).
- Reconhecimento facial (`functions/src/services/faceRecognition.ts` e `faceMatching.ts`): roda dentro da
  function com `@vladmandic/face-api` + TensorFlow WASM, sem serviço externo. **Nunca importe essas libs no
  topo de um módulo** (deixaria a partida de todas as functions lenta). Fotos não são guardadas; os vetores
  ficam em `face_profiles/{uid}`, dado biométrico que nenhum cliente lê. Trocar o modelo exige mudar
  `FACE_MODEL_VERSION` (os alunos cadastram de novo).
- `.lv-field` existe duas vezes: no redesign (`redesign.css`, rótulo + controle) e no login
  (`index.css`, campo com ícone, fundo branco e centralizado). Formulário do redesign precisa
  neutralizar o do login no próprio CSS da tela (ex.: `.rd-academy__form .lv-field`).
