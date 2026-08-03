# Payment Module

The Payment module owns checkout and payment confirmation. It charges an order through a **payment gateway port** (Stripe today), persists payment state via a **repository port**, reads order totals through an **order-pricing port**, and publishes `PaymentCompletedEvent` so Order’s saga can auto-confirm the order.

This is the best example of **external-system ports** (Stripe) and **cross-module workflow via saga** (payment → confirm order).

## Folder map

```txt
src/payment/
  presentation/
    payment.controller.ts
    dtos/create-payment.dto.ts
  application/
    use-cases/            # create-payment, confirm-payment
    ports/                # PaymentRepository, OrderPricingPort
  domain/
    entities/             # Payment (aggregate)
    value-objects/        # PaymentId, PaymentStatus
    events/               # PaymentCompletedEvent
  infrastructure/
    adapters/             # Drizzle repo, Stripe gateway, OrderPricingAdapter
  ports/
    payment-gateway.port.ts   # gateway port (token + interface)
  payment.module.ts
```

```mermaid
flowchart TB
  subgraph Presentation
    PC["PaymentController"]
  end

  subgraph Application
    CH["CreatePaymentHandler"]
    ConfH["ConfirmPaymentHandler"]
    RepoPort["PAYMENT_REPOSITORY"]
    PricePort["ORDER_PRICING"]
    GwPort["PAYMENT_GATEWAY"]
  end

  subgraph Domain
    Pay["Payment aggregate"]
    Status["PaymentStatus"]
    Ev["PaymentCompletedEvent"]
  end

  subgraph Infrastructure
    Drizzle["DrizzlePaymentRepository"]
    Stripe["StripePaymentAdapter"]
    Pricing["OrderPricingAdapter"]
  end

  subgraph OrderBC["Order module"]
    Saga["OrderFulfillmentSaga"]
    Confirm["ConfirmOrderCommand"]
  end

  PC --> CH
  PC --> ConfH
  CH --> Pay
  CH --> RepoPort
  CH --> PricePort
  CH --> GwPort
  ConfH --> Pay
  ConfH --> RepoPort
  Pay --> Status
  Pay --> Ev
  Ev --> Saga --> Confirm
  RepoPort --> Drizzle
  PricePort --> Pricing
  GwPort --> Stripe
```

`PaymentModule` imports `OrderModule` (needs exported `ORDER_REPOSITORY` for pricing). It does **not** import Order’s domain entities into Payment’s domain — pricing goes through a narrow port.

---

## HTTP surface

| Method | Path | What happens |
|--------|------|----------------|
| `POST` | `/payments` | Create (or reuse unpaid) payment + Stripe Checkout session → `{ paymentId, checkoutUrl }` |
| `POST` | `/payments/webhook` | Stripe webhook → verify signature → `ConfirmPaymentCommand` |

There are **no payment queries yet** (no `GET /payments`). That is a natural extension: add `queries/` + query handlers the same way Order/Product do.

---

## Why three ports?

| Port token | Question it answers | Why not call the concrete thing? |
|------------|---------------------|----------------------------------|
| `PAYMENT_REPOSITORY` | Save / load `Payment` | Swap Drizzle ↔ Mongo without touching handlers |
| `ORDER_PRICING` | “What is this order’s total and line items?” | Payment must not own Order’s aggregate or schema |
| `PAYMENT_GATEWAY` | Create checkout + verify webhooks | Swap Stripe ↔ PayPal / fake gateway in tests |

```mermaid
flowchart LR
  Handler["CreatePaymentHandler"]

  Handler -->|"getOrderPricing"| OP["ORDER_PRICING"]
  Handler -->|"createCheckoutSession"| GW["PAYMENT_GATEWAY"]
  Handler -->|"save / find"| PR["PAYMENT_REPOSITORY"]

  OP --> OPA["OrderPricingAdapter"]
  GW --> SPA["StripePaymentAdapter"]
  PR --> DPR["DrizzlePaymentRepository"]

  OPA -->|"ORDER_REPOSITORY"| Orders[(orders)]
  SPA --> StripeAPI["Stripe API"]
  DPR --> PG[(payments table)]
```

