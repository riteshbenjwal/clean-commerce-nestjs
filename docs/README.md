# Architecture & Design Docs

This folder explains how the Clean Commerce backend is structured: Clean Architecture layers, CQRS, domain events, ports & adapters, and how each module (Product, Customer, Order) works end-to-end.

## Docs index

| Doc | What it covers |
|-----|----------------|
| [Architecture Overview](./architecture.md) | Layers, CQRS, ports, value objects, events, request lifecycle |
| [Order Module](./modules/order.md) | Place → confirm → ship → deliver/cancel, CustomerPort & ProductPort |
| [Product Module](./modules/product.md) | Catalog, SKU/Money VOs, repository switching |
| [Customer Module](./modules/customer.md) | Registration, Email VO, notifications |

## Quick mental model

```mermaid
flowchart LR
  Client["HTTP Client"] --> Presentation["Presentation<br/>Controllers + DTOs"]
  Presentation --> Application["Application<br/>Commands / Queries / Ports"]
  Application --> Domain["Domain<br/>Entities / VOs / Events"]
  Application --> Ports["Ports<br/>(interfaces)"]
  Ports --> Infrastructure["Infrastructure<br/>Adapters (DB, email, …)"]
```

**Rule of thumb:** Domain never imports Nest, Drizzle, Mongo, or HTTP. Application depends on *ports*. Infrastructure *implements* those ports. Presentation only translates HTTP ↔ commands/queries.
