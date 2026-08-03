# Architecture Overview

This project is a NestJS e-commerce backend organized with **Clean Architecture**, **Domain-Driven Design (DDD)**, **CQRS**, and **ports & adapters**.

The goal of this doc is to explain **how those ideas show up in this repo**, not only in theory — so you can follow a request from HTTP to database to events, and know how to extend the same patterns later (new modules, new databases, new payment providers, workflows).

## High-level system

```mermaid
flowchart TB
  subgraph App["AppModule"]
    CQRS["CqrsModule.forRoot()"]
    Product["ProductModule"]
    Customer["CustomerModule"]
    Order["OrderModule"]
    Payment["PaymentModule"]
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
  Client --> Payment
  Order --> Customer
  Order --> Product
  Payment --> Order
  Order -.->|"saga: PaymentCompleted → ConfirmOrder"| Payment
  Product --> PG
  Customer --> PG
  Order --> PG
  Payment --> PG
  Product -.-> Mongo
  Customer -.-> Mongo
```

| Module | Owns | Depends on (via ports / imports) |
|--------|------|----------------------------------|
| **Product** | Catalog, SKU, price, stock | DB adapters |
| **Customer** | Registration, email identity, notifications | DB + email adapters |
| **Order** | Order lifecycle, shipping, status | Customer + Product ports; listens to Payment via saga |
| **Payment** | Checkout, payment status, gateway | Order pricing port + Stripe gateway |

Modules collaborate through **narrow ports** and **domain events**, not by importing each other’s entities into domain code.

---

## The four layers (every module)

Each bounded context (`product`, `customers`, `order`, `payment`) follows the same folder layout:

```txt
src/<module>/
  presentation/     # Controllers, request/response DTOs
  application/      # Commands, queries, handlers, ports, sagas, event handlers
  domain/           # Entities, aggregates, value objects, domain events
  infrastructure/   # Adapters that implement ports (DB, email, Stripe, bridges)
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
    EH["Event handler / Saga"]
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
| Domain | Shared domain primitives only | Nest HTTP, ORM drivers, Stripe SDK, other modules’ infra |
| Application | Domain + **ports** | Concrete adapters (Drizzle, Nodemailer, Stripe class) |
| Infrastructure | Application ports + Domain | — (outermost; implements ports) |
| Presentation | Application via CommandBus / QueryBus | Persistence details, domain internals |

**Rule of thumb:** Domain never imports Nest controllers, Drizzle, Mongo, or HTTP. Application depends on *ports*. Infrastructure *implements* those ports. Presentation only translates HTTP ↔ commands/queries.

---

## CQRS — explained for this codebase

### What problem it solves

Without CQRS, a single “service” often mixes:

- changing state (place order, take payment)
- reading state (list products)
- side effects (send email)

That grows into fat services that are hard to test and hard to change.

**CQRS** (Command Query Responsibility Segregation) splits **writes** and **reads** into different paths:

| | Command (write) | Query (read) |
|---|-----------------|--------------|
| Intent | “Do something that changes state” | “Ask for data” |
| Nest type | `XxxCommand` + `@CommandHandler` | `XxxQuery` + `@QueryHandler` |
| Bus | `CommandBus.execute(...)` | `QueryBus.execute(...)` |
| Typical result | `void` or small ack (`{ paymentId, checkoutUrl }`) | Domain data → response DTO |
| May emit events? | Yes (`apply` + `commit`) | No |

In Nest, `@nestjs/cqrs` wires this: `CqrsModule.forRoot()` in `AppModule`, then each handler is listed in its feature module’s `providers`.

### Write path (command)

```mermaid
sequenceDiagram
  participant Client
  participant Controller
  participant CommandBus
  participant Handler
  participant Domain as Aggregate
  participant Port as Repository / other ports
  participant EH as Event handlers / Saga

  Client->>Controller: POST /orders
  Controller->>CommandBus: PlaceOrderCommand
  CommandBus->>Handler: execute(command)
  Handler->>Port: exists? / load / save
  Handler->>Domain: place() / confirm() / …
  Note over Domain: apply(DomainEvent) queues event
  Handler->>Port: save(aggregate)
  Handler->>Domain: commit()
  Domain->>EH: publish events
```

**Canonical steps inside a command handler** (Order confirm, Payment confirm, Customer register, …):

1. Validate / load via ports (`findById`, `exists`, pricing, …).
2. `eventPublisher.mergeObjectContext(aggregate)` so Nest tracks domain events on this instance.
3. Call a **domain method** (`order.confirm()`, `payment.complete(...)`) — business rules live here.
4. `repository.save(...)`.
5. `aggregate.commit()` — publishes queued events to `@EventsHandler`s and `@Saga`s.

Controllers stay thin: validate DTO shape → `commandBus.execute(new XxxCommand(...))` → map HTTP status / body.

### Read path (query)

```mermaid
sequenceDiagram
  participant Client
  participant Controller
  participant QueryBus
  participant Handler
  participant Repo as Repository Port

  Client->>Controller: GET /orders/:id
  Controller->>QueryBus: GetOrderQuery
  QueryBus->>Handler: execute(query)
  Handler->>Repo: findById(id)
  Handler-->>Controller: Order aggregate (or null)
  Controller-->>Client: OrderResponseDto.fromDomain(...)