### Order pricing (anti-corruption)

```ts
interface OrderPricingPort {
  getOrderPricing(orderId: string): Promise<OrderPricing | null>;
}
```

`OrderPricingAdapter` loads the order through `ORDER_REPOSITORY` and maps it to `{ total, lines }`. Payment’s domain only sees `Money` and line shapes — never `Order` entity types.

### Payment gateway

```ts
interface PaymentGatewayPort {
  createCheckoutSession(lines, metadata, urls?): Promise<{ url; sessionId }>;
  constructWebhookEvent(payload, signature): any;
}
```

Webhook verification stays on the port so the controller can stay thin and Stripe SDK details stay in the adapter. To add another provider: implement the interface, bind `PAYMENT_GATEWAY` to the new class in `payment.module.ts`.

---

## Create payment: API → Stripe → DB

```mermaid
sequenceDiagram
  autonumber
  participant Client
  participant Ctrl as PaymentController
  participant Bus as CommandBus
  participant H as CreatePaymentHandler
  participant Price as OrderPricingPort
  participant Repo as PaymentRepository
  participant Dom as Payment aggregate
  participant Gw as PaymentGatewayPort

  Client->>Ctrl: POST /payments { orderId, successUrl?, cancelUrl? }
  Ctrl->>Bus: CreatePaymentCommand
  Bus->>H: execute

  H->>Repo: findByOrderId(orderId)
  alt already succeeded
    H-->>Client: CONFLICT
  end

  H->>Price: getOrderPricing(orderId)
  alt order missing
    H-->>Client: NOT_FOUND
  end

  alt unpaid payment exists
    H->>Dom: mergeObjectContext(existing)
  else new
    H->>Dom: Payment.initiate(orderId, total)
  end

  H->>Gw: createCheckoutSession(lines, metadata)
  Gw-->>H: { url, sessionId }
  H->>Dom: startCheckout()  %% pending → processing
  H->>Repo: save(payment)
  H->>Dom: commit()
  H-->>Client: { paymentId, checkoutUrl }
```

Client then redirects the shopper to `checkoutUrl`. Stripe collects payment and later hits the webhook.

---

## Confirm payment: webhook → event → saga → order confirm

```mermaid
sequenceDiagram
  autonumber
  participant Stripe
  participant Ctrl as PaymentController
  participant Gw as PaymentGatewayPort
  participant Bus as CommandBus
  participant H as ConfirmPaymentHandler
  participant Dom as Payment.complete
  participant Repo as PaymentRepository
  participant Saga as OrderFulfillmentSaga
  participant Confirm as ConfirmOrderHandler

  Stripe->>Ctrl: POST /payments/webhook (raw body + signature)
  Ctrl->>Gw: constructWebhookEvent(payload, signature)
  Gw-->>Ctrl: checkout.session.completed
  Ctrl->>Bus: ConfirmPaymentCommand(paymentId, gatewayTransactionId)
  Bus->>H: execute
  H->>Repo: findById
  alt already succeeded
    H-->>Ctrl: no-op (idempotent)
  end
  H->>Dom: complete(gatewayTransactionId)
  Note over Dom: processing → succeeded<br/>apply(PaymentCompletedEvent)
  H->>Repo: save
  H->>Dom: commit()
  Dom->>Saga: PaymentCompletedEvent
  Saga->>Bus: ConfirmOrderCommand(orderId)
  Bus->>Confirm: order.confirm() → OrderConfirmedEvent → email
```

This is the live cross-module workflow:

1. **Payment** owns “money was collected”.
2. **Saga** (in Order module) reacts with a **command**, not by mutating Order from Payment’s code.
3. **Order** owns “order is confirmed”.

