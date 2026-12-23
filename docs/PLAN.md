# FormMorph backend — Plan de implementación

> **Para agentes:** ejecutar tarea por tarea con subagentes (ver `AGENTS.md`). Cada tarea termina con tests en verde
> y se marca `[x]` aquí. Anotar al final de cada fase lo decidido o pendiente en «Bitácora».

**Objetivo:** API multi-organización de formularios versionados con validación dinámica, datos sensibles cifrados,
analíticas por aggregation, superadmin y servidor MCP, desplegada en Vercel.

**Arquitectura:** monolito modular por capas en una sola app Express (routes → controller → service → repository).
Cada módulo vive en `src/modules/<módulo>/`. El MCP es la ruta `/mcp` y reutiliza los services. Vercel Functions
(Fluid compute) ejecuta `api/index.ts`; en local, `src/server.ts`.

**Stack:** Node 24 LTS · TypeScript (strict, ESM) · Express 5 · driver oficial `mongodb` (sin Mongoose: los documentos
son dinámicos) · Zod · Ajv + ajv-formats · jose (JWT) · `node:crypto` (scrypt, AES-256-GCM, HMAC) · otpauth (TOTP) ·
pino · helmet · cors · @upstash/ratelimit (en memoria en dev/tests) · @modelcontextprotocol/sdk · Vitest + supertest +
mongodb-memory-server.

**Spec:** `docs/superpowers/specs/2026-12-21-formmorph-backend-design.md` (aprobado 2026-12-21). Leer junto con este plan.

## Restricciones globales
- Toda consulta a colecciones de negocio pasa por un repository que **siempre** añade `orgId` del contexto.
- Datos `sensitive` nunca en `answers`, logs, analíticas, respuestas del MCP ni vistas del superadmin.
- Ningún JSON del cliente llega directo a Mongo: filtros solo vía el DSL de condiciones (Tarea 4.1) validado con Zod.
- Las `form_versions` publicadas son inmutables (ningún `update` sobre ellas en todo el código).
- Estadísticas solo con aggregation pipelines; nunca `find().toArray()` de respuestas para calcular.
- Sin dependencias nativas (Vercel): hash de contraseñas con `crypto.scrypt`, nada de `argon2`/`bcrypt` nativo.
- Errores HTTP: `{ "error": { "code": string, "message": string, "details"?: unknown } }`.
- Paginación por cursor: `?limit` (máx. 100, defecto 20) y `?cursor` (último `_id`); respuesta `{ items, nextCursor }`.
- Git: nunca commit en `main`; ramas desde `dev` y PR hacia `dev` (a `main` solo si el usuario lo pide). Cada tarea en su rama con nombre del feature/fix/docs (`feat/<nombre>`, `fix/<nombre>`, `docs/<nombre>`; nunca
  «fase» en el nombre), commit `feat(<módulo>): ...`/`fix(<módulo>): ...` y push a GitHub al terminar, tras verificar.
  Sin atribución a Claude/Anthropic.
- Deploy en Vercel (Tareas 1.2 y 8.2) solo al terminar el proyecto.
- Tests con salida mínima: `npx vitest run --reporter=dot | tail -5`.

## Decisiones del plan (no estaban en el spec)
- **Tipos de campo del MVP:** `short_text`, `long_text`, `email`, `phone`, `number`, `single_choice`, `multi_choice`,
  `scale` (min/max configurables, p. ej. 1–5), `nps` (0–10), `date`, `yes_no`.
- **Lógica condicional:** cada campo puede tener `visibleIf?: Condition` y `requiredIf?: Condition`.
  `Condition = { fieldKey, op: 'eq'|'neq'|'in'|'gt'|'gte'|'lt'|'lte'|'answered', value? } | { all: Condition[] } | { any: Condition[] }`.
  El mismo tipo se usa para filtrar segmentos en analíticas.
- `fieldKey`: `^[a-z][a-z0-9_]{0,39}$`, único por versión y estable entre versiones.
- JWT de acceso de 15 min; sin refresh token en el MVP (volver a iniciar sesión).

## Review Focus (casos que los tests deben fijar)
1. Respuesta con `version` vieja después de publicar una nueva → se valida contra la vieja y se guarda; los reportes de v1 no cambian.
2. Usuario de la org A pide un form/respuesta/estadística de la org B por ID → 404 (nunca 403, para no revelar que existe).
3. Campo oculto por `visibleIf` pero enviado por el cliente → se descarta, no se guarda.
4. Filtro de segmento con `$where`, `$expr` o claves con `.`/`$` → 400.
5. Submit a form de org `suspended`, form cerrado por fecha o cupo lleno → 410 con `code` claro.

---

## Fase 1 — Scaffold y despliegue de prueba

### - [x] Tarea 1.1: Proyecto base, config y salud
**Files:** `package.json`, `tsconfig.json`, `eslint.config.js`, `vitest.config.ts`, `.env.example`, `.gitignore`,
`vercel.json`, `api/index.ts`, `src/app.ts`, `src/server.ts`, `src/config/env.ts`, `src/shared/db.ts`,
`src/shared/logger.ts`, `src/shared/errors.ts`, `src/shared/middlewares/error-handler.ts`, `tests/helpers/db.ts`,
`tests/health.test.ts`
**Interfaces (produce):**
- `env` (objeto validado con Zod): `MONGODB_URI`, `MONGODB_DB`, `JWT_SECRET`, `CRON_SECRET`, `KEK_CURRENT`, `KEK_VERSION`,
  `KEK_PREVIOUS?`, `BLIND_INDEX_KEY`, `CORS_ORIGINS`, `UPSTASH_REDIS_REST_URL?`, `UPSTASH_REDIS_REST_TOKEN?`, `NODE_ENV`.
- `getDb(): Promise<Db>`: cliente cacheado en `globalThis` (reutilizado entre invocaciones).
- `createApp(): Express`.
- `class AppError(status: number, code: string, message: string, details?: unknown)`, más `notFound()`,
  `badRequest()`, `forbidden()`, `unauthorized()`, `gone()`.
- `logger`: pino con `redact` sobre `req.headers.authorization`, `*.password`, `*.sensitive`, `*.token`.
- `tests/helpers/db.ts`: `startTestDb()` / `stopTestDb()` / `clearDb()` con mongodb-memory-server.
**Tests:** `GET /health` → 200 `{ status: 'ok', db: 'up' }`; ruta inexistente → 404 con el formato de error global;
un `AppError` lanzado en una ruta → su status y su `code`.
**Verificar:** `npm run typecheck && npm run lint && npx vitest run --reporter=dot | tail -5` en verde.

### - [x] Tarea 1.2: Deploy de prueba en Vercel
**Pasos:** enlazar el proyecto (`vercel link`), conectar MongoDB Atlas desde el Marketplace (región de EE. UU. igual a la
de las Functions, p. ej. `iad1`), cargar las variables de `.env.example` en Preview/Production, `vercel deploy`.
**Verificar:** `curl -s <preview-url>/health` devuelve `db: 'up'`. Anotar la URL en la Bitácora.

---

## Fase 2 — Identidad, organizaciones y superadmin