```

Queries should not mutate aggregates or call `commit()`. Today Product, Customer, and Order have queries; **Payment does not yet** — adding `GetPaymentQuery` would follow this same path.

### Commands vs domain events vs sagas (easy mental model)

Think of three different “messages”:

```mermaid
flowchart TB
  subgraph UserIntent["User / system intent"]
    Cmd["Command<br/>PlaceOrder, CreatePayment, ConfirmOrder"]
  end

  subgraph Fact["Something that already happened"]
    Ev["Domain event<br/>OrderPlaced, PaymentCompleted"]
  end

  subgraph Reaction["Automated next step"]
    Saga["Saga<br/>event → new command"]
    EH["Event handler<br/>event → side effect (email)"]
  end

  Cmd -->|"handler runs domain"| Ev
  Ev --> EH
  Ev --> Saga
  Saga -->|"dispatches"| Cmd
```

| Mechanism | Means | Example in this repo |
|-----------|--------|----------------------|
| **Command** | Please do X | `CreatePaymentCommand`, `ConfirmOrderCommand` |
| **Domain event** | X happened | `PaymentCompletedEvent`, `OrderPlacedEvent` |
| **`@EventsHandler`** | React with a **side effect** (usually not changing another aggregate’s core flow) | Email on `OrderPlacedEvent` |
| **`@Saga`** | React by issuing a **new command** (workflow) | `PaymentCompletedEvent` → `ConfirmOrderCommand` |

**Why sagas matter:** Payment must not call Order’s domain methods directly. It publishes `PaymentCompletedEvent`. Order’s `OrderFulfillmentSaga` maps that to `ConfirmOrderCommand`. Each bounded context stays in charge of its own aggregate.

### Handler registration pattern

Each module exports arrays and spreads them into `providers`:

```ts
// application/use-cases/index.ts
export const CommandHandlers = [CreatePaymentHandler, ConfirmPaymentHandler];

// *.module.ts
providers: [
  ...CommandHandlers,
  ...QueryHandlers,
  ...EventHandlers,
  OrderFulfillmentSaga,
  { provide: SOME_PORT, useClass: SomeAdapter },
],
```

Nest CQRS discovers `@CommandHandler` / `@QueryHandler` / `@EventsHandler` / `@Saga` from those providers.

### Where CQRS helps later

| Future need | How CQRS helps |
|-------------|----------------|
| Heavier reads (search, dashboards) | Add dedicated query handlers / read models without bloating write handlers |
| Async workflows | Sagas: event → command chains (refund → restock → notify) |
| Multiple writers | One command handler per use case keeps invariants clear |
| Testing | Unit-test handlers with fake ports; unit-test domain without Nest |

You do **not** need separate databases for CQRS. This project uses the same Postgres for reads and writes today; the *code* paths are segregated. Splitting read DB later is optional.

---

## Ports & adapters — explained for this codebase

### What problem it solves

Application handlers need “save a payment”, “send email”, “create Stripe session”, “does this customer exist?”.

If handlers imported `Stripe`, `drizzle`, or `Nodemailer` directly:

- swapping Stripe for PayPal would edit use-case code
- unit tests would need real Stripe / DB
- domain/application would know infrastructure details

A **port** is an interface the **application owns** (“what I need”).  
An **adapter** is infrastructure that **implements** that interface (“how it’s done”).

```mermaid
flowchart LR
  Handler["Use-case handler"] -->|"@Inject(TOKEN)"| Port["Port interface"]
  Port -->|"bound in Nest module"| AdapterA["Drizzle / Stripe / …"]
  Port -->|"or"| AdapterB["Mongo / Fake / PayPal"]
  AdapterA --> ExtA[(External system A)]
  AdapterB --> ExtB[(External system B)]
```

### How it looks in code (3 steps)

**1. Define the port** (token + interface):

```ts
export const PAYMENT_GATEWAY = Symbol('PAYMENT_GATEWAY');

export interface PaymentGatewayPort {
  createCheckoutSession(...): Promise<CreateCheckoutSessionResult>;
  constructWebhookEvent(payload: Buffer, signature: string): any;
}
```

**2. Implement an adapter:**

```ts
@Injectable()
export class StripePaymentAdapter implements PaymentGatewayPort {
  // Stripe SDK lives only here
}
```

**3. Bind in the Nest module; inject in the handler:**

```ts
// payment.module.ts
{ provide: PAYMENT_GATEWAY, useClass: StripePaymentAdapter }

