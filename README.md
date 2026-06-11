# maestria-enrollment-service

Standalone polyrepo for the enrollment service. gRPC server that owns
student enrollments, lesson progress tracking, and the asynchronous
`course.purchased` event flow consumed from RabbitMQ. Owns the
`maestria_enrollment` PostgreSQL database.

This repo is part of the `test-microservicios` polyrepo platform. The
topology hub is [maestria-architecture](https://github.com/test-microservicios/maestria-architecture).

## Overview

| Field | Value |
|-------|-------|
| Runtime | Node.js 22 (NestJS 11 hybrid app — gRPC + RMQ) |
| Transport | gRPC, port `50054` + RabbitMQ consumer on `sales_queue` |
| Proto package | `enrollment` (gRPC) + `course.purchased` event (RMQ) |
| Contracts | [maestria-grpc-contracts](https://github.com/test-microservicios/maestria-grpc-contracts) — `enrollment.proto` and the consumed `catalog.proto` mirrored in `contracts/` |
| Persistence | PostgreSQL via Prisma — **owns** the `maestria_enrollment` database |
| Auth | None. Auth0 validation lives in `maestria-api-gateway` only. |

## Hybrid transport (gRPC server + RMQ consumer)

This service is a NestJS **hybrid** app: it runs BOTH a gRPC server
(handling `EnrollStudent`, `UpdateProgress`, `MarkLessonCompleted`,
`GetMyCourses`) AND a RabbitMQ consumer (subscribing to the
`sales_queue` queue and reacting to `course.purchased` events).

This is the consumer side of the platform's asynchronous event flow:

```
sales-service ──(RMQ "sales_queue", emit "course.purchased")──▶ enrollment-service
```

`main.ts` calls `app.startAllMicroservices()` which starts BOTH the
gRPC server and the RMQ consumer in the same process. Both transports
are required for the service to be functionally complete: dropping
either one would break the corresponding RPC or event flow.

## Persistence boundary

This service **owns** the `maestria_enrollment` PostgreSQL database.
It does not share a DB with any other service. This is the
per-service database topology defined in the platform-architecture
design (replacing the monorepo's shared-DB-with-per-service-schema
approach).

| Resource | Owner |
|----------|-------|
| `maestria_catalog` | `maestria-catalog-service` |
| `maestria_enrollment` | `maestria-enrollment-service` (this repo) |
| `maestria_sales` | `maestria-sales-service` |

The `maestria-infra` repo provisions these databases on first boot.
See [maestria-infra README](https://github.com/test-microservicios/maestria-infra#databases-provisioned-on-first-boot).

### Idempotency on `course.purchased` events

The consumer uses Prisma's `upsert` on the `(userId, courseId)`
unique key to make the enrollment handler **idempotent**. If the
broker redelivers an event (at-least-once delivery), the second
handler invocation finds the existing row and ACKs the message
without raising a unique-constraint error. There is a defensive
catch for Prisma error code `P2002` (unique constraint failed) that
finds the existing row in the rare race-condition case where the
`upsert` itself fails. This is the only safe behavior for an
asynchronous, redeliverable event source.

### Schema management

The Prisma schema is the service's contract for its data model. It is
pushed via `npx prisma db push`:

- In CI, on every push / pull request, against an ephemeral
  `postgres:15` service container with `POSTGRES_DB=maestria_enrollment`.
- In local docker compose, by running the same command against the
  `maestria-infra` postgres host before bringing this service up.

There is no central `db-init` service in the polyrepo. Each service
owns its schema lifecycle.

## Local development

```bash
# 1. Start shared infra (postgres on :5432, plus rabbitmq, minio)
docker network create maestria_network
docker compose -f <maestria-infra>/docker-compose.yml up -d

# 2. Push the Prisma schema to maestria_enrollment
DATABASE_URL=postgresql://udemy_admin:udemy_password@localhost:5432/maestria_enrollment \
  npx prisma db push

# 3. Start the service
DATABASE_URL=postgresql://udemy_admin:udemy_password@localhost:5432/maestria_enrollment \
  RABBITMQ_URL=amqp://guest:guest@localhost:5672 \
  npm run start:dev
```

The service expects `enrollment.proto` at `contracts/enrollment.proto`
(default `PROTO_PATH=contracts`) or at whatever `PROTO_PATH` you set
in the environment. It also needs `catalog.proto` in the same
`contracts/` directory because the `CATALOG_SERVICE` gRPC client is
loaded from there.

## Build

```bash
npm run build
```

Produces `dist/main.js` ready to run with `node dist/main`. The
Prisma client is generated at build time inside the Docker image.

## Docker

```bash
docker compose up --build
```

The standalone image:

- Listens on `:50054` (gRPC) and connects to RabbitMQ on
  `amqp://guest:guest@rabbitmq:5672` (set via `RABBITMQ_URL`).
- Reads `DATABASE_URL` from the compose environment; the default DSN
  targets the `maestria_enrollment` database on the
  `maestria-infra` postgres host.
- Reads protos from `/app/protos/` (populated from `contracts/` at
  build time).
- Joins the external `maestria_network` from `maestria-infra`.

## CI

`.github/workflows/ci.yml` runs:

1. `npm ci` — install dependencies.
2. `npx prisma generate` — generate the Prisma client.
3. `npx prisma db push` — push the schema to an ephemeral
   `postgres:15` service container with
   `POSTGRES_DB=maestria_enrollment`. This is the polyrepo
   replacement for the monorepo's `db-init` central service.
4. `npm test` — `jest` unit tests + the structural `autonomy.test.js`
   and `contracts-sync.test.js` suites, with `DATABASE_URL` pointing
   at the ephemeral postgres.
5. `docker build` — standalone image build.
6. Boot smoke test — starts the image, opens a TCP socket on 50054,
   confirms the gRPC port is listening.

## Contract sync

`contracts/enrollment.proto`, `contracts/catalog.proto`, and
`contracts/index.ts` are byte-equal mirrors of the source files in
[maestria-grpc-contracts](https://github.com/test-microservicios/maestria-grpc-contracts).
`test/contracts-sync.test.js` enforces that locally.

## Repository layout

```
maestria-enrollment-service/
├── contracts/              # enrollment.proto + catalog.proto + index.ts
├── prisma/
│ └── schema.prisma         # owns the maestria_enrollment schema
├── src/                    # NestJS source
│ ├── main.ts               # hybrid: gRPC 50054 + RMQ sales_queue
│ ├── app.module.ts         # gRPC client -> CATALOG_SERVICE
│ ├── app.controller.ts     # gRPC + @EventPattern('course.purchased')
│ ├── app.controller.spec.ts
│ ├── app.service.ts
│ └── enrollment.service.ts # PrismaClient-backed business logic
├── test/                   # jest test suites (autonomy + contracts-sync)
├── Dockerfile              # standalone (no monorepo prefix paths)
├── docker-compose.yml      # joins external maestria_network
├── .github/workflows/ci.yml
└── README.md
```