### - [x] Tarea 2.1: Contraseñas, JWT y contexto de petición
**Files:** `src/shared/crypto/password.ts`, `src/shared/auth/jwt.ts`, `src/shared/middlewares/auth.ts`,
`src/shared/context.ts`, `tests/shared/auth.test.ts`
**Interfaces (produce):**
- `hashPassword(plain): Promise<string>` / `verifyPassword(plain, hash): Promise<boolean>` (scrypt, salt de 16 B, formato `scrypt$N$r$p$salt$hash`).
- `signAccessToken({ sub, kind: 'org'|'platform', orgId?, role? }): Promise<string>` / `verifyAccessToken(token)`.
- `requireAuth(kind)`, `requireRole(...roles: Role[])` con `Role = 'owner'|'editor'|'viewer'`.
- `req.ctx: { userId, kind, orgId?, role? }`.
**Tests:** hash y verificación correcta e incorrecta; token vencido → 401; viewer en una ruta de editor → 403;
un token de plataforma en una ruta de organización → 401.

### - [x] Tarea 2.2: Repository base con aislamiento por organización
**Files:** `src/shared/repository/tenant-repository.ts`, `tests/shared/tenant-repository.test.ts`
**Interfaces (produce):** `class TenantRepository<T>(collectionName)` con `find`, `findOne`, `insertOne`,
`updateOne`, `deleteMany`, `aggregate(pipeline)` y `paginate(filter, { limit, cursor })`. Todos reciben `orgId`
como primer argumento y lo fuerzan en el filtro. `aggregate` antepone `{ $match: { orgId } }`.
**Tests:** un documento de la org B no aparece en ningún método llamado con la org A; `aggregate` sin `$match` inicial
igual filtra; `insertOne` sobrescribe un `orgId` que venga en el documento.

### - [x] Tarea 2.3: Solicitud de alta de organización
**Files:** `src/modules/orgs/{routes,controller,service,repository,schemas}.ts`, `tests/orgs/signup.test.ts`
**Endpoints:** `POST /v1/org-requests` (público, con rate limit) `{ orgName, industry, contactName, contactEmail, contactPhone }`
→ crea la organización con `status: 'pending'` y límites por defecto (`maxForms: 20`, `maxResponsesPerMonth: 5000`).
**Tests:** se crea en `pending`; un `contactEmail` duplicado mientras la anterior sigue pending → 409; los campos
inválidos → 400 con `details`.

### - [x] Tarea 2.4: Superadmin: seed, login con TOTP y bandeja de aprobación
**Files:** `scripts/seed-superadmin.ts`, `src/modules/platform/{routes,controller,service,repository,schemas}.ts`,
`src/modules/invites/{service,repository}.ts`, `tests/platform/approval.test.ts`
**Interfaces (produce):** `createInvite(orgId, role, createdBy): Promise<{ url, expiresAt }>`. El token es de 32 B en
base64url; en la base solo se guarda su SHA-256; expira en 72 h y es de un solo uso.
**Endpoints:** `POST /v1/platform/auth/login` `{ email, password, totp }`;
`GET /v1/platform/orgs?status=`; `POST /v1/platform/orgs/:id/approve` → `{ ownerInviteUrl }`;
`POST /v1/platform/orgs/:id/reject { reason }`; `POST .../suspend`; `POST .../reactivate`; `PATCH .../limits`.
Cada acción se escribe en `audit_log`.
**Tests:** login sin TOTP o con TOTP inválido → 401; aprobar genera la invitación y deja la org `active`; aprobar dos
veces → 409; un usuario de organización contra `/v1/platform/*` → 401; se escribe la entrada en `audit_log`.
**Script:** `npm run seed:superadmin` lee `SUPERADMIN_EMAIL`/`SUPERADMIN_PASSWORD` y muestra en consola el URI otpauth una sola vez.

### - [x] Tarea 2.5: Activación, login de organización e invitaciones
**Files:** `src/modules/auth/*`, `src/modules/members/*`, `tests/auth/activation.test.ts`
**Endpoints:** `POST /v1/invites/:token/accept { name, password }` crea el usuario y la membresía;
`POST /v1/auth/login`; `POST /v1/members/invites { role }` (solo owner) → `{ url }`; `GET /v1/members`;
`DELETE /v1/members/:userId` (solo owner, nunca al último owner).
**Tests:** un token usado o vencido → 410; login en una org `suspended` → 403 `ORG_SUSPENDED`; un editor no puede
invitar; no se puede borrar al último owner.

---

## Fase 3 — Cifrado y formularios versionados

### - [x] Tarea 3.1: Envelope encryption y blind index
**Files:** `src/shared/crypto/envelope.ts`, `src/shared/crypto/blind-index.ts`, `tests/shared/crypto.test.ts`
**Interfaces (produce):**
- `generateOrgDek(): { encryptedDek: string, kekVersion: number }` (se llama al aprobar la org; modificar la Tarea 2.4).
- `getOrgDek(org): Buffer`: descifra con `KEK_CURRENT` o con `KEK_PREVIOUS` según `kekVersion`; caché en memoria por `orgId`.
- `encryptValue(dek, value: unknown): string` / `decryptValue(dek, payload): unknown`. Formato `v1.<iv>.<tag>.<ct>`
  en base64url, IV aleatorio de 12 B.
- `blindIndex(orgId, kind: 'email'|'phone', value): string`: HMAC-SHA256 con `BLIND_INDEX_KEY`, normalizando el valor
  (email en minúsculas y sin espacios; teléfono solo con dígitos y prefijo 502 si tiene 8 dígitos).
**Tests:** ida y vuelta; un tag alterado → lanza error; el mismo email con distinto formato da el mismo índice;
distinta org da distinto índice; un DEK cifrado con la KEK previa sigue descifrándose.

### - [x] Tarea 3.2: Formularios en borrador y modelo de campos
**Files:** `src/modules/forms/{routes,controller,service,repository,schemas}.ts`, `src/modules/forms/field-types.ts`,
`tests/forms/draft.test.ts`
**Interfaces (produce):** `FieldDef = { fieldKey, type, label, required, sensitive, options?, min?, max?, visibleIf?, requiredIf? }`
(Zod por tipo); `Condition` (ver «Decisiones del plan»).
**Endpoints (editor+):** `POST /v1/forms`, `GET /v1/forms`, `GET /v1/forms/:id`, `PUT /v1/forms/:id/draft { fields, settings }`,
`PATCH /v1/forms/:id { title, anonymous, closesAt, maxResponses }`, `POST /v1/forms/:id/archive`.
`slug` público aleatorio de 10 caracteres (no adivinable). Se respeta `maxForms`.
**Tests:** `fieldKey` duplicado → 400; una condición que apunta a un campo inexistente o posterior → 400;
`anonymous: true` con un campo `sensitive` → 400; pasar `maxForms` → 403 `LIMIT_REACHED`.

### - [x] Tarea 3.3: Publicar versión inmutable y generar JSON Schema
**Files:** `src/modules/forms/publish.service.ts`, `src/modules/forms/json-schema.ts`, `tests/forms/publish.test.ts`
**Interfaces (produce):** `buildJsonSchema(fields: FieldDef[]): object` (todas las propiedades opcionales; la
obligatoriedad la decide el evaluador de la Tarea 4.1); `publish(orgId, formId, userId): Promise<{ version }>`.
Inserta en `form_versions` con `{ orgId, formId, version, fields, jsonSchema, publishedAt, publishedBy }`.
**Endpoints:** `POST /v1/forms/:id/publish`, `GET /v1/forms/:id/versions`, `GET /v1/forms/:id/versions/:v`.
**Tests:** publicar dos veces genera las versiones 1 y 2 y la 1 queda idéntica byte a byte; publicar sin campos → 400;
`buildJsonSchema` produce `enum` para las opciones, `minimum`/`maximum` para scale y nps y `format: email` para email.
Índice único `{ formId, version }`.

