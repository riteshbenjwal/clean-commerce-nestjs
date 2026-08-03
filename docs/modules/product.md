# Product Module

The Product module owns the product catalog: create/delete products, list/get with filters, and enforce uniqueness of SKU and name.

## Folder map

```txt
src/product/
  presentation/
    product.controller.ts
    dtos/                  # CreateProductDto, ProductResponseDto
  application/
    use-cases/             # create-product, delete-product
    queries/               # get-product, list-products
    ports/                 # ProductRepository
  domain/
    entities/              # Product (aggregate)
    value_objects/         # ProductId, Sku
    events/                # (reserved for product domain events)
  infrastructure/
    adapters/              # DrizzleProductRepository, MongoProductRepository
  product.module.ts
```

```mermaid
flowchart TB
  subgraph Presentation
    PC["ProductsController"]
  end

  subgraph Application
    CH["Create / Delete handlers"]
    QH["Get / List handlers"]
    Port["PRODUCT_REPOSITORY"]
  end

  subgraph Domain
    P["Product aggregate"]
    Sku["Sku VO"]
    Id["ProductId VO"]
    Money["Money VO (shared)"]
  end

  subgraph Infrastructure
    Drizzle["DrizzleProductRepository"]
    Mongo["MongoProductRepository"]
  end

  PC --> CH
  PC --> QH
  CH --> P
  CH --> Port
  QH --> Port
  P --> Sku
  P --> Id
  P --> Money
  Port --> Drizzle
  Port --> Mongo
```

---

## HTTP surface

| Method | Path | Command / Query |
|--------|------|-----------------|
| `POST` | `/products` | `CreateProductCommand` |
| `GET` | `/products` | `ListProductsQuery` (optional filters) |
| `GET` | `/products/:id` | `GetProductQuery` |
| `DELETE` | `/products/:id` | `DeleteProductCommand` |

---

## Create product flow

```mermaid
sequenceDiagram
  autonumber
  participant Client
  participant Ctrl as ProductsController
  participant Bus as CommandBus
  participant H as CreateProductHandler
  participant Repo as ProductRepository
  participant Dom as Product.create

  Client->>Ctrl: POST /products
  Ctrl->>Bus: CreateProductCommand
  Bus->>H: execute
  H->>Repo: findBySku(sku)
  H->>Repo: findByName(name)
  alt duplicate
    H-->>Client: ApplicationException CONFLICT
  end
  H->>Dom: Product.create(name, description, sku, price, currency, stock)
  H->>Repo: save(product)
  H-->>Ctrl: void
```

Notes:

- Uniqueness checks happen in the **application** handler (repository queries).
- Construction rules (name, stock, SKU format, money) live in **domain** / VOs.
- Unlike Order/Customer, create currently does not publish domain events via `EventPublisher` — persistence is the main side effect.

---

## Domain & value objects

| Concept | Role |
|---------|------|
| `Product` | Aggregate root: name, description, price (`Money`), stock, active flag, low-stock threshold |
| `ProductId` | Typed identity |
| `Sku` | Validated stock-keeping unit string |
| `Money` | Shared amount + currency |

```mermaid
classDiagram
  class Product {
    +create(...)
    +id ProductId
    +sku Sku
    +price Money
    +stock number
    +isActive boolean
  }
  class ProductId
  class Sku
  class Money
  Product --> ProductId
  Product --> Sku
  Product --> Money
```

---

## Repository port & dual adapters

```ts
// PRODUCT_REPOSITORY token
interface ProductRepository {
  save(product: Product): Promise<void>;
  findById(id: ProductId): Promise<Product | null>;
  findBySku(sku: Sku): Promise<Product | null>;
  // ... list / delete helpers
}
```

`product.module.ts` selects the adapter from config:

```mermaid
flowchart LR
  Config["DATABASE env"]
  Config -->|"mongodb"| Mongo["MongoProductRepository"]
  Config -->|"else"| Drizzle["DrizzleProductRepository"]
  Mongo --> Token["PRODUCT_REPOSITORY"]
  Drizzle --> Token
  Token --> Handlers["Command & Query handlers"]
```

`OrderModule` imports `ProductModule` and uses `ProductAdapter` → this same port to answer `exists(productId)` when placing orders. See [Order module](./order.md).

---

## Future extensions

| Idea | Approach |
|------|----------|
| Product domain events | `apply(ProductCreatedEvent)` + `@EventsHandler` (folder already reserved) |
| Stock reservation | Emit events / expose a stock port consumed by Order or Inventory |
| Price history / variants | New entities under the Product aggregate or a separate BC |
| Same dual-DB for other modules | Copy the `useFactory` + `DATABASE` pattern |

Order only asks Product “does this id exist?” via `ProductPort`. Richer catalog data for checkout line names is currently snapshotted on the order at place-time (and re-read for Stripe lines via Payment’s order-pricing adapter).

---

## Related docs

- [Architecture overview](../architecture.md)
- [Order module](./order.md)
- [Payment module](./payment.md)
- [Customer module](./customer.md)