See [Order module — Saga](./order.md#saga-payment--auto-confirm).

---

## Domain model

### Payment aggregate

| Method | Effect | Event |
|--------|--------|-------|
| `Payment.initiate(orderId, amount)` | Create pending payment; amount &gt; 0 | — |
| `startCheckout()` | → `processing` (blocked if already succeeded) | — |
| `complete(gatewayTransactionId)` | → `succeeded` + store gateway id | `PaymentCompletedEvent` |
| `reconstitute(...)` | Rebuild from persistence | — |

### PaymentStatus

```mermaid
stateDiagram-v2
  [*] --> pending: initiate()
  pending --> processing: startCheckout()
  processing --> succeeded: complete()
  succeeded --> [*]
```

Only a **processing** payment can transition to **succeeded**. That rule lives in `PaymentStatus.transitionToSucceeded()`, not in the controller.

### Value objects

| VO | Role |
|----|------|
| `PaymentId` | Typed UUID identity |
| `PaymentStatus` | Allowed transitions only |
| `Money` (shared) | Amount + currency; persistence stores cents |

---

## Ports summary (Payment)

| Port token | Interface | Adapter | Talks to |
|------------|-----------|---------|----------|
| `PAYMENT_REPOSITORY` | `PaymentRepository` | `DrizzlePaymentRepository` | Postgres `payments` |
| `ORDER_PRICING` | `OrderPricingPort` | `OrderPricingAdapter` | `ORDER_REPOSITORY` |
| `PAYMENT_GATEWAY` | `PaymentGatewayPort` | `StripePaymentAdapter` | Stripe Checkout + webhooks |

Wiring in `payment.module.ts`:

```ts
imports: [OrderModule],
providers: [
  ...CommandHandlers,
  { provide: PAYMENT_REPOSITORY, useClass: DrizzlePaymentRepository },
  { provide: PAYMENT_GATEWAY, useClass: StripePaymentAdapter },
  { provide: ORDER_PRICING, useClass: OrderPricingAdapter },
],
```

### Env vars (Stripe)

```env
STRIPE_SECRET_KEY=sk_test_...
STRIPE_WEBHOOK_SECRET=whsec_...
STRIPE_SUCCESS_URL=http://localhost:3000/success   # optional default
```

`main.ts` enables `rawBody: true` so webhook signature verification receives the raw payload.

---

## How Payment fits the shop flow

```mermaid
flowchart LR
  A["1. Register customer"] --> B["2. Create products"]
  B --> C["3. Place order<br/>(pending)"]
  C --> D["4. POST /payments<br/>(checkout URL)"]
  D --> E["5. Customer pays on Stripe"]
  E --> F["6. Webhook confirms payment"]
  F --> G["7. Saga confirms order"]
  G --> H["8. Ship / deliver"]
```

Payment never calls `order.confirm()` directly. It publishes a domain event; Order’s saga decides the next command. That keeps bounded contexts independent while still automating fulfillment.

---

## Future extensions (same patterns)

| Idea | How |
|------|-----|
| PayPal / Razorpay | New adapter implementing `PaymentGatewayPort`; change `useClass` |
| Fake gateway for e2e | Test adapter returning fixed checkout URLs; no Stripe |
| `GET /payments/:id` | Add query + `@QueryHandler` + map to response DTO |
| Refunds | `RefundPaymentCommand` + domain method + gateway `refund()` on the port |
| Mongo payments | Mirror Product’s `useFactory` + `MongoPaymentRepository` |
| Failed / cancelled status | Extend `PaymentStatus` transitions + webhook cases |
| Inventory reservation | New saga: `OrderPlaced` → reserve stock; `PaymentCompleted` → commit |

---

## Related docs

- [Architecture overview](../architecture.md) — CQRS, ports, sagas
- [Order module](./order.md) — lifecycle + fulfillment saga
- [Customer module](./customer.md)
- [Product module](./product.md)