### - [x] Tarea 3.4: Plantillas globales
**Files:** `src/modules/templates/*`, `tests/templates/templates.test.ts`
**Endpoints:** superadmin: `POST/PUT/DELETE /v1/platform/templates`; organización: `GET /v1/templates?industry=`,
`POST /v1/templates/:id/clone` → crea un form en borrador.
**Seed:** 4 plantillas (satisfacción de paciente, clima laboral, CSAT soporte, NPS agencia) en `scripts/seed-templates.ts`.
**Tests:** clonar crea un borrador en la org que lo pide; editar el clon no toca la plantilla.

---

## Fase 4 — Respuestas con validación dinámica

### - [x] Tarea 4.1: Evaluador de condiciones y validación compilada
**Files:** `src/modules/responses/conditions.ts`, `src/modules/responses/validator.ts`, `tests/responses/validator.test.ts`
**Interfaces (produce):**
- `evaluate(cond: Condition, answers: Record<string, unknown>): boolean`.
- `validateSubmission(version, rawAnswers): { ok: true, answers, sensitive } | { ok: false, errors }`: descarta los
  campos no visibles o desconocidos, calcula los obligatorios (`required` o `requiredIf`), valida con Ajv cacheado por
  `formId:version` (Map en memoria, máximo 500 entradas, LRU) y separa los campos sensibles.
**Tests:** campo oculto enviado → descartado (Review Focus 3); `requiredIf` cumplido y vacío → error en ese
`fieldKey`; nps 11 → error; opción fuera del `enum` → error; la segunda validación de la misma versión no recompila (espía en `ajv.compile`).

### - [x] Tarea 4.2: Endpoint público de envío
**Files:** `src/modules/public/{routes,controller,service}.ts`, `src/shared/middlewares/rate-limit.ts`,
`tests/public/submit.test.ts`
**Endpoints:** `GET /v1/public/forms/:slug` → la última versión publicada (`fields` sin datos internos, `consentText`
si hay campos sensibles). `POST /v1/public/forms/:slug/responses { version, answers, consent?, website? }`
(`website` es el honeypot).
**Reglas:** org `suspended`, form archivado, `closesAt` vencido o `maxResponses`/`maxResponsesPerMonth` alcanzado →
410 con `FORM_CLOSED`/`ORG_SUSPENDED`/`LIMIT_REACHED`. Campos sensibles sin `consent.given` → 400 `CONSENT_REQUIRED`.
Honeypot lleno → 201 falso sin guardar. Rate limit de 10 por minuto por IP en el submit.
`fingerprintHash = HMAC(BLIND_INDEX_KEY, ip + userAgent + formId)`; no se guarda si el form es `anonymous`.
Mismo fingerprint en las últimas 24 h → `possibleDuplicate: true`. Los sensibles se guardan cifrados en
`sensitive: { [fieldKey]: ciphertext }` y los blind index en `sensitive._bi: { email?, phone? }`.
**Tests:** una respuesta con la versión 1 después de publicar la 2 se guarda con `version: 1` (Review Focus 1); los 3
cierres → 410 (Review Focus 5); en la base el email no aparece en claro (buscar el string en el documento crudo);
el honeypot no guarda nada; el 11.º submit en un minuto → 429.

### - [x] Tarea 4.3: Consulta de respuestas, descifrado auditado y derecho al olvido
**Files:** `src/modules/responses/{routes,controller,service,repository}.ts`, `src/modules/audit/*`,
`tests/responses/admin.test.ts`
**Endpoints:** `GET /v1/forms/:id/responses?version&from&to&cursor&limit` (viewer+: sin `sensitive`);
`GET /v1/responses/:id?reveal=true` (owner o editor; descifra y audita);
`POST /v1/responses/erase { email?, phone? }` (owner; borra por blind index, audita y devuelve el conteo);
`PATCH /v1/org/settings { retentionDays }` (owner) + `purgeExpired(now)` expuesto en `GET /api/cron/purge` (protegido
con `CRON_SECRET`, programado a diario con Vercel Schedules en la Tarea 8.2).
**Tests:** viewer con `reveal=true` → 403; reveal escribe en `audit_log`; erase borra en todos los forms de la org y no en otras orgs;
la org A pidiendo una respuesta de la org B → 404 (Review Focus 2); `purgeExpired` borra solo las respuestas más viejas que
`retentionDays` de la org que lo configuró; el cron sin `CRON_SECRET` → 401.

---

## Fase 5 — Analíticas y segmentos

### - [x] Tarea 5.1: Índices y semilla de rendimiento
**Files:** `src/shared/indexes.ts` (función `ensureIndexes()` llamada en el arranque y en `npm run db:indexes`),
`scripts/seed-responses.ts`, `tests/analytics/perf.test.ts`
**Índices:** `responses { orgId, formId, version, submittedAt }`, `responses { orgId, 'sensitive._bi.email' }`,
`responses { orgId, 'sensitive._bi.phone' }`, `forms { slug }` único, `form_versions { formId, version }` único,
`invites { tokenHash }` único, `audit_log { orgId, at }`.
**Test:** con 10 000 respuestas sembradas, cada endpoint de la Tarea 5.2 responde en < 500 ms en mongodb-memory-server
y `explain()` muestra `IXSCAN` (no `COLLSCAN`).
**Hecho:** índices, `ensureIndexes()` al arrancar y semilla (`npm run seed:responses`).
**Test de rendimiento movido a la 5.2** (necesita sus endpoints): hecho en `tests/analytics/perf.test.ts`.

### - [x] Tarea 5.2: Pipelines de estadísticas
**Files:** `src/modules/analytics/{routes,controller,service,pipelines}.ts`, `tests/analytics/stats.test.ts`
**Interfaces (produce):** `getFormStats(orgId, formId, { version?, from?, to?, granularity: 'day'|'week', segment?: Condition }): Promise<FormStats>`,
con `FormStats = { total, trend: {bucket, count}[], fields: Record<fieldKey, FieldStat> }`, donde `FieldStat` según el tipo es
`{ counts: Record<option, n> }`, `{ avg, distribution }`, `{ nps, promoters, passives, detractors }` o `{ answeredRate }`.
`compareVersions(orgId, formId, fieldKey, versions: number[])`.
Un solo `aggregate` con `$facet`. Si el form es anónimo, se omite cualquier grupo con menos de 5 respuestas.
**Endpoints:** `GET /v1/forms/:id/stats`, `GET /v1/forms/:id/stats/compare?fieldKey&versions=1,2`.
**Tests:** valores exactos sobre un fixture de 20 respuestas (conteos, promedio y NPS = %promotores − %detractores);
publicar la v2 no cambia las estadísticas de la v1; el resultado no contiene ninguna clave de `sensitive`;
en un form anónimo, una opción con 3 respuestas no aparece.