// handler
constructor(@Inject(PAYMENT_GATEWAY) private readonly gateway: PaymentGatewayPort) {}
```

Handlers only see the interface. Changing Stripe → another provider is a **provider change**, not a rewrite of `CreatePaymentHandler`.

### Kinds of ports in this repo

| Kind | Example | Purpose |
|------|---------|---------|
| **Persistence** | `ORDER_REPOSITORY`, `PAYMENT_REPOSITORY` | Load/save aggregates |
| **External service** | `PAYMENT_GATEWAY`, `NOTIFICATION_SERVICE` | Stripe, email |
| **Cross-module (ACL)** | Order’s `CUSTOMER` / `PRODUCT`, Payment’s `ORDER_PRICING` | Ask another BC only what you need |

Cross-module ports are an **anti-corruption layer**: Order asks `exists(customerId)`, not “give me the whole Customer entity”. Payment asks `getOrderPricing(orderId)`, not “import Order into Payment domain”.

```mermaid
flowchart TB
  subgraph OrderModule
    PH["PlaceOrderHandler"]
    CPort["CustomerPort.exists"]
    CA["CustomerAdapter"]
  end

  subgraph CustomerModule
    CR["CUSTOMER_REPOSITORY"]
  end

  PH --> CPort --> CA -->|"findById"| CR
```

Tomorrow `CustomerAdapter` could call an HTTP API or another service — the handler stays the same.

### Full port registry

| Token | Interface | Adapter(s) | Module |
|-------|-----------|------------|--------|
| `PRODUCT_REPOSITORY` | `ProductRepository` | Drizzle / Mongo via `DATABASE` | Product (exported) |
| `CUSTOMER_REPOSITORY` | `CustomerRepositoryPort` | Drizzle / Mongo via `DATABASE` | Customer (exported) |
| `NOTIFICATION_SERVICE` | `NotificationPort` | Nodemailer (console stub exists) | Customer (exported) |
| `ORDER_REPOSITORY` | `OrderRepositoryPort` | Drizzle (`MongoOrderRepository` exists, unbound) | Order (exported) |
| `CUSTOMER` | `CustomerPort` | `CustomerAdapter` | Order |
| `PRODUCT` | `ProductPort` | `ProductAdapter` | Order |
| `PAYMENT_REPOSITORY` | `PaymentRepository` | Drizzle | Payment |
| `PAYMENT_GATEWAY` | `PaymentGatewayPort` | Stripe | Payment |
| `ORDER_PRICING` | `OrderPricingPort` | `OrderPricingAdapter` | Payment |
| `DRIZZLE` / `MONGO_DB` | DB clients | providers | Shared global modules |

### Dual database switching (Product / Customer)

```ts
{
  provide: PRODUCT_REPOSITORY,
  useFactory: (config, mongo, drizzle) =>
    config.get('DATABASE') === 'mongodb' ? mongo : drizzle,
  inject: [ConfigService, MongoProductRepository, DrizzleProductRepository],
}
```

Same port, different adapter. Order and Payment currently bind Drizzle only; you can add the same factory later.

### How to add a new capability with this pattern

Example: “Support PayPal checkout”.

1. Keep `PaymentGatewayPort` as the contract (extend methods if needed, e.g. `refund`).
2. Add `PaypalPaymentAdapter implements PaymentGatewayPort`.
3. In `payment.module.ts`, change `useClass` (or select by `PAYMENT_PROVIDER` env).
4. Handlers and domain stay untouched.

Example: “New Inventory module”.

1. Create `src/inventory/` with the same four layers.
2. Define ports (`INVENTORY_REPOSITORY`, maybe `STOCK` port for Order).
3. Order’s place-order handler injects `STOCK.reserve(...)` instead of embedding stock SQL.
4. Optionally add a saga: `PaymentCompleted` → `CommitReservationCommand`.

---

## Domain building blocks

### Aggregates & entities

- **Aggregate root** (e.g. `Order`, `Customer`, `Product`, `Payment`) extends Nest CQRS `AggregateRoot` (via shared wrapper or directly). It owns consistency rules and applies domain events.
- **Entity** (e.g. `OrderItem`) has identity but is owned by an aggregate; it is not loaded/saved alone.

### Value objects

Value objects are immutable, validated types with **no identity** — equality is by value.

```mermaid
flowchart TB
  subgraph Shared["shared/domain/value-objects"]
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

  subgraph PaymentVOs["payment/.../value-objects"]
    PaymentId["PaymentId"]
    PaymentStatus["PaymentStatus"]
  end

  Order["Order"] --> OrderVOs
  Order --> Money
  Product["Product"] --> ProductVOs
  Product --> Money
  Customer["Customer"] --> CustomerVOs
  Payment["Payment"] --> PaymentVOs
  Payment --> Money
