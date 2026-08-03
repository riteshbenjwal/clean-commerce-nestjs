import { INestApplication } from '@nestjs/common';
import { App } from 'supertest/types';
import { createTestApp } from './helpers/create-test-app';
import {
  createProduct,
  http,
  placeOrder,
  registerCustomer,
} from './helpers/api.helper';

/**
 * End-to-end happy path across customer → product → order lifecycle.
 */
describe('Shop flow (e2e)', () => {
  let app: INestApplication<App>;

  beforeAll(async () => {
    app = await createTestApp();
  }, 60000);

  afterAll(async () => {
    await app.close();
  });

  it('registers customer, creates products, places and fulfills an order', async () => {
    const customer = await registerCustomer(app, {
      firstName: 'Flow',
      lastName: 'Buyer',
    });

    const headphones = await createProduct(app, {
      name: 'Flow Headphones',
      price: 199.99,
      stock: 10,
    });
    const mouse = await createProduct(app, {
      name: 'Flow Mouse',
      price: 49.99,
      stock: 30,
    });

    const order = await placeOrder(app, {
      customerId: customer.id,
      items: [
        {
          productId: headphones.id,
          productName: headphones.name,
          unitPrice: headphones.price,
          quantity: 1,
        },
        {
          productId: mouse.id,
          productName: mouse.name,
          unitPrice: mouse.price,
          quantity: 2,
          discount: 10,
        },
      ],
      shippingCountry: 'IN',
      shippingCity: 'Bangalore',
      shippingState: 'KA',
      shippingZipCode: '560001',
      shippingStreet: '1 Flow Road',
    });

    // 199.99 + (49.99 * 2 - 10) = 199.99 + 89.98 = 289.97
    expect(order.status).toBe('pending');
    expect(order.totalAmount).toBeCloseTo(289.97, 2);
    expect(order.itemCount).toBe(3);

    await http(app).patch(`/orders/${order.id}/confirm`).expect(200);
    await http(app)
      .patch(`/orders/${order.id}/ship`)
      .send({ trackingNumber: 'FLOW-TRACK-100' })
      .expect(200);
    await http(app).patch(`/orders/${order.id}/deliver`).expect(200);

    const delivered = await http(app).get(`/orders/${order.id}`).expect(200);
    expect(delivered.body).toEqual(
      expect.objectContaining({
        id: order.id,
        status: 'delivered',
        trackingNumber: 'FLOW-TRACK-100',
        customerId: customer.id,
      }),
    );
  });
});