### - [x] Tarea 5.3: Segmentos, guardado y exportación de contactos
**Files:** `src/modules/analytics/segment-to-match.ts`, `src/modules/segments/*`, `src/modules/exports/*`,
`tests/analytics/segments.test.ts`
**Interfaces (produce):** `segmentToMatch(cond: Condition): Filter`, que mapea a `answers.<fieldKey>` con la lista
blanca `$eq $ne $in $gt $gte $lt $lte $exists $and $or`.
**Hecho:** `segmentToMatch` hecho en la 5.2 (con `parseSegment`, código `INVALID_SEGMENT`, y sus tests).
**Endpoints:** `POST /v1/segments`, `GET /v1/segments`, `POST /v1/forms/:id/segments/preview { segment }` → conteo
y estadísticas; `POST /v1/forms/:id/exports/contacts { segment }` (owner o editor) → CSV con los campos sensibles
descifrados, **solo de respuestas con `consent.marketing: true`**, y audita la exportación.
**Tests:** un `fieldKey` con `$` o `.` → 400 (Review Focus 4); las respuestas sin marketing no salen en el CSV; viewer → 403;
el CSV escapa comas, comillas y fórmulas (prefijo `'` si empieza con `= + - @`).

---

## Fase 6 — Panel de plataforma

### - [x] Tarea 6.1: Estadísticas de plataforma
**Files:** `src/modules/platform/stats.service.ts`, `tests/platform/stats.test.ts`
**Endpoint:** `GET /v1/platform/stats` → `{ orgsByStatus, responsesPerDay (30 d), inactiveOrgs (sin respuestas en 30 d), nearLimit (≥ 80 % de maxResponsesPerMonth) }`.
**Tests:** valores exactos con 3 orgs de fixture; la respuesta no contiene `answers` ni `sensitive`.

---

## Fase 7 — Servidor MCP

### - [x] Tarea 7.1: API keys
**Files:** `src/modules/apikeys/*`, `tests/apikeys/apikeys.test.ts`
**Interfaces (produce):** `createApiKey(scope: 'org'|'platform', orgId?, scopes: string[]) → { key }` (se muestra una sola
vez, formato `fm_<32 B base64url>`, en la base solo se guarda el SHA-256); `resolveApiKey(key) → ctx` (actualiza `lastUsedAt`).
Scopes: `forms:read forms:write stats:read responses:read platform:admin`.
**Endpoints:** `POST/GET/DELETE /v1/api-keys` (owner); `POST /v1/platform/api-keys` (superadmin).
**Tests:** una key revocada → 401; una key de la org A no ve la org B.

### - [x] Tarea 7.2: Ruta `/mcp` y tools
**Files:** `src/mcp/server.ts`, `src/mcp/tools/{forms,stats,responses,platform}.ts`, `tests/mcp/mcp.test.ts`
**Detalle:** Streamable HTTP sin estado (un servidor por petición) con `Authorization: Bearer fm_...`.
Tools de organización: `list_forms`, `create_form`, `publish_version`, `get_stats`, `list_responses` (sin sensibles).
Tools de plataforma: `list_pending_orgs`, `approve_org`, `suspend_org`, `platform_stats`. Cada tool verifica su scope
y llama al service existente (sin lógica duplicada).
**Tests:** `tools/list` según el tipo de key; `get_stats` devuelve lo mismo que REST; `list_responses` no contiene
`sensitive`; un tool sin scope → error MCP.

---

## Fase 8 — Endurecimiento y producción

### - [x] Tarea 8.1: Seguridad transversal
**Files:** `src/app.ts`, `src/shared/middlewares/*`
**Detalle:** helmet; CORS con lista blanca de `CORS_ORIGINS` en `/v1/*` y CORS abierto solo en `/v1/public/*`;
límite de body de 100 kB; rate limit en logins (5 por minuto por IP y email). Auditoría con el agente
`app-security-auditor` y la skill `security-review`; arreglar todo hallazgo alto o crítico.
**Verificar:** la suite completa en verde y el reporte del auditor sin hallazgos altos.

### - [ ] Tarea 8.2: Preflight y deploy a producción
**Pasos:** `deploy-preflight-checker` (env, `/health`, secretos), Upstash Redis desde el Marketplace para el rate limit,
`npm run db:indexes` contra Atlas, seed del superadmin y de las plantillas, `vercel deploy --prod`.
**Verificar:** el smoke test en producción (alta de org → aprobación → invitación → form → publicar → submit → stats)
se completa sin errores. Anotar la URL.

---

## Bitácora
- 2026-12-21: spec aprobado; plan escrito. Siguiente: Tarea 1.1.
- 2026-12-21: Tarea 1.1 lista (5 tests). Decisiones:
  - URI de test: `startTestDb()` llama a `setMongoUri()` de `src/shared/db.ts` (override en `globalThis`); el resto del
    env falso se define en `tests/setup.ts`.
  - `env` se valida al importar; `KEK_*` y `BLIND_INDEX_KEY` deben ser 32 bytes en base64.
  - `/health` responde 503 `{ status: 'error', db: 'down' }` si Mongo no contesta.
  - TypeScript fijado en `~6.0` (typescript-eslint aún no soporta la 7).
  - `vercel.json` usa `framework: null` y `public/` vacío para no servir el código como estático: confirmar en la 1.2
    (con `curl <preview>/package.json` → 404).
  - Siguiente: Tarea 1.2.
- 2026-12-21: Tarea 1.2 (deploy de prueba) pospuesta por decisión del usuario: el deploy se hace al terminar el
  proyecto, junto con la 8.2. Siguiente: Tarea 2.1.
- 2026-12-21: CI (GitHub Actions + hook pre-push) en `feat/ci-checks`, PR #1 hacia `dev`. Rama `dev` creada desde `main`.
- 2026-12-21: Tarea 2.1 lista en `feat/auth-jwt`. Decisiones:
  - scrypt con N=2^15, r=8, p=3 (32 MiB, perfil OWASP).
  - Un token `org` exige `orgId` y `role`; uno `platform` no admite ninguno.
  - `req.ctx` es opcional en el tipo (las rutas públicas no lo tienen); tipos en `src/shared/context.ts`.
- 2026-12-21: Tarea 2.2 lista (`TenantRepository`, rama `feat/tenant-repository`). Decisiones:
  - `orgId` se guarda como ObjectId; los métodos aceptan `ObjectId` o string hex de 24 (otro valor lanza error).
  - `updateOne` lanza error si el update toca `orgId` (incluye `$unset`/`$rename`) o es un pipeline; sin upsert.
  - `paginate`: `limit` > 100 se recorta a 100; `limit` < 1 o no entero y cursor inválido → 400.
  - `aggregate` rechaza `$lookup`, `$unionWith`, `$graphLookup`, `$out` y `$merge` (también anidados) para no saltarse el filtro por `orgId`. Si una tarea futura los necesita, añadir un método explícito que filtre también la colección destino.