```

Why use them?

- Invalid states are rejected at construction (`Email.create`, `ShippingAddress.create`, `PaymentStatus.transitionToSucceeded()`).
- Business rules live next to the data (`OrderStatus` / `PaymentStatus` transition tables).
- Handlers pass primitives in; domain wraps them into VOs.

### Domain events

When something meaningful happens, the aggregate calls `apply(new SomeEvent(...))`. After persistence, `commit()` publishes to `@EventsHandler`s and `@Saga`s.

| Event | Applied in | Consumed by |
|-------|------------|-------------|
| `CustomerRegisteredEvent` | `Customer.register` | Welcome-style handlers |
| `OrderPlaced/Confirmed/Shipped/Delivered/Cancelled` | Order methods | Notification emails |
| `PaymentCompletedEvent` | `Payment.complete` | **OrderFulfillmentSaga** → confirm order |

---

## End-to-end request (generic write)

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
  participant EH as Event Handler / Saga

  HTTP->>Ctrl: Request + DTO
  Ctrl->>Bus: new XxxCommand(...)
  Bus->>H: execute(command)
  H->>Port: validate / load / save
  Port->>Adapter: implementation
  Adapter->>DB: SQL / HTTP / SDK
  H->>Domain: business method
  Domain-->>H: events queued via apply()
  H->>Port: save(aggregate)
  H->>Domain: commit()
  Domain->>EH: publish domain events
  EH-->>EH: email, or map to next command
  H-->>Ctrl: result / void
  Ctrl-->>HTTP: HTTP response
```

### Full shop happy path

```mermaid
sequenceDiagram
  participant C as Client
  participant Cust as Customer API
  participant Prod as Product API
  participant Ord as Order API
  participant Pay as Payment API
  participant Stripe as Stripe
  participant Saga as OrderFulfillmentSaga

  C->>Cust: POST /customers
  C->>Prod: POST /products
  C->>Ord: POST /orders (pending)
  C->>Pay: POST /payments
  Pay-->>C: checkoutUrl
  C->>Stripe: pay on Checkout
  Stripe->>Pay: webhook checkout.session.completed
  Pay-->>Pay: PaymentCompletedEvent
  Pay->>Saga: event
  Saga->>Ord: ConfirmOrderCommand (confirmed)
  C->>Ord: PATCH .../ship → .../deliver
```

---

## Shared kernel

Under `src/shared/`:

| Area | Role |
|------|------|
| `domain/aggregate-root.ts`, `entity.ts` | Base types for aggregates/entities |
| `domain/value-objects/` | Cross-module VOs (`Money`, `UniqueId`) |
| `domain/exceptions/` | `DomainException`, `ApplicationException` |
| `infrastructure/database/postgres` | Drizzle module + schemas (`customers`, `products`, `orders`, `payments`) |
| `infrastructure/database/mongodb` | Mongo module |
| `infrastructure/filters` | Map domain/application exceptions → HTTP |
| `infrastructure/logging` | Optional file-rotating logger |

Money is stored as **integer cents** in Postgres and mapped via `Money.toCents()` / major units in the domain.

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

## Future scope — using these patterns as the app grows

| Direction | Pattern to reuse | Starting point in this repo |
|-----------|------------------|-----------------------------|
| New bounded context (Inventory, Shipping carrier) | Same 4-layer module + ports | Copy Payment/Order layout |
| Second payment provider | New `PaymentGatewayPort` adapter + DI bind | `StripePaymentAdapter` |
| Swap email provider | New `NotificationPort` adapter | `NodemailerEmailAdapter` / console |
| Mongo for Order/Payment | `useFactory` like Product | Dual repos already on Product/Customer |
| Auto workflows | `@Saga` event → command | `OrderFulfillmentSaga` |
| Payment reads / admin UI | Queries + QueryHandlers | Order/Product query folders |
| Refunds / cancellations cascade | Commands + events + saga | Payment confirm + order cancel |
| Outbox / message bus | Adapter behind an `EventBus` port | Today: in-process Nest EventBus |
| API gateway / microservices split | Keep ports; adapters become HTTP/gRPC clients | Cross-module adapters already ACL-shaped |

What you should **not** do when extending:

- Import another module’s entity into your domain to “just read a field”.
- Put Stripe/Drizzle calls inside aggregates.
- Confirm orders from inside Payment handlers — use events/sagas instead.

---

## Next reading

- **[Payment module](./modules/payment.md)** — gateway port, webhook, saga handoff
- **[Order module](./modules/order.md)** — richest lifecycle + Customer/Product ports + saga
- **[Product module](./modules/product.md)** — dual DB repository switching
- **[Customer module](./modules/customer.md)** — registration + shared notifications
