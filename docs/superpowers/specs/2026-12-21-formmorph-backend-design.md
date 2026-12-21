# FormMorph backend — diseño

Fecha: 2026-12-21 · Estado: borrador para aprobación

## 1. Intención y porqué
FormMorph es una plataforma multi-organización para construir formularios/encuestas dinámicos y obtener analíticas.
Clientes: clínicas, agencias, soporte técnico y RR.HH. Sus formularios cambian cada semana (preguntas nuevas, lógica
condicional). Con sistemas rígidos, editar un formulario en vivo corrompe los reportes anteriores o los obliga a limpiar
hojas de cálculo a mano. El admin de cada organización crea formularios; los clientes finales los llenan por link público
o QR; las estadísticas alimentan decisiones (campañas de marketing, continuar o no un servicio).

Problema técnico:
- Guardar formularios cuya estructura cambia constantemente y respuestas heterogéneas **sin migrar tablas**.
- Validar dinámicamente en el servidor contra un esquema almacenado en base de datos.
- Calcular estadísticas **sin traer miles de registros a Node.js**.

## 2. Objetivos, no-objetivos y anti-objetivos
Objetivos (MVP backend):
- Multi-tenant: organizaciones con usuarios y roles (owner, editor, viewer).
- CRUD de formularios con versiones inmutables y publicación.
- Envío público (link/QR) validado contra el esquema de la versión que se mostró.
- Datos personales/sensibles cifrados, con consentimiento, excluidos de estadísticas.
- Analíticas por agregación en MongoDB.
- Servidor MCP para operar la plataforma desde agentes de IA.
- Despliegue en Vercel.

- Superusuario de plataforma que aprueba, suspende y supervisa organizaciones (ver 5.11).

No-objetivos (por ahora): frontend (proyecto aparte, `FormMorph-frontend`), facturación/planes, exportación a BI,
SSO empresarial, búsqueda full-text sobre respuestas, **subida de archivos y firmas** (el único “acepto” es el
consentimiento), proveedor de correo (ver 5.11).

Anti-objetivos (sería un fracaso aunque “funcione”):
- Que editar un formulario cambie o rompa reportes de versiones anteriores.
- Que una organización pueda ver datos de otra.
- Que un dato sensible aparezca en claro en la base, en logs, en analíticas o en respuestas del MCP sin permiso.
- Que una estadística requiera cargar todas las respuestas en memoria de Node.

## 3. Restricciones
- Stack fijo: Node.js + Express + TypeScript, MongoDB (Atlas vía Vercel Marketplace), MCP.
- Deploy en Vercel Functions (Fluid compute): app sin estado, conexión a Mongo reutilizada entre invocaciones.
- Repo: `~/Desktop/FormMorph-backend` → `github.com/mrDesing502/FormMorph-backend` (privado).
- Commits sin atribución a Claude; commits/push solo cuando el usuario lo pida.
- Mercado: **solo Guatemala** por ahora. Guatemala no tiene aún una ley general de protección de datos personales
  (rige el habeas data del art. 31 de la Constitución); igual se aplican buenas prácticas: consentimiento, borrado a
  pedido y retención configurable. Atlas y Vercel Functions en la misma región de EE. UU. (p. ej. `iad1` / `us-east-1`),
  la más cercana disponible. *(Decisión de Claude.)*

## 4. Enfoques considerados
Cifrado de datos sensibles (la decisión que más cambia el diseño):
- **A. Cifrado a nivel de aplicación con envelope encryption — ELEGIDO por el usuario.** AES-256-GCM con una clave de
  datos (DEK) por organización, cifrada con una clave maestra (KEK) en variables de entorno de Vercel. Funciona en
  cualquier tier de Atlas y en Vercel sin binarios nativos. Contra: no se consulta sobre texto cifrado → se guarda un
  hash ciego (HMAC) para búsquedas exactas/deduplicación.
- B. Queryable Encryption / CSFLE de MongoDB: permite consultar cifrado, pero requiere `mongocrypt`/`crypt_shared`
  nativo, complica Vercel y los tests. Descartado.
- C. Colección PII separada: es A con más piezas. Descartado.

Arquitectura (decisión de Claude, no discutida en detalle): monolito modular por capas en una sola Express app
(routes → controller → service → repository), MCP como una ruta más (`/mcp`). Se descartó separar el MCP en otro
servicio por coste operativo sin beneficio en el MVP.

## 5. Decisiones tomadas
### 5.1 Multi-tenant y autenticación (propuestas aceptadas)
- Toda colección de negocio lleva `orgId`; el filtro por `orgId` lo aplica **siempre** la capa repository
  (no el controller), a partir del contexto de la petición.