- 2026-12-21: Tarea 2.3 lista (`POST /v1/org-requests`, rama `feat/org-requests`). Decisiones:
  - Responde solo `{ id, status }`; las claves extra del body se descartan.
  - Validación: textos con trim, 2–120 (`industry` 2–80); teléfono 7–20 caracteres (`+`, dígitos, espacios, `().-`).
  - Email duplicado en `pending` → 409 `ORG_REQUEST_PENDING`; sin índice único, hay carrera en envíos simultáneos.
    Pendiente para la 5.1: índice único parcial `{ contactEmail }` con `status: 'pending'` y mapear E11000 a 409.
  - `rateLimit` (`src/shared/middlewares/rate-limit.ts`): ventana fija en memoria, `Retry-After`; un contador por app.
  - Pendiente para la 8.2: configurar `trust proxy` en Express; sin eso, en Vercel `req.ip` es la del proxy y el
    límite sería compartido por todos.
  - Siguiente: Tarea 2.4.
- 2026-12-21: Tarea 2.4 lista (superadmin: seed, login con TOTP y aprobación, rama `feat/platform-approval`). Decisiones:
  - `totpSecret` en claro en `platform_users`: pendiente cifrarlo en la 3.1 (hay un TODO en `platform/service.ts`).
  - Login: cualquier fallo → 401 `INVALID_CREDENTIALS`; rate limit de 5 por minuto por IP + email; TOTP con ventana ±1.
  - Transición no permitida → 409 `INVALID_ORG_STATUS`; si falla la invitación al aprobar, la org vuelve a `pending`.
  - `APP_URL`: defecto `http://localhost:5173`, obligatoria en producción; link `${APP_URL}/invites/<token>`.
  - `audit_log` en `src/modules/audit/` (la 4.3 lo amplía); guarda solo ids y acción, no el motivo de rechazo.
  - Las consultas de la colección `orgs` (así se llama, no `organizations` como en el spec) siguen en `orgs/repository.ts`.
  - El seed exige contraseña de 12 caracteres o más.
  - Pendientes: no se puede regenerar la invitación del owner si vence (72 h); un código TOTP puede reutilizarse dentro
    de su ventana; índice único `platform_users { email }` para la 5.1.
  - Siguiente: Tarea 2.5.
- 2026-12-21: Tarea 2.5 lista (activación, login de organización y miembros, rama `feat/org-auth-members`). Decisiones:
  - La invitación no guarda email: `accept` recibe `{ name, email, password }` (mín. 12) y responde 201 `{ userId }`;
    el token se obtiene luego con el login.
  - Token inexistente o usado → 410 `INVITE_INVALID`; vencido → 410 `INVITE_EXPIRED`; org no activa → 403 sin consumirla.
  - Un usuario puede estar en varias orgs: con un email ya registrado, `accept` exige su contraseña (si no → 401);
    si ya es miembro → 409 `ALREADY_MEMBER`.
  - Login `{ email, password, orgId? }`: con varias membresías y sin `orgId` → 400 `ORG_REQUIRED` (`details.orgIds`);
    org `suspended` → 403 `ORG_SUSPENDED`, otra no activa → 403 `ORG_NOT_ACTIVE`.
  - El owner solo invita `editor`/`viewer` (spec 5.1). Invitar y borrar comprueban que el actor siga siendo owner.
  - `ipEmailKey` pasó a `rate-limit.ts`; `createInvite` ahora devuelve también `id`.
  - Pendientes: índices únicos `users { email }` y `memberships { orgId, userId }` para la 5.1 (hoy dos invitaciones
    simultáneas con el mismo email duplican el usuario); `requireAuth` no revisa membresía ni estado de la org (un
    token sigue leyendo hasta 15 min tras borrar o suspender); no hay recuperación de contraseña.
  - Siguiente: Tarea 3.1.
- 2026-12-21: Tarea 3.1 lista (envelope encryption y blind index, rama `feat/envelope-encryption`). Decisiones:
  - `KEK_VERSION` es la versión de `KEK_CURRENT`; `KEK_PREVIOUS` es `KEK_VERSION - 1`; otra versión → 500 `KEK_UNAVAILABLE`.
  - El DEK se genera y guarda en la misma operación que `pending → active`; caché por `orgId` (se invalida si cambia).
  - `totpSecret` se cifra con la KEK (`sealWithKek`/`openWithKek`) + `kekVersion`; solo se descifra tras validar la contraseña.
  - Blind index: HMAC de `[orgId, kind, valor normalizado]` en base64url; valor vacío → 400. Fallo de descifrado → 500 `DECRYPTION_FAILED`.
  - Pendientes: sin AAD en AES-GCM (valorar `orgId`/campo como AAD en la 8.1); sin script de re-cifrado para rotar la KEK;
    orgs aprobadas antes de la 3.1 no tienen DEK y un superadmin con `totpSecret` en claro da 500 (re-sembrar).
- 2026-12-21: Tarea 3.2 lista (formularios en borrador, rama `feat/forms-draft`). Decisiones:
  - Roles: GET para owner/editor/viewer; escrituras para owner/editor.
  - `settings` estricto `{ consentText?: string ≤ 2000 }`, por defecto `{}`.
  - Códigos: 400 `VALIDATION_ERROR`, `DUPLICATE_FIELD_KEY`, `INVALID_CONDITION`, `ANONYMOUS_SENSITIVE_FIELD`;
    403 `LIMIT_REACHED`; 404 `NOT_FOUND`; 409 `FORM_ARCHIVED` (archivado no se edita; archivar es idempotente).
  - Límites: 100 campos, 100 opciones, condiciones de hasta 4 niveles `all`/`any` y 20 hijos; `scale` exige min y max
    (−100..100); `nps` no los admite; `label` ≤ 500, `title` ≤ 200.
  - Los archivados NO cuentan para `maxForms` (no hay desarchivar ni borrar).
  - Pendientes: `anonymous` solo se compara con el draft (revisar en la 3.3/4.2 contra versiones publicadas);
    compatibilidad `op`/`value` con el tipo del campo → 4.1; índice único de `slug` → 5.1.
- 2026-12-21: Tarea 3.3 lista (publicar versión y JSON Schema, rama `feat/forms-publish`). Decisiones:
  - Publish 201 `{ version }`; lista `{ items: [{ id, version, publishedAt, publishedBy }], nextCursor }`; el detalle
    añade `fields`, `jsonSchema` y `settings` (el `consentText` se versiona: la 4.2 debe leerlo de la versión).
  - Códigos: 400 `NO_FIELDS`, `ANONYMOUS_SENSITIVE_FIELD`; 409 `FORM_ARCHIVED`, `VERSION_CONFLICT` (E11000 o carrera).
  - El form pasa a `status: 'published'` con `currentVersion` (`$max`). Si se archiva o pasa a anónimo durante la
    publicación, se borra la versión recién insertada (compensación con `deleteMany`, nunca update).
  - `PATCH anonymous:true` → 400 si el draft o alguna versión publicada tiene `sensitive`.
  - JSON Schema: sin `required`, `additionalProperties: false`; `scale`/`nps` integer; `date` con `format: date`;
    `multi_choice` array con `uniqueItems`.
  - Índices en `src/shared/indexes.ts` + `npm run db:indexes` (único `form_versions { formId, version }`).
  - Pendientes: `ensureIndexes()` no se llama al arrancar (5.1); la carrera PATCH/publish no tiene test.
