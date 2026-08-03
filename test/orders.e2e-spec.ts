import { INestApplication } from '@nestjs/common';
import { App } from 'supertest/types';
import { createTestApp } from './helpers/create-test-app';
import {
  createProduct,
  http,
  OrderResponse,
  placeOrder,
  registerCustomer,
} from './helpers/api.helper';

describe('Orders API (e2e)', () => {
  let app: INestApplication<App>;

  beforeAll(async () => {
    app = await createTestApp();
  }, 60000);

  afterAll(async () => {
    await app.close();
  });

  it('POST /orders places an order', async () => {
    const customer = await registerCustomer(app);
    const product = await createProduct(app, { price: 49.99 });

    const order = await placeOrder(app, {
      customerId: customer.id,
      items: [
        {
          productId: product.id,
          productName: product.name,
          unitPrice: product.price,
          currency: 'USD',
          quantity: 2,
        },
      ],
    });

    expect(order.status).toBe('pending');
    expect(order.customerId).toBe(customer.id);
    expect(order.itemCount).toBe(2);
    expect(order.totalAmount).toBe(99.98);
    expect(order.items[0].productId).toBe(product.id);
  });

  it('POST /orders applies item discount', async () => {
    const customer = await registerCustomer(app);
    const product = await createProduct(app, { price: 100 });

    const order = await placeOrder(app, {
      customerId: customer.id,
      items: [
        {
          productId: product.id,
          productName: product.name,
          unitPrice: 100,
          quantity: 2,
          discount: 25,
        },
      ],
    });

    expect(order.items[0].discount).toBe(25);
    expect(order.items[0].subtotal).toBe(175);
    expect(order.totalAmount).toBe(175);
  });

  it('POST /orders rejects invalid body', async () => {
    const res = await http(app).post('/orders').send({}).expect(400);

    expect(res.body.statusCode).toBe(400);
    expect(res.body.message).toEqual(expect.any(Array));
  });

  it('GET /orders lists orders', async () => {
    const res = await http(app).get('/orders').expect(200);

    expect(Array.isArray(res.body)).toBe(true);
  });

  it('GET /orders?customerId= filters by customer', async () => {
    const customer = await registerCustomer(app);
    const product = await createProduct(app);
    const created = await placeOrder(app, {
      customerId: customer.id,
      items: [
        {
          productId: product.id,
          productName: product.name,
          unitPrice: product.price,
          quantity: 1,
        },
      ],
    });

    const res = await http(app)
      .get('/orders')
      .query({ customerId: customer.id })
      .expect(200);

    const orders = res.body as OrderResponse[];
    expect(orders.length).toBeGreaterThan(0);
    expect(orders.every((o) => o.customerId === customer.id)).toBe(true);
    expect(orders.map((o) => o.id)).toContain(created.id);
  });

  it('GET /orders/:id returns one order', async () => {
    const customer = await registerCustomer(app);
    const product = await createProduct(app);
    const order = await placeOrder(app, {
      customerId: customer.id,
      items: [
        {
          productId: product.id,
          productName: product.name,
          unitPrice: product.price,
          quantity: 1,
        },
      ],
    });

    const res = await http(app).get(`/orders/${order.id}`).expect(200);

    expect(res.body).toEqual(
      expect.objectContaining({
        id: order.id,
        status: 'pending',
        customerId: customer.id,
      }),
    );
  });

  it('PATCH /orders/:id/confirm confirms a pending order', async () => {
    const customer = await registerCustomer(app);
    const product = await createProduct(app);
    const order = await placeOrder(app, {
      customerId: customer.id,
      items: [
        {
          productId: product.id,
          productName: product.name,
          unitPrice: product.price,
          quantity: 1,
        },
      ],
    });

    await http(app).patch(`/orders/${order.id}/confirm`).expect(200);

    const res = await http(app).get(`/orders/${order.id}`).expect(200);
    expect(res.body.status).toBe('confirmed');
  });

  it('PATCH /orders/:id/ship ships a confirmed order', async () => {
    const customer = await registerCustomer(app);
    const product = await createProduct(app);
    const order = await placeOrder(app, {
      customerId: customer.id,
      items: [
        {
          productId: product.id,
          productName: product.name,
          unitPrice: product.price,
          quantity: 1,
        },
      ],
    });

    await http(app).patch(`/orders/${order.id}/confirm`).expect(200);
    await http(app)
      .patch(`/orders/${order.id}/ship`)
      .send({ trackingNumber: 'E2E-TRACK-001' })
      .expect(200);

    const res = await http(app).get(`/orders/${order.id}`).expect(200);
    expect(res.body.status).toBe('shipped');
    expect(res.body.trackingNumber).toBe('E2E-TRACK-001');
  });

  it('PATCH /orders/:id/deliver delivers a shipped order', async () => {
    const customer = await registerCustomer(app);
    const product = await createProduct(app);
    const order = await placeOrder(app, {
      customerId: customer.id,
      items: [
        {
          productId: product.id,
          productName: product.name,
          unitPrice: product.price,
          quantity: 1,
        },
      ],
    });

    await http(app).patch(`/orders/${order.id}/confirm`).expect(200);
    await http(app)
      .patch(`/orders/${order.id}/ship`)
      .send({ trackingNumber: 'E2E-TRACK-002' })
      .expect(200);
    await http(app).patch(`/orders/${order.id}/deliver`).expect(200);

    const res = await http(app).get(`/orders/${order.id}`).expect(200);
    expect(res.body.status).toBe('delivered');
  });

  it('PATCH /orders/:id/cancel cancels a pending order', async () => {
    const customer = await registerCustomer(app);
    const product = await createProduct(app);
    const order = await placeOrder(app, {
      customerId: customer.id,
      items: [
        {
          productId: product.id,
          productName: product.name,
          unitPrice: product.price,
          quantity: 1,
        },
      ],
    });

    await http(app)
      .patch(`/orders/${order.id}/cancel`)
      .send({ reason: 'E2E cancel test' })
      .expect(200);

    const res = await http(app).get(`/orders/${order.id}`).expect(200);
    expect(res.body.status).toBe('cancelled');
  });
});
