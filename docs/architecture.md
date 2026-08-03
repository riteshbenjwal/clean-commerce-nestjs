# Architecture Overview

This project is a NestJS e-commerce backend organized with **Clean Architecture**, **Domain-Driven Design (DDD)**, **CQRS**, and **ports & adapters**.

## High-level system

```mermaid
flowchart TB
  subgraph App["AppModule"]
    CQRS["CqrsModule"]
    Product["ProductModule"]
    Customer["CustomerModule"]
    Order["OrderModule"]
  end

  subgraph Infra["Shared infrastructure"]
    PG["PostgreSQL + Drizzle"]
    Mongo["MongoDB"]
    Filters["Exception filters"]
    Logging["Logging adapters"]
  end

  Client["API Client"] --> Product
  Client --> Customer
  Client --> Order
  Order --> Customer
  Order --> Product
  Product --> PG
  Customer --> PG
  Order --> PG
  Product -.-> Mongo
  Customer -.-> Mongo
```

`OrderModule` imports `CustomerModule` and `ProductModule` so it can validate that a customer and products exist before placing an order — without coupling Order's *domain* to those other domains.

---

## The four layers (every module)

Each bounded context (`product`, `customers`, `order`) follows the same folder layout:

```txt
src/<module>/
  presentation/     # Controllers, request/response DTOs
  application/      # Commands, queries, handlers, ports, sagas, event handlers
  domain/           # Entities, aggregates, value objects, domain events
  infrastructure/   # Adapters that implement ports (DB, email, cross-module bridges)
```

```mermaid
flowchart TB
  subgraph Presentation
    C["Controller"]
    DTO["DTOs"]
  end

  subgraph Application
    Cmd["Command / Query"]
    H["Handler"]
    Port["Port interface"]
    EH["Event handler"]
  end

  subgraph Domain
    Agg["Aggregate / Entity"]
    VO["Value objects"]
    Ev["Domain events"]
  end

  subgraph Infrastructure
    Adapter["Adapter"]
    DB["Database / external service"]
  end

  C -->|"maps DTO → Command/Query"| Cmd
  Cmd --> H
  H -->|"uses"| Agg
  H -->|"depends on"| Port
  Agg -->|"emits"| Ev
  Ev --> EH
  Port -.->|"implemented by"| Adapter
  Adapter --> DB
```

| Layer | Depends on | Must not depend on |
|-------|------------|--------------------|
| Domain | Shared domain primitives only | Nest, HTTP, ORM, other modules' infra |
| Application | Domain + ports | Concrete DB drivers / Nest controllers |
| Infrastructure | Application ports + Domain | — (outermost layer) |
| Presentation | Application (via CommandBus/QueryBus) | Domain persistence details |

---

## CQRS: commands vs queries

Writes and reads travel different paths through `@nestjs/cqrs`.

```mermaid
sequenceDiagram
  participant Client
  participant Controller
  participant CommandBus
  participant QueryBus
  participant Handler
  participant Repo as Repository Port

  Note over Client,Repo: Write path
  Client->>Controller: POST /orders
  Controller->>CommandBus: PlaceOrderCommand
  CommandBus->>Handler: PlaceOrderHandler.execute()
  Handler->>Repo: save(order)

  Note over Client,Repo: Read path
  Client->>Controller: GET /orders/:id
  Controller->>QueryBus: GetOrderQuery
  QueryBus->>Handler: GetOrderHandler.execute()
  Handler->>Repo: findById(id)
  Handler-->>Controller: Order aggregate
  Controller-->>Client: OrderResponseDto
```

- **Command** — intent to change state (`PlaceOrderCommand`, `CreateProductCommand`).
- **Query** — intent to read state (`GetOrderQuery`, `ListProductsQuery`).
- **Handler** — one class per command/query; orchestrates domain + ports.
- Controllers stay thin: validate/shape input, dispatch, map response DTOs.

---

## Ports & adapters

A **port** is an interface the application owns. An **adapter** is an infrastructure class that implements it.

```mermaid
flowchart LR
  Handler["Use-case handler"] -->|"@Inject(TOKEN)"| Port["Port interface"]
  Port -->|"bound in Nest module"| AdapterA["Drizzle adapter"]
  Port -->|"or"| AdapterB["Mongo adapter"]
  AdapterA --> Postgres[(PostgreSQL)]
  AdapterB --> MongoDB[(MongoDB)]
```

Examples in this codebase:

| Token / Port | Adapter(s) | Purpose |
|--------------|------------|---------|
| `PRODUCT_REPOSITORY` | `DrizzleProductRepository` / `MongoProductRepository` | Persist products |
| `CUSTOMER_REPOSITORY` | `DrizzleCustomerRepository` / `MongoCustomerRepository` | Persist customers |
| `ORDER_REPOSITORY` | `DrizzleOrderRepository` | Persist orders |
| `NOTIFICATION_SERVICE` | `NodemailerEmailAdapter` | Send emails |
| `CUSTOMER` (Order) | `CustomerAdapter` | Ask Customer BC “does this id exist?” |
| `PRODUCT` (Order) | `ProductAdapter` | Ask Product BC “does this id exist?” |