- 2026-12-21: Tarea 3.4 lista (plantillas globales, rama `feat/templates`). Decisiones:
  - Colección global `templates`; fields validados con `assertValidFields` de forms; al menos 1 campo; PUT reemplaza.
  - Roles: listar owner/editor/viewer; clonar owner/editor (201 con el form, `anonymous: false`); plataforma solo
    token platform. DELETE 204. `industry` filtra por coincidencia exacta; `limit` 20 por defecto, máx. 100.
  - `createForm(orgId, input, draft?)` acepta borrador inicial (un solo insert, respeta `maxForms`).
  - Seed `scripts/seed-templates.ts` (datos en `templates-data.ts`), upsert por título: pisa ediciones de esas 4.
  - Pendientes: sin `audit_log` para plantillas; título no único; índices `templates { title }`/`{ industry }` (5.1).
  - Fase 3 completa. Siguiente: Tarea 4.1.
- 2026-12-21: Tarea 4.1 lista (evaluador de condiciones y validación compilada, rama `feat/response-validator`). Decisiones:
  - Campo sin respuesta → toda comparación es falsa, también `neq`. En `multi_choice`: `eq` = contiene, `neq` = no
    contiene, `in` = contiene alguna.
  - Compatibilidad `op`/`value` en `assertValidFields` (forms y plantillas) → 400 `INVALID_CONDITION`: el `value` debe
    ser del tipo del campo; `gt`/`lt`… solo en `number`/`scale`/`nps` y `date` (`YYYY-MM-DD`). No se comprueba que el
    `value` exista en `options`.
  - Errores `{ fieldKey, code: 'REQUIRED' | 'INVALID', message }`, uno por campo y sin repetir el valor.
  - Un Ajv por versión (una instancia compartida retiene esquemas y el LRU no liberaría memoria).
  - Pendientes: la 4.2 solo debe aceptar `version <= currentVersion` (una publicación compensada podría dejar en caché
    un `formId:version` que luego se reutiliza) y limitar el tamaño del body (los textos no tienen `maxLength`);
    `segmentToMatch` (5.1) debe respetar la misma semántica de `neq` y `multi_choice`.
  - Siguiente: Tarea 4.2.
- 2026-12-21: Tarea 4.2 lista (envío público, rama `feat/public-submit`). Decisiones:
  - `GET` devuelve `{ title, version, fields }` + `consentText` (o `null` si no se configuró) si hay sensibles; aplica los
    mismos cierres 410 que el `POST`. Org `pending`/`rejected` → 404.
  - Versión inexistente o mayor que `currentVersion` → 404 `VERSION_NOT_FOUND`; respuestas inválidas → 400
    `VALIDATION_ERROR` con `FieldError[]` en `details`. Teléfono sensible sin dígitos también es inválido.
  - El honeypot se comprueba tras validar (indistinguible de un envío real).
  - Cupo mensual por mes calendario en UTC; tras guardar se recuenta y se borra si se excedió (dos envíos simultáneos
    por el último sitio pueden fallar ambos).
  - `consent` es `null` si no se envió; `consent.text` solo en versiones con sensibles (la versión del texto es la del form).
  - `_bi` indexa solo el primer campo `email` y el primer `phone` sensibles de la versión.
  - El `slug` se resuelve con `findFormBySlug`, única consulta sin `orgId`; `TenantRepository` suma `count`.
  - Respuestas en `src/modules/responses/repository.ts` (la 4.3 lo amplía). Rate limit: 10/min solo en el `POST`.
  - Pendientes: índices `responses` por `{ orgId, formId, fingerprintHash, submittedAt }` y `{ orgId, submittedAt }`
    (5.1); el `GET` público no tiene rate limit; `trust proxy` (8.2), sin él límite y fingerprint usan la IP del proxy;
    `_bi` no cubre un segundo email/teléfono (decidir antes del borrado de la 4.3); CORS abierto en `/v1/public/*` (8.1).
  - `.gitignore`: `public/` pasó a `/public/` (ignoraba `src/modules/public` y `tests/public`).
  - Siguiente: Tarea 4.3.
- 2026-12-21: Tarea 4.3 lista (consulta, descifrado auditado y olvido, rama `feat/responses-admin`). Decisiones:
  - Lista y detalle devuelven `{ id, formId, version, answers, consent, possibleDuplicate, submittedAt }`; `from`/`to`
    son ISO 8601 con zona, inclusivos.
  - `reveal=true` añade `sensitive` descifrado, con `Cache-Control: no-store`; se audita antes de responder.
    Viewer → 403 `FORBIDDEN` (antes de buscar); otra org o id inválido → 404 `NOT_FOUND`.
  - Erase `{ deleted }`; sin email ni teléfono → 400 `VALIDATION_ERROR`; teléfono sin dígitos → 400 `BAD_REQUEST`.
  - `retentionDays` 1–3650 o `null` (desactiva). El cron (`GET /api/cron/purge`, 401 `UNAUTHORIZED`) purga también
    orgs no activas y devuelve `{ deleted }`.
  - `audit_log`: `response.reveal`, `response.erase`, `response.purge` (`actorKind: 'system'`) y `org.settings.update`;
    las masivas guardan `count`, no los ids borrados.
  - Pendientes: el erase no encuentra un segundo email/teléfono sensible (`_bi` solo indexa el primero de cada tipo;
    falta decidir); `reveal`/erase/settings no revisan la membresía actual (token válido hasta 15 min); borrar libera
    cupo (`maxResponses` y mensual); índice `responses { orgId, 'sensitive._bi.*' }` (5.1); programar el cron (8.2).
  - Fase 4 completa. Siguiente: Tarea 5.1.
- 2026-12-21: Tarea 5.1, índices y semilla (rama `feat/analytics-indexes`; la tarea sigue abierta por el test de
  rendimiento, que va en la 5.2). Decisiones:
  - `ensureIndexesOnStartup()` en `server.ts` y `api/index.ts`: una vez por proceso, sin `await`; un fallo solo se loguea
    (colección, clave y código, sin valores). Si falla, no reintenta hasta reiniciar: correr `npm run db:indexes`.
  - Extra sobre el plan: `memberships { userId }` (login).
  - E11000 → 409: `ORG_REQUEST_PENDING`; en `accept`, `ALREADY_MEMBER` o `ACCOUNT_CONFLICT` (email nuevo a la vez).
  - Semilla: `seedResponses({ orgId, formId, count })` en `src/modules/responses/seed.ts`; CLI con `--orgId --formId
    [--count]`. Omite los sensibles, no aplica cupos, no corre en producción. `TenantRepository` suma `insertMany`.
  - Pendientes: antes de `db:indexes` en una base con datos, revisar duplicados (`users.email`,
    `memberships {orgId,userId}`, `platform_users.email`, `orgs.contactEmail` pending); revertir una aprobación fallida a
    `pending` choca si ya entró otra solicitud con ese email; la lista paginada de respuestas ordena por `_id` (medir en
    la 5.2). Siguiente: Tarea 5.2 (con `tests/analytics/perf.test.ts`, 10 000 respuestas, < 500 ms).
