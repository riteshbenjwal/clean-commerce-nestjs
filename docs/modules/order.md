# Order Module

The Order module is the richest example in this codebase: it owns the order lifecycle, talks to Customer and Product through **ports**, persists via a repository port, and emits domain events for side effects (notifications).

## Folder map

```txt
src/order/
  presentation/
    order.controller.ts
    dtos/                 # PlaceOrderDto, ShipOrderDto, OrderResponseDto
  application/
    use-cases/            # place, confirm, ship, deliver, cancel
    queries/              # get-order, list-orders
    ports/                # OrderRepositoryPort, CustomerPort, ProductPort
    events/               # @EventsHandler for each domain event
    sagas/                # OrderFulfillmentSaga (stub / future payment flow)
  domain/
    entities/             # Order (aggregate), OrderItem
    value-objects/        # OrderId, OrderStatus, ShippingAddress
    events/               # OrderPlaced, Confirmed, Shipped, Delivered, Cancelled
  infrastructure/
    adapters/             # DrizzleOrderRepository, CustomerAdapter, ProductAdapter
  order.module.ts
```

```mermaid
flowchart TB
  subgraph Presentation
    OC["OrderController"]
  end

  subgraph Application
    PH["PlaceOrderHandler<br/>+ other command handlers"]
    QH["Get/List query handlers"]
    EH["Order* event handlers"]
    ORP["ORDER_REPOSITORY port"]
    CP["CUSTOMER port"]
    PP["PRODUCT port"]
  end

  subgraph Domain
    O["Order aggregate"]
    OI["OrderItem"]
    VOs["OrderId / OrderStatus / ShippingAddress"]
    DEs["Domain events"]
  end

  subgraph Infrastructure
    DRA["DrizzleOrderRepository"]
    CA["CustomerAdapter"]
    PA["ProductAdapter"]
  end

  OC --> PH
  OC --> QH
  PH --> O
  PH --> ORP
  PH --> CP
  PH --> PP
  O --> OI
  O --> VOs
  O --> DEs
  DEs --> EH
  ORP --> DRA
  CP --> CA
  PP --> PA
```

---

## Why CustomerPort and ProductPort exist

Order must not place an order for a missing customer or missing products. Those facts live in **other bounded contexts**.

Instead of importing Customer/Product *entities* into Order's domain, Order defines **narrow ports** that only ask what Order needs:

```ts
// application/ports/customer.port.ts
interface CustomerPort {
  exists(customerId: string): Promise<boolean>;
}

// application/ports/product.port.ts
interface ProductPort {
  exists(productId: string): Promise<boolean>;
}
```

Adapters bridge to the other modules' repository ports:

```mermaid
flowchart LR
  subgraph OrderModule
    Handler["PlaceOrderHandler"]
    CPort["CustomerPort"]
    PPort["ProductPort"]
    CAdapter["CustomerAdapter"]
    PAdapter["ProductAdapter"]
  end

  subgraph CustomerModule
    CR["CUSTOMER_REPOSITORY"]
  end

  subgraph ProductModule
    PR["PRODUCT_REPOSITORY"]
  end

  Handler --> CPort
  Handler --> PPort
  CPort --> CAdapter
  PPort --> PAdapter
  CAdapter -->|"findById"| CR
  PAdapter -->|"findById"| PR
```

Wiring in `order.module.ts`:

- `imports: [CustomerModule, ProductModule]` — so repository tokens are available
- `CUSTOMER` → `CustomerAdapter`
- `PRODUCT` → `ProductAdapter`
- `ORDER_REPOSITORY` → `DrizzleOrderRepository`

**Hexagonal idea:** Order's application layer depends on *abstractions*. Tomorrow `CustomerAdapter` could call an HTTP API or gRPC instead of the in-process repository — the handler stays the same.

---

## Place order: API → database → events

### Sequence

