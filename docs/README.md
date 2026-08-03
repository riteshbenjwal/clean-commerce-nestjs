# Architecture & Design Docs

This folder explains how the Clean Commerce backend is structured: Clean Architecture layers, CQRS, domain events, ports & adapters, and how each module (Product, Customer, Order, Payment) works end-to-end.

## Docs index

| Doc | What it covers |
|-----|----------------|
| [Architecture Overview](./architecture.md) | Layers, **CQRS in depth**, **ports & adapters in depth**, events/sagas, future extensions |
| [Order Module](./modules/order.md) | Place → confirm → ship → deliver/cancel, CustomerPort & ProductPort, fulfillment saga |
| [Payment Module](./modules/payment.md) | Checkout, Stripe gateway port, webhook confirm, `PaymentCompleted` → auto-confirm |
| [Product Module](./modules/product.md) | Catalog, SKU/Money VOs, repository switching |
| [Customer Module](./modules/customer.md) | Registration, Email VO, notifications |

## Quick mental model

```mermaid
flowchart LR
  Client["HTTP Client"] --> Presentation["Presentation<br/>Controllers + DTOs"]
  Presentation --> Application["Application<br/>Commands / Queries / Ports"]
  Application --> Domain["Domain<br/>Entities / VOs / Events"]
  Application --> Ports["Ports<br/>(interfaces)"]
  Ports --> Infrastructure["Infrastructure<br/>Adapters (DB, email, Stripe, …)"]
```

**Rule of thumb:** Domain never imports Nest, Drizzle, Mongo, Stripe, or HTTP. Application depends on *ports*. Infrastructure *implements* those ports. Presentation only translates HTTP ↔ commands/queries.

## Where to start

1. Read **[Architecture](./architecture.md)** for how CQRS and ports/adapters work *in this repo*, with future-extension guidance.
2. Follow the shop flow in module docs: [Customer](./modules/customer.md) → [Product](./modules/product.md) → [Order](./modules/order.md) → [Payment](./modules/payment.md).

```mermaid
flowchart LR
  Cust["Customer"] --> Prod["Product"]
  Prod --> Ord["Order<br/>(pending)"]
  Ord --> Pay["Payment<br/>(Stripe)"]
  Pay -->|"saga"| Ord2["Order<br/>(confirmed)"]
```