- Usuarios de la organización: login email + contraseña (hash con argon2/bcrypt), JWT propio de corta duración.
- Roles por organización: `owner`, `editor`, `viewer`. Rol de plataforma aparte: `superadmin` (ver 5.11).
- **Alta de organizaciones (usuario):** no hay registro libre. Una organización solicita acceso y queda `pending`
  hasta que el superadmin la aprueba.
- **Invitaciones sin correo en el MVP** *(decisión de Claude)*: al aprobar una organización, o cuando el owner invita a
  un editor/viewer, se genera un **link de activación de un solo uso** (expira en 72 h) que se copia y se comparte
  por WhatsApp o como se quiera. Resend para emails automáticos queda para después.
- MCP: autenticación con **API key por organización** (guardada como hash), con scopes.

### 5.2 Modelo de datos
- `organizations`: nombre, industria, `status` (`pending`/`active`/`suspended`/`rejected`), límites (`maxForms`,
  `maxResponsesPerMonth`), `encryptedDek` (DEK cifrada con la KEK), `kekVersion`, `retentionDays` (opcional).
- `platform_users`: superadmins (separados de los usuarios de organizaciones), con TOTP obligatorio.
- `invites`: `orgId`, rol, hash del token, `expiresAt`, `usedAt`.
- `templates`: plantillas globales creadas por el superadmin (sin `orgId`).
- `audit_log`: quién, qué acción, sobre qué recurso, cuándo (accesos a datos sensibles, aprobaciones, exportaciones).
- `users` / `memberships`: usuario ↔ organización ↔ rol.
- `forms`: `orgId`, título, `slug` público, `status` (draft/published/archived), `currentVersion`, `anonymous`,
  `closesAt` y `maxResponses` (opcionales).
- `form_versions` (**inmutables**): `orgId`, `formId`, `version`, `fields[]` (con `fieldKey` estable, tipo, opciones,
  `required`, `sensitive`), reglas de lógica condicional, JSON Schema derivado, `publishedAt`.
- `responses`: `orgId`, `formId`, `version`, `answers` (solo campos no sensibles, `{fieldKey: valor}`),
  `sensitive` (campos sensibles cifrados + `blindIndex` para email/teléfono), `consent` (`given`, `text`/versión,
  `timestamp`, `marketing`), `fingerprintHash`, `possibleDuplicate`, `submittedAt`.
- `api_keys`: `orgId`, hash, scopes, último uso.
- Índices base: `responses {orgId, formId, version, submittedAt}`, `forms {slug}` único, `form_versions {formId, version}` único.

### 5.3 Versionado
Editar un formulario publicado crea una versión nueva; las anteriores nunca se modifican. Cada respuesta guarda la
versión que el cliente vio. El cliente envía `version` en el submit y el servidor valida contra **esa** versión
(si está archivada o no existe → error claro).

### 5.4 Validación dinámica
- Al publicar, el servidor genera un JSON Schema a partir de `fields` y lo guarda en la versión.
- En el submit: cargar versión → evaluar lógica condicional (qué campos aplican/son obligatorios) → validar con Ajv
  compilado y cacheado en memoria por `formId+version` (válido en Fluid compute; un cold start recompila).
- Entradas de la API de administración (crear form, editar campos, etc.) se validan con Zod.

### 5.5 Envío público (link/QR)
- Endpoint público por `slug`: `GET` devuelve la versión publicada; `POST` envía la respuesta.
- Protección: rate limit por IP, honeypot, `fingerprintHash` (hash, nunca IP en claro).
- **Respuestas repetidas** *(decisión de Claude)*: se permiten varias por dispositivo (tablet compartida en recepción).
  El fingerprint solo marca `possibleDuplicate`, no bloquea. Cierre opcional por fecha (`closesAt`) o cupo
  (`maxResponses`). Si la organización está `suspended`, el formulario no acepta respuestas.
- **Formularios anónimos** *(decisión de Claude)*: flag `anonymous`; no guarda fingerprint ni permite campos sensibles,
  y las estadísticas ocultan grupos con menos de 5 respuestas.
- Si el formulario tiene campos sensibles, el submit **requiere consentimiento** explícito; sin él se rechaza.
- **Consentimiento de marketing aparte** *(decisión de Claude)*: casilla opcional distinta (`consent.marketing`). Solo
  los contactos que la marcaron salen en la exportación para campañas (5.7).

### 5.6 Datos sensibles
- El admin marca campos como `sensitive` (nombre, email, teléfono, datos de salud, etc.). **Decisión del usuario:**
  el texto libre no se cifra por defecto; cifrar depende solo de lo que el admin marque.
