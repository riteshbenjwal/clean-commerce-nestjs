# Clean Commerce Backend

A NestJS e-commerce backend built with Clean Architecture, Domain-Driven Design, CQRS, domain events, and ports-and-adapters.

The project focuses on separating business rules from framework and infrastructure details. Controllers handle HTTP, application handlers execute use cases, domain models protect business invariants, and infrastructure adapters handle persistence or external integrations.

## Architecture

The codebase is organized around clear boundaries:

```txt
Presentation   HTTP controllers, request DTOs, response DTOs
Application    commands, queries, handlers, ports, use cases
Domain         aggregates, entities, value objects, domain events
Infrastructure database adapters, providers, logging, external integrations
```

The domain layer contains the business model and should not depend on databases, HTTP, queues, or third-party SDKs. Infrastructure details live outside the domain and are connected through ports.

### Design docs (with diagrams)

Full write-ups with Mermaid architecture and sequence diagrams (render on GitHub):

| Doc | Description |
|-----|-------------|
| [docs/README.md](./docs/README.md) | Docs index |
| [docs/architecture.md](./docs/architecture.md) | Layers, CQRS, ports, value objects, request lifecycle |
| [docs/modules/order.md](./docs/modules/order.md) | Order lifecycle, CustomerPort & ProductPort, events |
| [docs/modules/product.md](./docs/modules/product.md) | Catalog module |
| [docs/modules/customer.md](./docs/modules/customer.md) | Customers & notifications |

## Main patterns

### Clean Architecture

Business logic is kept independent from delivery mechanisms and infrastructure. HTTP controllers translate requests into commands or queries, while use-case handlers coordinate domain objects and ports.

### Domain-Driven Design

Important business concepts are represented with aggregates, entities, and value objects. Validation and invariants live close to the domain state instead of being scattered across controllers or generic services.

### CQRS

Reads and writes are separated through commands, queries, and handlers.

Commands represent operations that change state. Queries represent operations that read state. This keeps use cases small and makes it easier to optimize read and write flows separately as the application grows.

### Domain events

Aggregates can emit events when meaningful business actions happen. These events can be used to trigger side effects such as notifications, read-model updates, audit logs, or workflows across bounded contexts.

### Ports and adapters

Application code depends on interfaces/ports. Infrastructure adapters implement those ports for specific tools such as PostgreSQL, MongoDB, logging, or notification providers.

This allows infrastructure to change without forcing changes into the business logic.

## Tech stack

- NestJS
- TypeScript
- `@nestjs/cqrs`
- Drizzle ORM
- PostgreSQL
- MongoDB adapter support
- pnpm

## Setup

Install dependencies:

```bash
pnpm install
```

Create a `.env` file:

```env
POSTGRES_DATABASE_URL=postgresql://postgres:postgres@localhost:5432/clean_shop
MONGODB_URI=mongodb://localhost:27017
MONGODB_DB_NAME=clean_shop
```

Start the database:

```bash
docker compose up -d
```

Run migrations:

```bash
pnpm drizzle-kit migrate
```

Start the application:

```bash
pnpm start:dev
```

Default API URL:

```txt
http://localhost:3000
```

## Useful commands

Build the project:

```bash
pnpm build
```

Run tests:

```bash
pnpm test
```

Run e2e tests:

```bash
pnpm test:e2e
```

Format code:

```bash
pnpm format
```

Lint code:

```bash
pnpm lint
```

## API examples

HTTP request examples are available in:

```txt
api/product.http
api/customer.http
api/order.http
```

These files can be used with VS Code REST Client, Thunder Client, or similar tools.

## Logging

The application can use NestJS default logging or an optional file-rotating logger adapter.

When the file logger is enabled, logs are written to:

```txt
logs/
```

Supported environment options:

```env
LOG_DIR=logs
LOG_APP_FILE=app.log
LOG_ERROR_FILE=error.log
LOG_MAX_SIZE=10m
LOG_MAX_FILES=10
LOG_CONSOLE=true
LOG_LEVEL=log
```

## Project goal

The goal of this project is to build backend features in a way that can survive changing requirements. Instead of putting everything into one service layer, the project keeps responsibilities separated:

- domain models enforce business rules
- commands handle write use cases
- queries handle read use cases
- events represent important business moments
- ports protect the application from infrastructure changes
- adapters connect the application to databases and external systems

This structure makes the codebase easier to extend, test, and reason about as it grows.
