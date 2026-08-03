# Customer Module

The Customer module owns customer registration, lookup, deletion, and outbound notifications used by other modules (especially Order event handlers).

## Folder map

```txt
src/customers/
  presentation/
    customer.controller.ts
    dto/                   # RegisterCustomerDto, CustomerResponseDto
  application/
    use-cases/             # register-customer, delete-customer
    queries/               # get-customer, list-customers
    ports/                 # CustomerRepositoryPort, NotificationPort
  domain/
    entities/              # Customer (aggregate)
    value-objects/         # CustomerId, Email
    events/                # CustomerRegisteredEvent (+ handlers export)
  infrastructure/
    adapters/              # Drizzle/Mongo repos, Nodemailer / console notification
  customer.module.ts
```

```mermaid
flowchart TB
  subgraph Presentation
    CC["CustomerController"]
  end

  subgraph Application
    RH["Register / Delete handlers"]
    QH["Get / List handlers"]
    CPort["CUSTOMER_REPOSITORY"]
    NPort["NOTIFICATION_SERVICE"]
  end

  subgraph Domain
    Cust["Customer aggregate"]
    Email["Email VO"]
    Id["CustomerId VO"]
    Ev["CustomerRegisteredEvent"]
  end

  subgraph Infrastructure
    Drizzle["DrizzleCustomerRepository"]
    Mongo["MongoCustomerRepository"]
    Mail["NodemailerEmailAdapter"]
  end

  CC --> RH
  CC --> QH
  RH --> Cust
  RH --> CPort
  Cust --> Email
  Cust --> Id
  Cust --> Ev
  CPort --> Drizzle
  CPort --> Mongo
  NPort --> Mail
```

---

## HTTP surface

| Method | Path | Command / Query |
|--------|------|-----------------|
| `POST` | `/customers` | `RegisterCustomerCommand` |
| `GET` | `/customers` | `ListCustomersQuery` |
| `GET` | `/customers/:id` | `GetCustomerQuery` |
| `DELETE` | `/customers/:id` | `DeleteCustomerCommand` |

---

## Register customer flow

```mermaid
sequenceDiagram
  autonumber
  participant Client
  participant Ctrl as CustomerController
  participant Bus as CommandBus
  participant H as RegisterCustomerHandler
  participant Repo as CustomerRepositoryPort
  participant Dom as Customer.register
  participant EH as Customer registered handlers

  Client->>Ctrl: POST /customers
  Ctrl->>Bus: RegisterCustomerCommand
  Bus->>H: execute
  H->>H: Email.create(email)
  H->>Repo: findByEmail(email)
  alt email already used
    H-->>Client: ApplicationException CONFLICT
  end
  H->>Dom: Customer.register(email, first, last, phone)
  Note over Dom: apply(CustomerRegisteredEvent)
  H->>Repo: save(customer)
  H->>Dom: commit()
  Dom->>EH: CustomerRegisteredEvent
  H-->>Ctrl: void
```

This is the same **mergeObjectContext → save → commit** pattern used by Order mutations.

---

## Domain & value objects

| Concept | Role |
|---------|------|
| `Customer` | Aggregate: identity, email, name, phone, active flag |
| `CustomerId` | Typed UUID |
| `Email` | Validated email address (invalid emails never enter the model) |

```mermaid
classDiagram
  class Customer {
    +register(email, first, last, phone)
    +getFullName()
    +getEmail() Email
  }
  class CustomerId
  class Email
  Customer --> CustomerId
  Customer --> Email
```

`Customer.register` applies `CustomerRegisteredEvent` so application/domain event handlers can react (welcome email, analytics, etc.).

---

## Ports

### Customer repository

```ts
interface CustomerRepositoryPort {
  save(customer: Customer): Promise<void>;
  findById(id: CustomerId): Promise<Customer | null>;
  findByEmail(email: Email): Promise<Customer | null>;
  // ...
}
```

Same dual-adapter pattern as Product: `DATABASE=mongodb` selects Mongo; otherwise Drizzle.

### Notification port

```ts
interface NotificationPort {
  sendNotification(notification: {
    recipientId: string;
    subject: string;
    message: string;
  }): Promise<void>;
}
```

Bound to `NodemailerEmailAdapter` (a console adapter also exists). **Exported** from `CustomerModule` so Order event handlers can inject `NOTIFICATION_SERVICE` without owning email infrastructure.

```mermaid
flowchart LR
  OrderEH["OrderPlacedHandler<br/>(Order module)"] -->|"@Inject(NOTIFICATION_SERVICE)"| NPort["NotificationPort"]
  NPort --> Mail["NodemailerEmailAdapter<br/>(Customer module infra)"]
```

---

## How Order uses Customer

Order does **not** import the `Customer` entity.

1. `OrderModule` imports `CustomerModule` (gets `CUSTOMER_REPOSITORY` + `NOTIFICATION_SERVICE`).
2. `CustomerAdapter` implements Order’s `CustomerPort.exists` by calling `findById`.
3. Order event handlers send mail through `NotificationPort`.

Details: [Order module — CustomerPort & ProductPort](./order.md#why-customerport-and-productport-exist).

---

## Future extensions

| Idea | Approach |
|------|----------|
| SMS / push notifications | New adapter for `NotificationPort`; keep token the same |
| Console-only in tests/dev | Bind `ConsoleNotificationAdapter` via env |
| Profile updates | New commands (`UpdateCustomerCommand`) + domain methods |
| Soft-delete vs hard-delete | Domain rule on `Customer` + repository behavior |

`NOTIFICATION_SERVICE` is the shared side-effect port Order (and later Payment) should use for customer communication — do not add a second email client inside Order.

---

## Related docs

- [Architecture overview](../architecture.md)
- [Order module](./order.md)
- [Payment module](./payment.md)
- [Product module](./product.md)