- Derecho al olvido: el owner puede borrar todas las respuestas de una persona buscando por su email/teléfono
  (blind index). *(Decisión de Claude.)*
- Cifrado AES-256-GCM con la DEK de la organización (envelope encryption, KEK en env de Vercel, con `kekVersion`
  para poder rotar).
- Blind index HMAC para email/teléfono (búsqueda exacta y deduplicación).
- Excluidos de toda analítica; nunca en logs; solo `owner`/`editor` pueden descifrarlos, y cada acceso se audita.

### 5.7 Analíticas (todas con aggregation pipelines en MongoDB)
Total de respuestas y tendencia por día/semana; conteo por opción; promedio y distribución de escalas/NPS;
tasa de respuesta por pregunta; comparación entre versiones usando `fieldKey`. Solo sobre `answers`, nunca `sensitive`.
Se calculan al momento con índices *(decisión de Claude)*; si el volumen crece, se agregan contadores precalculados.

**Filtros y exportación de contactos (decisión del usuario):** el admin filtra por cualquier combinación de respuestas
(p. ej. “calificaron < 3 en la versión 4, última semana”). El filtro se traduce a un `$match` sobre `answers`
(lista blanca de operadores, validado con Zod: nunca se pasa JSON del cliente directo a Mongo). Con el resultado:
- todos los roles ven conteos y estadísticas del segmento;
- `owner`/`editor` pueden exportar CSV con los contactos descifrados, solo de quienes dieron `consent.marketing`;
  cada exportación queda en `audit_log`.
- Segmentos guardados (`saved_segments`) para reutilizar filtros. *(Decisión de Claude.)*

### 5.8 MCP
Ruta `/mcp` con `@modelcontextprotocol/sdk` (Streamable HTTP, sin estado). Tools iniciales: `create_form`,
`publish_version`, `get_stats`, `list_responses` (sin campos sensibles). Reutilizan los mismos services que la API REST.

### 5.9 Estructura
```
api/index.ts            # entrada de Vercel (exporta la app)
src/app.ts              # Express app
src/server.ts           # arranque local
src/config/             # env validado con Zod
src/modules/{auth,orgs,forms,responses,analytics,apikeys}/  # routes, controller, service, repository, schemas
src/mcp/                # servidor y tools
src/shared/             # db, errores, crypto, logger, middlewares (auth, tenant, rate limit)
tests/
```

### 5.11 Superusuario de plataforma (pedido por el usuario; detalle = propuesta de Claude)
- **Creación:** el primer superadmin se crea con un script (`npm run seed:superadmin`) usando variables de entorno;
  no existe endpoint público para crearlo. TOTP (app autenticadora) obligatorio.
- **Bandeja de aprobación:** lista de organizaciones `pending` con industria y datos de contacto; acciones
  aprobar (genera link de activación del owner), rechazar con motivo, suspender y reactivar.
- **Límites por organización:** `maxForms` y `maxResponsesPerMonth`, editables por el superadmin (base para planes
  futuros sin facturación).
- **Panel de plataforma:** organizaciones por estado, respuestas por día en toda la plataforma, organizaciones sin
  actividad en 30 días (señal de abandono) y las que se acercan a su límite. Todo por aggregation.
- **Plantillas por industria:** el superadmin publica plantillas (clínica: satisfacción del paciente; RR.HH.: clima
  laboral; soporte: CSAT; agencias: NPS) que cualquier organización clona como borrador.
- **MCP de plataforma:** tools `list_pending_orgs`, `approve_org`, `suspend_org`, `platform_stats` con una API key de
  plataforma aparte, para aprobar organizaciones desde Claude.
- **Límite deliberado:** el superadmin **no** puede descifrar datos sensibles de ninguna organización ni entrar como
  ellas (sin impersonación). Ve metadatos y conteos, nunca respuestas individuales.

### 5.10 Documentación del proyecto
`docs/PLAN.md` (fases y tareas `- [ ]`), `CLAUDE.md` (reglas para Claude: arquitectura, comandos, convenciones),
`AGENTS.md` (qué agente/modelo usar para cada tipo de tarea).

## 6. Lo que queda a criterio del constructor
- Librerías concretas (p. ej. pino para logs, argon2 vs bcrypt, rate limit en memoria vs Upstash Redis).
- Forma exacta de las reglas de lógica condicional, siempre que sean JSON serializable y evaluables en el servidor.
- Formato de errores HTTP y paginación.
- Organización de los tests (Vitest + mongodb-memory-server).