```mermaid
sequenceDiagram
  autonumber
  participant Client
  participant Ctrl as OrderController
  participant Bus as CommandBus
  participant H as PlaceOrderHandler
  participant Cust as CustomerPort → CustomerAdapter
  participant Prod as ProductPort → ProductAdapter
  participant Domain as Order.place()
  participant Repo as OrderRepositoryPort
  participant EH as OrderPlacedHandler
  participant Notify as NotificationPort

  Client->>Ctrl: POST /orders (PlaceOrderDto)
  Ctrl->>Bus: PlaceOrderCommand
  Bus->>H: execute(command)

  H->>Cust: exists(customerId)
  Cust-->>H: true / false
  alt customer missing
    H-->>Client: ApplicationException NOT_FOUND
  end

  loop each line item
    H->>Prod: exists(productId)
    Prod-->>H: true / false
  end

  H->>H: build OrderItem[] + ShippingAddress
  H->>Domain: Order.place(customerId, items, address)
  Note over Domain: status = pending<br/>apply(OrderPlacedEvent)
  H->>Repo: save(order)
  H->>Domain: commit()
  Domain->>EH: OrderPlacedEvent
  EH->>Notify: sendNotification(...)
  H-->>Ctrl: void
  Ctrl-->>Client: 201/200
```

### What happens inside the handler

1. **Validate customer** via `CustomerPort.exists`
2. **Validate each product** via `ProductPort.exists`
3. **Build domain objects** — `OrderItem.create(...)`, `Money.create(...)`, `ShippingAddress.create(...)`
4. **Create aggregate** — `Order.place(...)` enforces “at least one item” and sets status to `pending`
5. **Persist** through `OrderRepositoryPort`
6. **Publish events** with `order.commit()`

Domain never talks to Customer or Product modules. Cross-context checks stay in the application handler via ports.

---

## Domain model

### Order aggregate

`Order` is the aggregate root. Public factory/methods:

| Method | Effect | Event |
|--------|--------|-------|
| `Order.place(...)` | Create pending order | `OrderPlacedEvent` |
| `confirm()` | pending → confirmed | `OrderConfirmedEvent` |
| `ship(trackingNumber)` | confirmed → shipped | `OrderShippedEvent` |
| `deliver()` | shipped → delivered | `OrderDeliveredEvent` |
| `cancel(reason)` | pending/confirmed → cancelled | `OrderCancelledEvent` |

### OrderItem entity

Owned by `Order`. Holds snapshot data (`productId`, `productName`, `unitPrice`, `quantity`, optional `discount`). Quantity must be &gt; 0. Totals use shared `Money`.

### Value objects

| VO | Responsibility |
|----|----------------|
| `OrderId` | Typed UUID identity |
| `OrderStatus` | Allowed transitions only (see below) |
| `ShippingAddress` | Required fields; country = 2-letter ISO |

```mermaid
stateDiagram-v2
  [*] --> pending: place()
  pending --> confirmed: confirm()
  pending --> cancelled: cancel()
  confirmed --> shipped: ship()
  confirmed --> cancelled: cancel()
  shipped --> delivered: deliver()
  delivered --> [*]
  cancelled --> [*]
```

Invalid transitions throw `DomainException` (e.g. ship a pending order). That rule lives in `OrderStatus`, not in the controller.

---

## Lifecycle commands (HTTP map)

| HTTP | Command | Domain call |
|------|---------|-------------|
| `POST /orders` | `PlaceOrderCommand` | `Order.place` |
| `PATCH /orders/:id/confirm` | `ConfirmOrderCommand` | `order.confirm()` |
| `PATCH /orders/:id/ship` | `ShipOrderCommand` | `order.ship(tracking)` |
| `PATCH /orders/:id/deliver` | `DeliverOrderCommand` | `order.deliver()` |
| `PATCH /orders/:id/cancel` | `CancelOrderCommand` | `order.cancel(reason)` |
| `GET /orders` | `ListOrdersQuery` | repository read |
| `GET /orders/:id` | `GetOrderQuery` | repository read |

