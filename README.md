# FormMorph Backend - API de formularios versionados con analíticas

[![CI](https://github.com/mrDesing502/FormMorph-backend/actions/workflows/ci.yml/badge.svg?branch=dev)](https://github.com/mrDesing502/FormMorph-backend/actions/workflows/ci.yml)

Backend de **FormMorph**, una plataforma **multi-organización** para construir formularios y encuestas dinámicos y obtener analíticas. Cada organización (clínicas, agencias, soporte técnico, RR.HH.) crea formularios, los publica como **versiones inmutables** y los comparte por link público o QR; la API **valida** cada respuesta contra el esquema de la versión que se mostró, **cifra** los datos sensibles, calcula las **estadísticas** con agregaciones de MongoDB, permite **segmentar** y **exportar contactos** con consentimiento, incluye un panel de **superadmin** y expone un **servidor MCP** para operar la plataforma desde agentes de IA. Está construida con **Node.js, Express 5, TypeScript estricto y MongoDB**, y desplegada en **Vercel**.

**Producción:** https://formmorph-backend.vercel.app (`GET /` devuelve el nombre y la versión; `GET /health`, el estado de la base). Release actual: **v0.1.0**.

> **Repositorios del proyecto**
>
> | Repositorio             | Descripción                                                         | Enlace                                            |
> | ----------------------- | ------------------------------------------------------------------- | ------------------------------------------------- |
> | **Backend** (este repo) | API Express, servidor MCP, scripts de índices y semillas, y pruebas | https://github.com/mrDesing502/FormMorph-backend  |
> | **Frontend**            | Aplicación web en React: paneles y formulario público               | https://github.com/mrDesing502/FormMorph-frontend |
>
> **Abrir la aplicación:** https://formmorph.vercel.app

![TypeScript](https://img.shields.io/badge/TypeScript-3178C6?style=for-the-badge&logo=typescript&logoColor=white)
![Node.js](https://img.shields.io/badge/Node.js-43853D?style=for-the-badge&logo=node.js&logoColor=white)
![Express](https://img.shields.io/badge/Express-000000?style=for-the-badge&logo=express&logoColor=white)
![MongoDB](https://img.shields.io/badge/MongoDB-47A248?style=for-the-badge&logo=mongodb&logoColor=white)
![Upstash](https://img.shields.io/badge/Upstash_Redis-00E9A3?style=for-the-badge&logo=upstash&logoColor=white)
![Zod](https://img.shields.io/badge/Zod-3E67B1?style=for-the-badge&logo=zod&logoColor=white)
![Vitest](https://img.shields.io/badge/Vitest-6E9F18?style=for-the-badge&logo=vitest&logoColor=white)
![Vercel](https://img.shields.io/badge/Vercel-000000?style=for-the-badge&logo=vercel&logoColor=white)
![GitHub Actions](https://img.shields.io/badge/GitHub_Actions-2088FF?style=for-the-badge&logo=githubactions&logoColor=white)
![Git](https://img.shields.io/badge/Git-F05032?style=for-the-badge&logo=git&logoColor=white)
![GitHub](https://img.shields.io/badge/GitHub-181717?style=for-the-badge&logo=github&logoColor=white)

---

## Tecnologías utilizadas

Este proyecto fue desarrollado utilizando las siguientes tecnologías:

- **Lenguaje principal:** TypeScript 6 en modo estricto (módulos ES)
- **Entorno de ejecución:** Node.js 24
- **Framework web:** Express 5, con `helmet` para las cabeceras de seguridad, `cors` y `pino` para los logs
- **Base de datos:** MongoDB con el driver oficial `mongodb` (sin Mongoose: los documentos son dinámicos); en producción, **MongoDB Atlas**
- **Límites de peticiones:** **Upstash Redis** por REST en producción; contador en memoria en desarrollo y pruebas
- **Validación:** Zod 4 en las variables de entorno y las entradas de la API; **Ajv** + `ajv-formats` para validar las respuestas contra el JSON Schema de cada versión
- **Seguridad:** contraseñas con `crypto.scrypt`, JWT con `jose`, TOTP con `otpauth` y cifrado AES-256-GCM con `node:crypto`
- **Agentes de IA:** servidor MCP con `@modelcontextprotocol/sdk` (Streamable HTTP, sin estado)
- **Pruebas:** Vitest, Supertest y `mongodb-memory-server`
- **Calidad de código:** ESLint (flat config, typescript-eslint)
- **Despliegue:** Vercel Functions, con MongoDB Atlas y Upstash desde el Marketplace
- **Integración continua:** GitHub Actions (`.github/workflows/ci.yml`)
- **Control de versiones:** Git y GitHub

---

# Cómo montar el proyecto

## Requisitos previos

Antes de instalar y ejecutar el proyecto, asegúrate de tener instaladas las siguientes herramientas:

- [Git](https://git-scm.com/)
- [Node.js](https://nodejs.org/) (versión 24)
- Una base MongoDB para desarrollo: una instalación local o un clúster de [MongoDB Atlas](https://www.mongodb.com/atlas)
- [Vercel CLI](https://vercel.com/docs/cli) (solo para desplegar)

No hace falta Redis en local: sin las variables de Upstash, los límites de peticiones se cuentan en memoria.

Puedes comprobar las versiones instaladas con los siguientes comandos:

```bash
git --version
node --version
npm --version
```

## 1. Clonar el repositorio

```bash
git clone https://github.com/mrDesing502/FormMorph-backend.git
```

## 2. Entrar a la carpeta del proyecto

```bash
cd FormMorph-backend
```

## 3. Instalar las dependencias

```bash
npm ci
```

El script `prepare` activa el hook `.githooks/pre-push`, que corre typecheck, lint y pruebas antes de cada push.

## 4. Configurar las variables de entorno

Copia la plantilla y reemplaza los valores entre `<...>` en tu propio archivo `.env` (ignorado por Git; **nunca lo subas al repositorio**):

```bash
cp .env.example .env
```

| Variable                                             | Para qué sirve                                               | Notas                                                                                  |
| ---------------------------------------------------- | ------------------------------------------------------------ | -------------------------------------------------------------------------------------- |
| `NODE_ENV`                                           | `development`, `test` o `production`                         | Por defecto `development`                                                              |
| `PORT`                                               | Puerto del servidor local                                    | Por defecto `3000`                                                                     |
| `MONGODB_URI`                                        | Conexión a MongoDB (local o Atlas)                           | Obligatoria; `mongodb://` o `mongodb+srv://`                                           |
| `MONGODB_DB`                                         | Nombre de la base                                            | Obligatoria                                                                            |
| `JWT_SECRET`                                         | Firma de los tokens de acceso                                | Obligatoria, 32 caracteres o más (`openssl rand -base64 48`)                           |
| `CRON_SECRET`                                        | Protege la tarea de purga                                    | Obligatoria, 16 caracteres o más (`openssl rand -hex 32`)                              |
| `KEK_CURRENT`                                        | Clave maestra que cifra las claves de cada organización      | Obligatoria, 32 bytes en base64 (`openssl rand -base64 32`)                            |
| `KEK_VERSION`                                        | Versión de `KEK_CURRENT`                                     | Obligatoria; al rotar sube en 1                                                        |
| `KEK_PREVIOUS`                                       | KEK de la versión anterior                                   | Solo durante una rotación                                                              |
| `BLIND_INDEX_KEY`                                    | HMAC para buscar por email o teléfono sin guardarlo en claro | Obligatoria, 32 bytes en base64, distinta de la KEK                                    |
| `CORS_ORIGINS`                                       | Orígenes permitidos, separados por coma                      | Obligatoria                                                                            |
| `APP_URL`                                            | URL del frontend para los links de invitación                | Obligatoria en producción; por defecto `http://localhost:5173`                         |
| `SUPERADMIN_EMAIL`, `SUPERADMIN_PASSWORD`            | Solo para `npm run seed:superadmin`                          | Contraseña de 12 caracteres o más                                                      |
| `UPSTASH_REDIS_REST_URL`, `UPSTASH_REDIS_REST_TOKEN` | Límite de peticiones compartido                              | Obligatorias en producción; también se aceptan `KV_REST_API_URL` y `KV_REST_API_TOKEN` |

> **Importante:** no subas contraseñas, claves ni el archivo `.env` al repositorio. `.env.example` solo contiene marcadores. Si se pierde la KEK, los datos sensibles cifrados no se pueden recuperar: guárdala en un gestor de contraseñas.

## 5. Configurar la base de datos

Con `MONGODB_URI` apuntando a tu base local o a Atlas, crea los índices y los datos iniciales:

```bash
npm run db:indexes        # índices (el servidor también los crea al arrancar)
npm run seed:superadmin   # primer superadmin; muestra el URI otpauth una sola vez
npm run seed:templates    # 4 plantillas globales por industria
```

El URI `otpauth` se añade a una app autenticadora: el superadmin necesita el código TOTP para iniciar sesión, salvo con `PLATFORM_TOTP=off` (solo para demos). Para las pruebas no hay que configurar nada: usan `mongodb-memory-server`.

## 6. Ejecutar el proyecto

```bash
npm run dev   # API en http://localhost:3000
```

Comprueba que la API responde en `http://localhost:3000/health`. Para validar el proyecto con las mismas comprobaciones que corre el CI:

```bash
npm run check
```

## Despliegue en Vercel

La app corre como una función serverless (`api/index.ts`); `vercel.json` reescribe todas las rutas hacia ella y programa la purga diaria.

1. Enlaza el proyecto con `vercel link`.
2. Desde el Marketplace de Vercel, conecta **MongoDB Atlas** (inyecta `MONGODB_URI`) y **Upstash Redis** (inyecta `KV_REST_API_URL` y `KV_REST_API_TOKEN`, que la API acepta como alternativa a `UPSTASH_*`).
3. Carga el resto de las variables en Preview y Production, con secretos y base distintos en cada entorno.
4. Despliega un preview y verifícalo:

```bash
vercel deploy --target preview
```

5. Ejecuta `db:indexes`, `seed:superadmin` y `seed:templates` contra la base de producción y despliega:

```bash
vercel deploy --prod
```

---

# Estructura del proyecto

```text
FormMorph-backend/
├── .github/
│   └── workflows/
│       └── ci.yml                  # CI: typecheck, lint, tests, build y auditoría
├── .githooks/
│   └── pre-push                    # typecheck, lint y tests antes de cada push
├── api/
│   └── index.ts                    # Entrada de Vercel
├── docs/
│   ├── PLAN.md                     # Plan por fases, decisiones y bitácora
│   └── superpowers/specs/          # Diseño del backend
├── scripts/
│   ├── db-indexes.ts               # npm run db:indexes
│   ├── backfill-blind-indexes.ts   # npm run db:backfill-contacts
│   ├── seed-superadmin.ts          # npm run seed:superadmin
│   ├── seed-templates.ts           # npm run seed:templates
│   ├── seed-responses.ts           # npm run seed:responses (datos falsos)
│   └── templates-data.ts           # Datos de las plantillas
├── src/
│   ├── config/                     # env.ts (Zod)
│   ├── mcp/                        # Servidor MCP y sus tools
│   ├── modules/                    # routes → controller → service → repository
│   │   ├── analytics/  apikeys/  audit/  auth/  exports/  forms/
│   │   ├── invites/  members/  orgs/  platform/  public/  responses/
│   │   └── segments/  templates/
│   ├── shared/                     # db, errores, logger, índices
│   │   ├── auth/                   # JWT
│   │   ├── crypto/                 # Envelope encryption, blind index y contraseñas
│   │   ├── middlewares/            # auth, API key, CORS, cron, errores, rate limit
│   │   └── repository/             # TenantRepository (aislamiento por organización)
│   ├── app.ts                      # createApp(): middlewares y rutas, sin listen
│   └── server.ts                   # Arranque local
├── tests/                          # Pruebas por módulo
├── .env.example                    # Plantilla de variables de entorno
├── eslint.config.js
├── package.json                    # Scripts y dependencias
├── package-lock.json
├── tsconfig.json
├── vercel.json                     # Rewrites y cron de purga
├── vitest.config.ts
└── README.md                       # Documentación principal del proyecto
```

## Descripción de carpetas importantes

| Carpeta              | Descripción                                                                                    |
| -------------------- | ---------------------------------------------------------------------------------------------- |
| `src/modules/`       | Un módulo por recurso, con capas `routes → controller → service → repository` y esquemas Zod.  |
| `src/mcp/`           | Servidor MCP; sus tools llaman a los mismos services que la API REST.                          |
| `src/shared/`        | Piezas transversales: conexión, errores, cifrado, middlewares y el repository con aislamiento. |
| `src/config/`        | Validación de las variables de entorno.                                                        |
| `api/`               | Punto de entrada de la función en Vercel.                                                      |
| `scripts/`           | Índices y semillas (superadmin, plantillas y respuestas de prueba).                            |
| `tests/`             | Pruebas por módulo, con `mongodb-memory-server`.                                               |
| `docs/`              | Plan por fases (`PLAN.md`) y documento de diseño.                                              |
| `.github/workflows/` | Pipeline de integración continua que corre en cada Pull Request y push a `dev` y `main`.       |

---

# Documentación del proyecto

## Descripción general

FormMorph resuelve un problema de los formularios que cambian cada semana: con sistemas rígidos, editar un formulario en vivo corrompe los reportes anteriores. Aquí, publicar genera una versión nueva e inmutable y cada respuesta guarda la versión que el cliente vio. Las respuestas, heterogéneas por naturaleza, se guardan en MongoDB sin migrar tablas, se validan en el servidor contra el esquema almacenado y se analizan con agregaciones, sin cargar miles de registros en Node.js. El diseño vigente está en `docs/superpowers/specs/2026-12-21-formmorph-backend-design.md`.

## Objetivo general

Proveer una API segura y multi-organización para crear formularios versionados, recoger respuestas validadas y obtener analíticas sin exponer los datos sensibles.

## Objetivos específicos

- Permitir editar y publicar formularios sin alterar los reportes de versiones anteriores.
- Validar cada envío contra el esquema y la lógica condicional de su versión.
- Cifrar los datos personales, pedir consentimiento y excluirlos de las estadísticas.
- Aislar los datos de cada organización.
- Calcular estadísticas y segmentos con aggregation pipelines.
- Dar a un superadmin la aprobación y supervisión de las organizaciones, sin acceso a sus datos sensibles.
- Operar la plataforma desde agentes de IA mediante MCP.

## Funcionalidades

- **Alta de organizaciones:** solicitud pública que el superadmin aprueba, rechaza, suspende o reactiva, con límites por organización.
- **Autenticación e invitaciones:** links de activación de un solo uso (72 h), login de organización y login de superadmin con TOTP.
- **Formularios:** borradores, publicación de versiones inmutables, archivado, cierre por fecha o cupo y formularios anónimos.
- **Plantillas:** plantillas globales por industria que cada organización clona como borrador.
- **Envío público:** formulario por `slug` (link o QR), honeypot, límite de peticiones, consentimiento y marca de posible duplicado.
- **Respuestas:** consulta paginada, descifrado auditado, borrado por email o teléfono (derecho al olvido) y retención configurable.
- **Analíticas:** total, tendencia por día o semana, conteo por opción, promedios, NPS y comparación entre versiones.
- **Segmentos y exportación:** filtros guardados y CSV de contactos, solo de quienes dieron consentimiento de marketing.
- **API keys y MCP:** claves con scopes, por organización o de plataforma.
- **Panel de plataforma:** organizaciones por estado, respuestas por día, inactivas y cercanas a su límite.

## Usuarios del sistema

| Rol           | Cómo se autentica                        | Qué puede hacer                                                                                                    |
| ------------- | ---------------------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| `superadmin`  | Email, contraseña y TOTP (JWT)           | Aprobar, suspender y limitar organizaciones, ver métricas y administrar plantillas. No descifra datos ni suplanta. |
| `owner`       | Email y contraseña (JWT)                 | Todo lo del editor, más invitar y quitar miembros, API keys, retención y borrado de datos de una persona.          |
| `editor`      | Email y contraseña (JWT)                 | Crear, editar y publicar formularios, clonar plantillas, guardar segmentos, descifrar y exportar contactos.        |
| `viewer`      | Email y contraseña (JWT)                 | Consultar formularios, respuestas sin datos sensibles, estadísticas y segmentos.                                   |
| Cliente final | Sin cuenta                               | Ver un formulario público y enviar su respuesta.                                                                   |
| Agente MCP    | API key (`Authorization: Bearer fm_...`) | Las tools que permitan los scopes de la key.                                                                       |

No hay registro libre: una organización solicita acceso y queda `pending` hasta que el superadmin la aprueba.

## Flujo principal

```mermaid
flowchart LR
  A["Solicitud<br/>POST /v1/org-requests"] --> B["Aprobación<br/>superadmin"]
  B --> C["Activación<br/>POST /v1/invites/:token/accept"]
  C --> D["Formulario<br/>borrador y publicación"]
  D --> E["Envío público<br/>link o QR"]
  E --> F["Estadísticas y segmentos"]
  F --> G["Exportación de contactos"]
```

1. Una organización pide acceso con `POST /v1/org-requests`.
2. El superadmin la aprueba y comparte el link de activación del `owner`.
3. El `owner` activa su cuenta, inicia sesión e invita a su equipo.
4. Se crea un formulario (desde cero o desde una plantilla) y se publica una versión.
5. Los clientes responden por el link público; los campos sensibles se guardan cifrados.
6. La organización consulta estadísticas, filtra segmentos y exporta los contactos con consentimiento.

## Arquitectura

- **Monolito modular por capas** en una sola app Express: `routes → controller → service → repository`, con `schemas.ts` en Zod.
- **Serverless:** Vercel ejecuta `api/index.ts`; en local arranca `src/server.ts`. La conexión a MongoDB se reutiliza entre invocaciones.
- **Aislamiento por organización:** todo acceso a datos de negocio pasa por `TenantRepository`, que fuerza `orgId`.
- **Versiones inmutables:** `form_versions` nunca se actualiza.
- **Validación dinámica:** al publicar se genera un JSON Schema; el envío evalúa la lógica condicional y valida con Ajv, cacheado por `formId:version`.
- **Analíticas:** solo con `aggregate`; nunca se cargan las respuestas en memoria para calcular.
- **MCP:** la ruta `/mcp` crea un servidor y un transporte por petición y reutiliza los services.
- **Tarea programada:** un cron diario de Vercel llama a `GET /api/cron/purge` para aplicar la retención.

## Modelo de datos

| Colección        | Descripción                                                                                                   |
| ---------------- | ------------------------------------------------------------------------------------------------------------- |
| `orgs`           | Organizaciones con estado (`pending`, `active`, `suspended`, `rejected`), límites, clave cifrada y retención. |
| `users`          | Usuarios de organizaciones, con contraseña en scrypt. `email` único.                                          |
| `memberships`    | Relación usuario, organización y rol.                                                                         |
| `platform_users` | Superadmins, con TOTP.                                                                                        |
| `invites`        | Invitaciones de un solo uso; solo se guarda el hash del token.                                                |
| `forms`          | Título, `slug` público, estado (`draft`, `published`, `archived`), borrador, anonimato y cierre.              |
| `form_versions`  | Versiones **inmutables**: campos, JSON Schema y ajustes publicados.                                           |
| `responses`      | Respuestas, campos sensibles cifrados con blind index, consentimiento y huella.                               |
| `segments`       | Filtros guardados.                                                                                            |
| `templates`      | Plantillas globales (sin `orgId`).                                                                            |
| `api_keys`       | Claves del MCP: hash, scopes y último uso.                                                                    |
| `audit_log`      | Quién hizo qué y cuándo (aprobaciones, descifrados, exportaciones, borrados).                                 |

## Reglas de negocio

**Tipos de campo:** `short_text`, `long_text`, `email`, `phone`, `number`, `single_choice`, `multi_choice`, `scale`, `nps` (0 a 10), `date` y `yes_no`. Cada campo puede ser `required`, `sensitive` y tener `visibleIf` o `requiredIf`.

**Versionado:** editar un formulario publicado y volver a publicar crea una versión nueva. El envío indica la `version` que se mostró y se valida contra esa. Los campos ocultos o desconocidos se descartan.

**Envío público:**

| Situación                                    | Respuesta              |
| -------------------------------------------- | ---------------------- |
| Organización suspendida                      | `410 ORG_SUSPENDED`    |
| Formulario archivado o cerrado por fecha     | `410 FORM_CLOSED`      |
| Cupo del formulario o cupo mensual alcanzado | `410 LIMIT_REACHED`    |
| Campos sensibles sin consentimiento          | `400 CONSENT_REQUIRED` |

Se permiten varias respuestas por dispositivo; una repetida en 24 h solo se marca como `possibleDuplicate`.

**Anonimato:** un formulario anónimo no admite campos sensibles ni guarda huella, y las estadísticas ocultan los grupos con menos de 5 respuestas.

**Límites por defecto:** 20 formularios y 5 000 respuestas al mes por organización, editables por el superadmin.

**Exportación:** una sola versión, máximo 50 000 filas, solo contactos con `consent.marketing` y siempre auditada.

**Retención:** `retentionDays` (1 a 3650, o `null` para desactivar); el cron diario borra las respuestas vencidas.

## Endpoints de la API

Las rutas de negocio cuelgan de `/v1` y usan `Authorization: Bearer <token>` (JWT de 15 minutos, sin refresh token). Los errores devuelven `{ "error": { "code", "message", "details"? } }`. Las listas paginan por cursor (`?limit`, máximo 100, y `?cursor`) y responden `{ items, nextCursor }`. Un recurso de otra organización responde `404`.

| Método   | Ruta                               | Descripción                                              | Autenticación                                |
| -------- | ---------------------------------- | -------------------------------------------------------- | -------------------------------------------- |
| `GET`    | `/`                                | Nombre y versión de la API                               | Ninguna                                      |
| `GET`    | `/health`                          | Estado de la API y de MongoDB                            | Ninguna                                      |
| `POST`   | `/v1/org-requests`                 | Solicita el alta de una organización                     | Ninguna                                      |
| `GET`    | `/v1/org`                          | Datos de la organización                                 | `owner`, `editor`, `viewer`                  |
| `PATCH`  | `/v1/org/settings`                 | Configura la retención                                   | `owner`                                      |
| `GET`    | `/v1/invites/:token`               | Muestra una invitación sin consumirla                    | Token de invitación                          |
| `POST`   | `/v1/invites/:token/accept`        | Activa una invitación                                    | Token de invitación                          |
| `POST`   | `/v1/auth/login`                   | Inicia sesión en una organización                        | Ninguna                                      |
| `GET`    | `/v1/members`                      | Lista los miembros                                       | `owner`, `editor`, `viewer`                  |
| `POST`   | `/v1/members/invites`              | Invita a un `editor` o `viewer`                          | `owner`                                      |
| `DELETE` | `/v1/members/:userId`              | Quita a un miembro (nunca al último `owner`)             | `owner`                                      |
| `POST`   | `/v1/forms`                        | Crea un formulario en borrador                           | `owner`, `editor`                            |
| `GET`    | `/v1/forms`                        | Lista formularios                                        | `owner`, `editor`, `viewer`                  |
| `GET`    | `/v1/forms/:id`                    | Detalle de un formulario                                 | `owner`, `editor`, `viewer`                  |
| `PUT`    | `/v1/forms/:id/draft`              | Reemplaza el borrador (campos y ajustes)                 | `owner`, `editor`                            |
| `PATCH`  | `/v1/forms/:id`                    | Cambia título, anonimato, cierre o cupo                  | `owner`, `editor`                            |
| `POST`   | `/v1/forms/:id/archive`            | Archiva el formulario                                    | `owner`, `editor`                            |
| `POST`   | `/v1/forms/:id/publish`            | Publica una versión nueva                                | `owner`, `editor`                            |
| `GET`    | `/v1/forms/:id/versions`           | Lista las versiones                                      | `owner`, `editor`, `viewer`                  |
| `GET`    | `/v1/forms/:id/versions/:v`        | Detalle de una versión                                   | `owner`, `editor`, `viewer`                  |
| `GET`    | `/v1/templates`                    | Lista plantillas (filtro `industry`)                     | `owner`, `editor`, `viewer`                  |
| `POST`   | `/v1/templates/:id/clone`          | Clona una plantilla como borrador                        | `owner`, `editor`                            |
| `GET`    | `/v1/public/forms/:slug`           | Última versión publicada de un formulario                | Ninguna                                      |
| `POST`   | `/v1/public/forms/:slug/responses` | Envía una respuesta                                      | Ninguna                                      |
| `GET`    | `/v1/forms/:id/responses`          | Lista respuestas sin datos sensibles                     | `owner`, `editor`, `viewer`                  |
| `GET`    | `/v1/responses/:id`                | Detalle; `?reveal=true` descifra y audita                | `viewer` o más (`reveal`: `owner`, `editor`) |
| `POST`   | `/v1/responses/erase`              | Borra las respuestas de una persona por email o teléfono | `owner`                                      |
| `GET`    | `/v1/forms/:id/stats`              | Estadísticas del formulario                              | `owner`, `editor`, `viewer`                  |
| `GET`    | `/v1/forms/:id/stats/compare`      | Compara un campo entre versiones                         | `owner`, `editor`, `viewer`                  |
| `POST`   | `/v1/segments`                     | Guarda un segmento                                       | `owner`, `editor`                            |
| `GET`    | `/v1/segments`                     | Lista segmentos                                          | `owner`, `editor`, `viewer`                  |
| `POST`   | `/v1/forms/:id/segments/preview`   | Conteo y estadísticas de un segmento                     | `owner`, `editor`, `viewer`                  |
| `POST`   | `/v1/forms/:id/exports/contacts`   | Exporta contactos en CSV                                 | `owner`, `editor`                            |
| `POST`   | `/v1/api-keys`                     | Crea una API key (se muestra una sola vez)               | `owner`                                      |
| `GET`    | `/v1/api-keys`                     | Lista las API keys                                       | `owner`                                      |
| `DELETE` | `/v1/api-keys/:id`                 | Revoca una API key                                       | `owner`                                      |
| `POST`   | `/v1/platform/auth/login`          | Login de superadmin con TOTP                             | Ninguna                                      |
| `GET`    | `/v1/platform/orgs`                | Lista organizaciones (filtro `status`)                   | `superadmin`                                 |
| `POST`   | `/v1/platform/orgs/:id/approve`    | Aprueba y devuelve el link de activación                 | `superadmin`                                 |
| `POST`   | `/v1/platform/orgs/:id/owner-invite`| Nuevo link de activación si no hay `owner`               | `superadmin`                                 |
| `POST`   | `/v1/platform/orgs/:id/reject`     | Rechaza con un motivo                                    | `superadmin`                                 |
| `POST`   | `/v1/platform/orgs/:id/suspend`    | Suspende una organización                                | `superadmin`                                 |
| `POST`   | `/v1/platform/orgs/:id/reactivate` | Reactiva una organización                                | `superadmin`                                 |
| `PATCH`  | `/v1/platform/orgs/:id/limits`     | Cambia los límites                                       | `superadmin`                                 |
| `GET`    | `/v1/platform/stats`               | Estadísticas de la plataforma                            | `superadmin`                                 |
| `GET`    | `/v1/platform/templates`           | Lista las plantillas globales                            | `superadmin`                                 |
| `POST`   | `/v1/platform/templates`           | Crea una plantilla global                                | `superadmin`                                 |
| `PUT`    | `/v1/platform/templates/:id`       | Reemplaza una plantilla                                  | `superadmin`                                 |
| `DELETE` | `/v1/platform/templates/:id`       | Elimina una plantilla                                    | `superadmin`                                 |
| `POST`   | `/v1/platform/api-keys`            | Crea una API key de plataforma                           | `superadmin`                                 |
| `GET`    | `/v1/platform/api-keys`            | Lista las API keys de plataforma                         | `superadmin`                                 |
| `DELETE` | `/v1/platform/api-keys/:id`        | Revoca una API key de plataforma                         | `superadmin`                                 |
| `POST`   | `/mcp`                             | Servidor MCP (`GET` y `DELETE` responden `405`)          | API key                                      |
| `GET`    | `/api/cron/purge`                  | Purga por retención (la llama el cron de Vercel)         | `CRON_SECRET`                                |

## Servidor MCP

`POST /mcp` habla **Streamable HTTP** sin estado y se autentica con `Authorization: Bearer fm_...`. Las keys se crean con `POST /v1/api-keys` o `POST /v1/platform/api-keys`; la lista de tools depende del tipo de key y cada tool exige su scope.

| Tool                | Tipo de key  | Scope            | Qué hace                                             |
| ------------------- | ------------ | ---------------- | ---------------------------------------------------- |
| `list_forms`        | Organización | `forms:read`     | Lista los formularios                                |
| `create_form`       | Organización | `forms:write`    | Crea un borrador, opcionalmente con sus campos       |
| `publish_version`   | Organización | `forms:write`    | Publica el borrador como versión nueva               |
| `get_stats`         | Organización | `stats:read`     | Estadísticas de un formulario, con segmento opcional |
| `list_responses`    | Organización | `responses:read` | Lista respuestas sin campos sensibles                |
| `list_pending_orgs` | Plataforma   | `platform:admin` | Organizaciones pendientes de aprobación              |
| `approve_org`       | Plataforma   | `platform:admin` | Aprueba y devuelve el link de activación             |
| `suspend_org`       | Plataforma   | `platform:admin` | Suspende una organización                            |
| `platform_stats`    | Plataforma   | `platform:admin` | Estadísticas de la plataforma                        |

Ejemplo de conexión desde un cliente compatible con HTTP:

```json
{
  "mcpServers": {
    "formmorph": {
      "type": "http",
      "url": "https://formmorph-backend.vercel.app/mcp",
      "headers": { "Authorization": "Bearer <api-key>" }
    }
  }
}
```

## Seguridad

- **Datos sensibles:** AES-256-GCM con una clave por organización, cifrada con la KEK (envelope encryption). Nunca aparecen en `answers`, logs, estadísticas, MCP ni rutas de plataforma.
- **Blind index:** HMAC de email y teléfono para buscar y borrar sin guardar el valor en claro.
- **Acceso auditado:** descifrar y exportar comprueban en la base que la organización siga activa y el miembro conserve su rol, y quedan en `audit_log`.
- **Superadmin limitado:** no descifra datos ni puede entrar como una organización.
- **Contraseñas y tokens:** scrypt; JWT de 15 minutos; invitaciones y API keys guardadas solo como hash.
- **Entrada validada:** los filtros del cliente pasan siempre por `segmentToMatch`, con una lista blanca de operadores; nunca va JSON del usuario directo a MongoDB.
- **Límites de peticiones:** logins e invitaciones (20 por minuto por IP y 5 por IP y email), solicitudes de alta (5 por hora) y envío público (10 por minuto).
- **CORS:** abierto solo en `/v1/public/*`; lista blanca `CORS_ORIGINS` en el resto de `/v1` y en `/mcp`. El navegador puede leer `Retry-After` y, fuera de lo público, `Content-Disposition`.
- **Cabeceras y cuerpo:** `helmet` y límite de 100 kB por petición.
- **CSV:** se escapan comas, comillas y fórmulas.
- **Secretos:** solo en variables de entorno; `.env*` no se versiona (salvo `.env.example`) y `npm audit` corre en el CI.

## Comandos disponibles

| Comando                                                                | Descripción                                        |
| ---------------------------------------------------------------------- | -------------------------------------------------- |
| `npm run dev`                                                          | API en modo desarrollo con recarga (`tsx watch`).  |
| `npm run build`                                                        | Compila a `dist/`.                                 |
| `npm run typecheck`                                                    | Revisa los tipos.                                  |
| `npm run lint`                                                         | ESLint.                                            |
| `npm test`                                                             | Pruebas con Vitest.                                |
| `npm run check`                                                        | Typecheck, lint, pruebas y build.                  |
| `npm run db:indexes`                                                   | Crea los índices en la base de `MONGODB_URI`.      |
| `npm run db:backfill-contacts`                                         | Indexa los emails y teléfonos ya guardados.        |
| `npm run seed:superadmin`                                              | Crea el primer superadmin.                         |
| `npm run seed:templates`                                               | Crea o actualiza las plantillas globales.          |
| `npm run seed:responses -- --orgId <id> --formId <id> [--count 10000]` | Genera respuestas falsas (no corre en producción). |
| `npm audit --omit=dev --audit-level=high`                              | Auditoría de dependencias.                         |
| `vercel deploy --target preview`                                       | Despliega un preview.                              |
| `vercel deploy --prod`                                                 | Despliega a producción.                            |

## Pruebas

```bash
npm test
```

Las pruebas usan **Vitest**, **Supertest** y **mongodb-memory-server**, con variables de entorno falsas definidas en `tests/setup.ts`: no necesitan una base real ni Redis. Cubren, entre otros casos, el aislamiento entre organizaciones, el envío contra versiones anteriores, el cifrado y el rendimiento de las estadísticas con 10 000 respuestas. El CI (`.github/workflows/ci.yml`) ejecuta `typecheck`, `lint`, pruebas, `build` y `npm audit` en cada Pull Request y push hacia `dev` y `main`.

## Convenciones de código

Para mantener el proyecto limpio y legible:

- TypeScript estricto y módulos ES; sin `any` (usar `unknown` y Zod); imports relativos con extensión `.js`.
- El controller solo traduce HTTP, la lógica va en el service y MongoDB solo se toca en el repository.
- Errores con `AppError`; los `code` van en `MAYÚSCULAS_CON_GUION_BAJO`.
- Ningún `updateOne` ni `replaceOne` sobre `form_versions`.
- El MCP llama a los services; nunca duplica lógica.
- Sin dependencias nativas (Vercel).
- Cada bug se demuestra primero con una prueba.

## Convención de commits

Se usa el formato `feat(<módulo>): <explicación>` para funcionalidades nuevas y `fix(<módulo>): <explicación>` para correcciones, en español y sin atribuciones automáticas:

```text
feat(forms): agrega publicación de versiones inmutables
feat(mcp): agrega ruta /mcp con tools de organización y plataforma
fix(deploy): usa las variables KV_REST_API_* de Upstash
```

## Cómo contribuir

1. Crea una nueva rama a partir de `dev` (`feat/…`, `fix/…` o `docs/…`); nunca trabajes directo sobre `dev` ni `main`:

```bash
git switch dev && git pull
git switch -c feat/nueva-funcionalidad
```

2. Realiza tus cambios siguiendo las convenciones y añade o actualiza las pruebas.
3. Verifica que todo pase en verde:

```bash
npm run check
```

4. Guarda y sube tus cambios:

```bash
git add .
git commit -m "feat(<módulo>): describir nueva funcionalidad"
git push -u origin feat/nueva-funcionalidad
```

5. Abre un Pull Request hacia la rama `dev`. El check de CI debe pasar antes de integrar. El paso a `main` (release) se hace con un Pull Request desde `dev`.

## Autor

- **Nombre:** José Guillermo Rodríguez Samcam
- **Proyecto:** FormMorph, formularios versionados con analíticas (Backend)
- **GitHub:** [https://github.com/joguisam-gt](https://github.com/joguisam-gt)

## Licencia

Este es un repositorio **privado**. Todos los derechos reservados: el proyecto no se distribuye bajo ninguna licencia de código abierto y no incluye un archivo `LICENSE`.

---

## Lista de verificación antes de entregar

- [x] El nombre y la descripción del proyecto están completos.
- [x] Las tecnologías utilizadas están actualizadas.
- [ ] Las instrucciones de instalación y ejecución funcionan.
- [x] Las variables de entorno están documentadas sin valores reales.
- [x] La estructura corresponde al proyecto real.
- [x] Las funcionalidades y reglas de negocio están descritas.
- [x] El modelo de datos y los endpoints de la API están documentados.
- [x] Las pruebas se pueden ejecutar con `npm test`.
- [ ] Los enlaces funcionan.
- [x] No se incluyeron contraseñas, tokens ni datos privados.
- [x] Los datos del autor están completos.