- 2026-12-21: Tarea 5.2 lista (estadísticas, rama `feat/analytics-stats`); cierra la 5.1. Decisiones:
  - Sin `version` se usa `currentVersion` para campos y respuestas (no se mezclan versiones); sin publicar → 404
    `VERSION_NOT_FOUND`.
  - Campos `sensitive` fuera de stats, segmentos y compare. Segmento con campo inexistente, sensible o de tipo
    incompatible → 400 `INVALID_SEGMENT`. `from`/`to` ISO 8601 con zona, inclusivos; tendencia en UTC, semanas desde lunes.
  - `distribution` es `[{ min, max, count }]`: un valor por fila en `scale`, hasta 10 rangos (`$bucketAuto`) en `number`.
  - Anónimo (< 5): se omiten opciones, rangos y buckets de tendencia; el campo entero en `number`/`scale`/texto con 1–4
    respuestas y en `nps` si algún grupo tiene 1–4; con total < 5 → `{ total: 0, ..., suppressed: true }`.
  - `compare` devuelve `{ fieldKey, versions: [{ version, total, stat }] }`; `stat: null` si la versión no tiene el campo;
    en ninguna → 404 `FIELD_NOT_FOUND`. Máximo 10 versiones.
  - Medido con 10 000 respuestas por versión: endpoints entre 4 y 60 ms, `$match` con IXSCAN; no hizo falta índice nuevo.
  - Pendientes (anonimato): los grupos ocultos pueden deducirse restando del total o comparando segmentos/fechas; los
    límites de los rangos de `number` son valores reales. La 5.3 (preview de segmentos) debe reutilizar `getFormStats`.
  - Siguiente: Tarea 5.3.
- 2026-12-21: Tarea 5.3 lista (segmentos, preview y exportación CSV, rama `feat/segments-export`). Decisiones:
  - Segmentos: se validan contra la versión actual (sin publicar → 404 `VERSION_NOT_FOUND`); `GET` con `formId`
    opcional. `name` 1–120. Sin `segment` en el cuerpo → 400 `VALIDATION_ERROR`.
  - Preview `{ count, stats }` usa `getFormStats`: en anónimo con menos de 5, `count: 0` y `suppressed`.
  - Export: una sola versión (`version` o la actual); columnas `id`, `submittedAt` y todos sus campos (sensibles
    descifrados), con los `fieldKey` como cabecera. Celdas siempre entre comillas; `'` ante `= + - @`, tab o CR
    (también teléfonos `+52…`; los números reales no).
  - Anónimo → 400 `ANONYMOUS_FORM`. Más de 50 000 filas → 413 `EXPORT_TOO_LARGE` (no se trunca).
  - Audit `responses.export` antes de enviar, con `count` y `segment` sin valores libres (solo opciones,
    sí/no, `scale` y `nps`).
  - Pendientes: el CSV no lleva BOM (Excel puede romper acentos); sin borrar/editar segmentos; un fallo a media
    descarga solo corta la conexión; rol del token sin revisar membresía (igual que `reveal`); un formulario con un
    campo `id` repite esa cabecera.
  - Fase 5 completa. Siguiente: Tarea 6.1.
- 2026-12-21: Tarea 6.1 lista (`GET /v1/platform/stats`, rama `feat/platform-stats`). Decisiones:
  - «30 días» = 30 días de calendario UTC contando hoy, igual para `responsesPerDay` e `inactiveOrgs`.
  - `inactiveOrgs`: solo `active`, orden por `lastResponseAt` (sin respuestas primero); una org recién aprobada sale.
  - `nearLimit`: cualquier estado, orden por `ratio` descendente, límite 0 omitido; el mes usa el mismo criterio que
    el cupo público (`src/shared/dates.ts`). Las respuestas borradas o purgadas dejan de contar.
  - Índice nuevo `responses { submittedAt: 1 }` (consultas sin `orgId`): ejecutar `npm run db:indexes`.
  - Pendientes: `inactiveOrgs` y `nearLimit` sin paginar.
  - Fase 6 completa. Siguiente: Tarea 7.1.
- 2026-12-21: Tarea 7.1 lista (API keys, rama `feat/api-keys`). Decisiones:
  - `createApiKey({ kind, orgId?, name, scopes, createdBy })`; `resolveApiKey` → `{ kind, orgId?, scopes, apiKeyId,
    userId }`. Se busca por SHA-256 en índice único (sin `timingSafeEqual`).
  - Keys de org por `TenantRepository`; plataforma y búsqueda por hash en `apikeys/global.repository.ts`.
  - Crear y revocar keys de org exige seguir siendo owner (`assertStillOwner`), no solo el rol del JWT.
  - Las acciones de keys de plataforma se auditan en `audit_log` sin `orgId` (`recordPlatformAudit`).
  - Scopes inválidos o repetidos → 400. Las listas incluyen las revocadas. Límite de 20: si dos altas compiten, se
    deshace la que excede.
  - `requireApiKey()` y `requireScope()` en `shared/middlewares/api-key.ts`; aún sin rutas que los usen.
  - Índices nuevos en `api_keys`: ejecutar `npm run db:indexes`.
  - Pendientes: las keys no caducan y siguen válidas si su creador deja de ser miembro; sin rate limit por key.
  - Siguiente: Tarea 7.2.
- 2026-12-21: Tarea 7.2 lista (ruta `/mcp`, rama `feat/mcp-tools`). Decisiones:
  - `@modelcontextprotocol/sdk` sin estado, respuestas JSON (`enableJsonResponse`); un servidor y transporte por POST.
    Con key válida, GET y DELETE → 405.
  - `tools/list` depende del tipo de key; el scope se comprueba al llamar (`src/mcp/tools/result.ts`).
  - Falta de scope y errores de service → resultado `isError: true` con `{ code, message, details? }` (p. ej.
    `FORBIDDEN_SCOPE`, `NOT_FOUND`). Argumentos que no cumplen el `inputSchema` o tool no registrado → `isError`
    con el texto del SDK (sin `{ code }`).
  - `create_form` acepta además `fields` y `settings` (validados con `draftSchema`): sin ellos no se podría publicar.
  - `approve_org` devuelve `ownerInviteUrl`, igual que REST: el link de activación llega al cliente MCP.
  - Acciones de plataforma por MCP: audit con `actorId` = creador de la key (no distingue MCP de REST).
  - `toAppError` ahora se exporta desde `error-handler.ts`.
  - Pendientes: sin rate limit en `/mcp` (un batch JSON-RPC permite varias llamadas por petición); `list_responses`
    no deja audit (tampoco REST).
  - Fase 7 completa. Siguiente: Tarea 8.1.
- 2026-12-21: Dos arreglos de la 8.1 (rama `feat/security-hardening`):
  - `reveal` y export de contactos comprueban en la base org `active` y membresía vigente con rol
    (`assertCurrentAccess`, `members/service.ts`): 403 `MEMBERSHIP_REVOKED` | `FORBIDDEN` | `ORG_SUSPENDED`.
  - Logins y aceptar invitación: además de 5/min por IP+email, 20/min solo por IP.
  - Pendiente 8.2: sin `trust proxy`, en Vercel el límite de 20/min por IP sería global.