Typical mutation handler pattern (`ConfirmOrderHandler` and siblings):

```mermaid
flowchart LR
  A["findById"] --> B["mergeObjectContext"]
  B --> C["domain method"]
  C --> D["repository.save"]
  D --> E["commit events"]
```

---

## Domain events & handlers

```mermaid
flowchart TB
  subgraph DomainEvents
    OP["OrderPlacedEvent"]
    OC["OrderConfirmedEvent"]
    OS["OrderShippedEvent"]
    OD["OrderDeliveredEvent"]
    OCa["OrderCancelledEvent"]
  end

  subgraph Handlers["application/events"]
    H1["OrderPlacedHandler"]
    H2["OrderConfirmedHandler"]
    H3["OrderShippedHandler"]
    H4["OrderDeliveredHandler"]
    H5["OrderCancelledHandler"]
  end

  OP --> H1
  OC --> H2
  OS --> H3
  OD --> H4
  OCa --> H5
  H1 --> N["NotificationPort<br/>(from CustomerModule)"]
  H2 --> N
  H3 --> N
  H4 --> N
  H5 --> N
```

Example: `OrderPlacedHandler` injects `NOTIFICATION_SERVICE` and emails the customer. Events keep the place-order use case focused on creating the order; notifications are a reaction.

---

## Saga (future)

`OrderFulfillmentSaga` is currently commented out. The intended pattern:

```mermaid
sequenceDiagram
  participant Payment as PaymentCompletedEvent
  participant Saga as OrderFulfillmentSaga
  participant Bus as CommandBus
  participant Confirm as ConfirmOrderHandler

  Payment->>Saga: ofType(PaymentCompletedEvent)
  Saga->>Bus: ConfirmOrderCommand(orderId)
  Bus->>Confirm: execute → order.confirm()
```

Sagas listen to events and emit **commands** — useful for multi-step workflows across modules (payment → auto-confirm).

---

## Ports summary (Order)

| Port token | Interface | Adapter | Talks to |
|------------|-----------|---------|----------|
| `ORDER_REPOSITORY` | `OrderRepositoryPort` | `DrizzleOrderRepository` | Postgres `orders` schema |
| `CUSTOMER` | `CustomerPort` | `CustomerAdapter` | `CUSTOMER_REPOSITORY` |
| `PRODUCT` | `ProductPort` | `ProductAdapter` | `PRODUCT_REPOSITORY` |

There is also a `MongoOrderRepository` adapter in the tree for parity with other modules; the Nest module currently binds Drizzle.

---

## How the three modules collaborate on place-order

```mermaid
flowchart TB
  Client["Client POST /orders"]

  subgraph OrderBC["Order bounded context"]
    Ctrl["OrderController"]
    Cmd["PlaceOrderCommand"]
    H["PlaceOrderHandler"]
    OrderDom["Order + OrderItem + VOs"]
    ORepo["OrderRepositoryPort"]
  end

  subgraph Bridges["Anti-corruption adapters"]
    CA["CustomerAdapter"]
    PA["ProductAdapter"]
  end

  subgraph CustomerBC["Customer BC"]
    CRepo["CustomerRepositoryPort"]
  end

  subgraph ProductBC["Product BC"]
    PRepo["ProductRepositoryPort"]
  end

  Client --> Ctrl --> Cmd --> H
  H -->|"exists?"| CA --> CRepo
  H -->|"exists?"| PA --> PRepo
  H --> OrderDom
  H --> ORepo
```

Mental model:

1. **Order owns** order lifecycle and invariants.
2. **Customer / Product own** their data.
3. **Adapters** translate Order’s simple questions into Customer/Product repository calls.
4. Order domain stays free of Customer/Product types.

---

## Related docs

- [Architecture overview](../architecture.md)
- [Product module](./product.md)
- [Customer module](./customer.md)