Swapping Postgres for Mongo (where supported) is a Nest provider change — handlers keep calling the same port.

---

## Domain building blocks

### Aggregates & entities

- **Aggregate root** (e.g. `Order`, `Customer`, `Product`) extends shared `AggregateRoot` (backed by Nest CQRS). It owns consistency rules and applies domain events.
- **Entity** (e.g. `OrderItem`) has identity but is owned by an aggregate; it is not loaded/saved on its own.

### Value objects (`value-objects` / `value_objects`)

Value objects are immutable, validated types with **no identity** — equality is by value.

```mermaid
flowchart TB
  subgraph Shared["shared/domain/value-objecs"]
    Money["Money"]
    UniqueId["UniqueId"]
  end

  subgraph OrderVOs["order/.../value-objects"]
    OrderId["OrderId"]
    OrderStatus["OrderStatus"]
    ShippingAddress["ShippingAddress"]
  end

  subgraph ProductVOs["product/.../value_objects"]
    ProductId["ProductId"]
    Sku["Sku"]
  end

  subgraph CustomerVOs["customers/.../value-objects"]
    CustomerId["CustomerId"]
    Email["Email"]
  end

  Order["Order aggregate"] --> OrderVOs
  Order --> Money
  Product["Product aggregate"] --> ProductVOs
  Product --> Money
  Customer["Customer aggregate"] --> CustomerVOs
```

Why use them?

- Invalid states are rejected at construction (`Email.create`, `ShippingAddress.create`, `OrderStatus.confirm()`).
- Business rules live next to the data (`OrderStatus` transition table).
- Handlers and controllers pass primitives in; domain wraps them into VOs.

### Domain events

When something meaningful happens, the aggregate calls `apply(new SomeEvent(...))`. After persistence, `commit()` publishes events to registered `@EventsHandler`s.

Typical pattern inside a command handler:

1. Load or create aggregate
2. `eventPublisher.mergeObjectContext(aggregate)`
3. Call domain method (`place`, `confirm`, …)
4. `repository.save(...)`
5. `aggregate.commit()` → event handlers run

---

## End-to-end request (generic)

```mermaid
sequenceDiagram
  autonumber
  participant HTTP as HTTP Client
  participant Ctrl as Controller
  participant Bus as CommandBus
  participant H as Command Handler
  participant Domain as Aggregate
  participant Port as Port
  participant Adapter as Adapter
  participant DB as Database
  participant EH as Event Handler

  HTTP->>Ctrl: Request + DTO
  Ctrl->>Bus: new XxxCommand(...)
  Bus->>H: execute(command)
  H->>Port: validate / load / save
  Port->>Adapter: implementation
  Adapter->>DB: SQL / driver call
  H->>Domain: business method
  Domain-->>H: events queued via apply()
  H->>Port: save(aggregate)
  H->>Domain: commit()
  Domain->>EH: publish domain events
  EH-->>EH: side effects (email, etc.)
  H-->>Ctrl: result / void
  Ctrl-->>HTTP: HTTP response
```

---

## Shared kernel

Under `src/shared/`:

| Area | Role |
|------|------|
| `domain/aggregate-root.ts`, `entity.ts` | Base types for aggregates/entities |
| `domain/value-objecs/` | Cross-module VOs (`Money`, `UniqueId`) |
| `domain/exceptions/` | `DomainException`, `ApplicationException` |
| `infrastructure/database/postgres` | Drizzle module + schemas |
| `infrastructure/database/mongodb` | Mongo module |
| `infrastructure/filters` | Map domain/application exceptions → HTTP |
| `infrastructure/logging` | Optional file-rotating logger |

---

## Dependency rule (important)

```mermaid
flowchart TB
  Presentation["Presentation (HTTP)"]
  Infrastructure["Infrastructure (adapters)"]
  Application["Application (use cases + ports)"]
  Domain["Domain (entities, VOs, events)"]

  Presentation --> Application
  Infrastructure --> Application
  Application --> Domain
```

Dependencies point **inward**. Outer layers may use inner layers; the domain never reaches outward.

In code terms:

- `domain/` must not import from `infrastructure/` or `presentation/`.
- `application/` may import `domain/` and define ports; it must not import concrete adapters.
- Nest modules wire tokens → adapter classes in `*.module.ts`.

---

## Next reading

- **[Order module](./modules/order.md)** — richest example: cross-module ports, lifecycle, events
- **[Product module](./modules/product.md)**
- **[Customer module](./modules/customer.md)**