- 2026-12-21: Tarea 8.1 lista (rama `feat/security-hardening`, 305 tests). Decisiones:
  - CORS en `src/shared/middlewares/cors.ts`: `*` en `/v1/public/*`; lista blanca `CORS_ORIGINS` en el resto de `/v1` y
    `/mcp`; sin CORS en `/health` ni `/api/cron`. Helmet, 413 `PAYLOAD_TOO_LARGE` y JSON malformado 400 `INVALID_BODY`.
  - Auditoría (`app-security-auditor`): sin críticos; JWT, cron, AES-GCM y secretos correctos; `npm audit` 0.
  - Riesgo aceptado por el usuario (prueba, no producto real): el superadmin recibe el link de invitación del owner al
    aprobar (`platform/service.ts`, tool `approve_org`) y podría usarlo. En un producto real: enviarlo solo a `contactEmail`.
  - Pendientes: lecturas no sensibles, `erase` y `PATCH /org/settings` siguen confiando solo en el JWT (15 min); sin
    verificación de email al aceptar invitación; `list_pending_orgs` mete texto público en el LLM (inyección de prompt).
  - Fase 8.1 completa. Siguiente: Tarea 8.2 (preflight, `trust proxy`, Upstash Redis y deploy a producción).
- 2026-12-21: Tarea 8.2, parte de código (rama `feat/production-deploy`, 313 tests). Decisiones:
  - `trust proxy` = 1 (proxy de Vercel). En local sin proxy, `X-Forwarded-For` se puede falsear.
  - Rate limit con Upstash por REST (`/multi-exec`: INCR, PEXPIRE NX, PTTL), sin dependencias. Clave
    `rl:<name>:<sha256(key)>` (sin IP ni email en claro). Si Upstash falla, pasa a memoria y deja un log `warn`. En
    producción, las dos variables `UPSTASH_*` son obligatorias.
  - `rateLimit` exige `name`: org-login-ip[-email], invite-accept-ip[-email], platform-login-ip[-email], org-requests,
    public-submit.
  - `vercel.json`: `crons` para `/api/cron/purge` a diario a las 06:00 (legacy crons: envían `Bearer CRON_SECRET`).
    `engines.node` = `24.x`.
  - Preflight sin bloqueantes de código. Pendiente de infra: `vercel link`, Atlas (`iad1`) y Upstash desde el
    Marketplace, secretos con `openssl`, preview (`/health` db up, `/package.json` 404, cron sin token 401), índices y
    seeds con `.env.production.local` (borrarlo después), `--prod` y smoke test.
  - Pendientes: sin verificar contra un Upstash real ni `req.ip` en Vercel; `main` va muy por detrás de `dev`.
- 2026-12-21: Preview de la 8.2 desplegada: https://formmorph-backend-5xynv28dh-mr-desing1.vercel.app (protegida
  con Vercel Authentication; probar con `vercel curl`). Decisiones:
  - Proyecto Vercel `formmorph-backend` (equipo mr-desing1). Marketplace: Atlas `formmorph-db` (inyecta `MONGODB_URI`)
    y Upstash `formmorph-ratelimit` (inyecta `KV_REST_API_URL`/`_TOKEN`; `env.ts` los usa si faltan `UPSTASH_*`).
  - Preview usa `MONGODB_DB=formmorph_preview` y secretos propios (desechables); Production irá a `formmorph` con otros.
  - `buildCommand` escribe `public/robots.txt` (Vercel rechaza `public/` vacío). Usar `vercel deploy --target preview`:
    sin él, la CLI marcó el primer deploy como Production.
  - Verificado en la preview: `/health` db up, `/package.json` y `/src/app.ts` 404, cron sin token 401, login 429 al 6.º.
  - Pendiente: secretos de Production, índices y seeds, `--prod` y smoke test. Región de Atlas sin confirmar (`iad1`).
- 2026-12-21: Release v0.1.0 (PR #23 `dev` → `main`, tag y GitHub Release). Producción desplegada desde `main`:
  https://formmorph-backend.vercel.app. Verificado: `/health` db up, `/package.json` 404, cron sin token 401.
  - El deploy en Error (`dx82gs3pd`) era el primero, con `public/` vacío; corregido en el PR #22.
  - Secretos de Production generados en `.env.production.local` (ignorado por git, permisos 600). Incluye la KEK:
    respaldar en un gestor de contraseñas y borrar el archivo después de los seeds.
  - Índices creados y 4 plantillas cargadas en Atlas (`formmorph`).
  - Pendiente: seed del superadmin (contraseña del usuario), smoke test completo y marcar la 8.2; `APP_URL` y
    `CORS_ORIGINS` siguen en `http://localhost:5173` hasta que exista el frontend.
- 2026-12-22: Revisión completa del plan contra el código (`npm run check` en verde, 314 tests). 1.2 marcada: preview y
  producción con `/health` db up; Functions en `iad1` (región de Atlas aún sin confirmar). La 8.2 sigue abierta:
  - Falta: confirmar o ejecutar el seed del superadmin en producción, smoke test completo, respaldar la KEK y borrar
    `.env.production.local`.
  - Hueco del spec 5.6 (derecho al olvido): `erase` no encuentra a una persona por un segundo campo email/teléfono
    sensible, porque `_bi` solo indexa el primero de cada tipo. Corregido en `fix/erase-blind-index`: `_bi.email` y
    `_bi.phone` son arrays con todos los campos. Las respuestas anteriores no tienen indexado el segundo (sin backfill).
  - Hueco funcional: si la invitación del owner vence (72 h), no hay forma de regenerarla. Corregido en
    `feat/owner-invite-renewal`: `POST /v1/platform/orgs/:id/owner-invite` (solo org activa y sin owner; si no, 409);
    anula las anteriores. Dos regeneraciones simultáneas pueden anularse entre sí: repetir.
  - `main` revirtió el PR #27 (PR #29): un merge normal de `dev` no lo reaplica; para recuperarlo hay que revertir el revert.
- 2026-12-22: Lecturas para el frontend en `feat/frontend-reads` (fase B del plan de FormMorph-frontend):
  `GET /v1/platform/templates`, `GET /v1/org`, `GET /v1/invites/:token` y `orgs: [{ id, name }]` en `ORG_REQUIRED`.
  - Corregido con test: una URL de invitación mal codificada (`<token>%`) dejaba el token en los logs; ahora es 400 sin log.
  - Riesgo residual: el token de invitación va en la ruta y los logs de peticiones de Vercel pueden guardarla.
    Limitar quién accede a esos logs. No verificado en el despliegue.
  - `Retry-After` (todo `/v1`) y `Content-Disposition` (menos `/v1/public`) visibles por CORS (`exposedHeaders`).
- 2026-12-22: Derecho al olvido corregido en `fix/erase-plain-contacts`. `_bi` solo indexaba los campos sensibles, así que
  `erase` no encontraba emails ni teléfonos de preguntas sin marcar (el valor por defecto del editor). Decisiones:
  - `_bi` cubre todo campo `email` y `phone` (`responses/blind-indexes.ts`), también en formularios anónimos.
  - Un teléfono no sensible sin dígitos se sigue aceptando, pero no se indexa: no se puede buscar.
  - Migración `npm run db:backfill-contacts`: completa las respuestas anteriores, incluido el segundo email o teléfono
    sensible. Se puede repetir y conserva los índices previos. Descifra en memoria con la KEK, sin mostrar ni guardar valores.
  - **Pendiente al desplegar:** publicar primero el código y después correr la migración con el `BLIND_INDEX_KEY` y la KEK de
    producción. Hasta entonces, `erase` no encuentra las respuestas antiguas de preguntas sin marcar.
