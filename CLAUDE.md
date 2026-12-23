# FormMorph backend — instrucciones para Claude

API multi-organización de formularios versionados con analíticas. Node 24 · TypeScript · Express 5 · MongoDB · MCP ·
Vercel. Responder en español, corto y directo.

## Antes de trabajar
1. Leer `docs/PLAN.md` y seguir con la primera tarea `- [ ]` pendiente, sin pedir contexto de nuevo.
2. Ante una duda de diseño, consultar `docs/superpowers/specs/2026-12-21-formmorph-backend-design.md` (fuente de verdad).
3. Al terminar una tarea: tests en verde, marcarla `[x]` y anotar decisiones o pendientes en «Bitácora».
4. Una fase por sesión. Al cerrarla, proponer una sesión nueva o `/compact`.

## Arquitectura (no romper)
- Módulos en `src/modules/<módulo>/`: `routes → controller → service → repository` (+ `schemas.ts` con Zod).
  - El controller solo traduce HTTP.
  - La lógica va en el service.
  - Mongo solo se toca en el repository.
- Todo acceso a datos de una organización pasa por `TenantRepository`, que fuerza `orgId`. Prohibido usar `getDb()`
  directo en services.
- El MCP (`src/mcp/`) llama a los services. Nunca duplicar lógica.
- `form_versions` es inmutable: ningún `updateOne`/`replaceOne` sobre ella.
- Analíticas solo con `aggregate`. Nada de cargar respuestas en memoria para calcular.

## Seguridad (innegociable)
- Los campos `sensitive` se cifran (`src/shared/crypto/envelope.ts`) y nunca aparecen en `answers`, logs, stats,
  MCP ni rutas de plataforma.
- El superadmin no descifra datos de ninguna organización ni puede entrar como ella.
- Los filtros del cliente se pasan siempre por `segmentToMatch`. Nunca va JSON del usuario directo a Mongo.
- Un recurso de otra org responde 404, no 403.
- Nada de dependencias nativas (Vercel). Contraseñas con `crypto.scrypt`.
- Los secretos solo van en las variables de entorno. `.env*` nunca se commitea (salvo `.env.example`).

## Comandos
```bash
npm run dev            # servidor local (src/server.ts)
npm run typecheck
npm run lint
npm run check          # typecheck + lint + tests + build (igual que CI)
npx vitest run --reporter=dot | tail -5
npm run db:indexes     # crea los índices en la base de MONGODB_URI
npm run db:backfill-contacts  # indexa emails y teléfonos ya guardados (repetible)
npm run seed:superadmin
npm run seed:templates
vercel deploy          # preview  (--prod solo si el usuario lo pide)
```

## Convenciones
- ESM, `strict: true`, sin `any` (usar `unknown` y Zod).
- Errores con `AppError`. Formato `{ error: { code, message, details? } }`. Los `code` van en MAYÚSCULAS_CON_GUION_BAJO.
- Rutas versionadas en `/v1`. Paginación por cursor `{ items, nextCursor }`.
- Tests en `tests/<módulo>/`, con mongodb-memory-server. Cada bug se demuestra primero con un test.
- Git:
  - Commits solo cuando el usuario lo pida, con el formato `feat(<módulo>): ...` o `fix(<módulo>): ...`.
  - **Sin** `Co-Authored-By` ni menciones a Claude o Anthropic.
  - Repo remoto: `github.com/mrDesing502/FormMorph-backend` (privado).

## CI
- `.github/workflows/ci.yml` corre typecheck, lint, tests, build y `npm audit` en cada PR y push a `dev` y `main`.
- Hook local `.githooks/pre-push` (se activa con `npm install` vía `prepare`): bloquea el push si algo falla.
- Flujo: nunca commit en `main`. Las ramas `feat/…`, `fix/…`, `docs/…` salen de `dev` y sus PR apuntan a `dev`
  (a `main` solo si el usuario lo indica). CI en verde antes de fusionar.

## Delegación
Ver `AGENTS.md`.
