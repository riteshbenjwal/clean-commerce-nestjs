/* eslint-disable @typescript-eslint/no-unsafe-assignment */
import { Inject, Injectable } from '@nestjs/common';
import { Collection, Db } from 'mongodb';
import { MONGO_DB } from '../../../shared/infrastructure/database/mongodb/mongo.provider';
import { Money } from '../../../shared/domain/value-objects/money.vo';
import { UniqueId } from '../../../shared/domain/value-objects/unique-id.vo';
import { OrderRepositoryPort } from '../../application/ports/order.repository.port';
import { Order } from '../../domain/entities/order.entity';
import { OrderItem } from '../../domain/entities/order-item.entity';
import { OrderId } from '../../domain/value-objects/order-id.vo';
import { OrderStatus, OrderStatusValue } from '../../domain/value-objects/order-status.vo';
import { ShippingAddress } from '../../domain/value-objects/shipping-address.vo';

interface OrderItemDocument {
  _id: string;
  productId: string;
  productName: string;
  unitPriceAmount: number;
  unitPriceCurrency: string;
  quantity: number;
  discountAmount: number | null;
  discountCurrency: string | null;
}

interface OrderDocument {
  _id: string;
  customerId: string;
  status: OrderStatusValue;
  totalAmount: number;
  totalCurrency: string;
  shippingAddress: {
    street: string;
    city: string;
    state: string;
    zipCode: string;
    country: string;
  };
  trackingNumber: string | null;
  notes: string | null;
  items: OrderItemDocument[];
  createdAt: Date;
  updatedAt: Date;
}

@Injectable()
export class MongoOrderRepository implements OrderRepositoryPort {
  private readonly collection: Collection<OrderDocument>;

  constructor(@Inject(MONGO_DB) private readonly db: Db) {
    this.collection = this.db.collection<OrderDocument>('orders');
  }

  async save(order: Order): Promise<void> {
    const doc = MongoOrderRepository.toPersistence(order);

    await this.collection.updateOne(
      { _id: doc._id },
      { $set: doc },
      { upsert: true },
    );
  }

  async findById(id: OrderId): Promise<Order | null> {
    const doc = await this.collection.findOne({ _id: id.getValue() });

    if (!doc) return null;

    return MongoOrderRepository.toDomain(doc);
  }

  async findByCustomerId(customerId: string): Promise<Order[]> {
    const docs = await this.collection.find({ customerId }).toArray();

    return docs.map(MongoOrderRepository.toDomain);
  }

  async findAll(): Promise<Order[]> {
    const docs = await this.collection.find().toArray();

    return docs.map(MongoOrderRepository.toDomain);
  }

  async delete(id: OrderId): Promise<void> {
    await this.collection.deleteOne({ _id: id.getValue() });
  }

  private static toDomain(doc: OrderDocument): Order {
    const items = doc.items.map((item) => {
      const discount =
        item.discountAmount !== null && item.discountCurrency !== null
          ? Money.create(item.discountAmount / 100, item.discountCurrency)
          : null;

      return OrderItem.reconstitute({
        id: new UniqueId(item._id),
        productId: item.productId,
        productName: item.productName,
        unitPrice: Money.create(
          item.unitPriceAmount / 100,
          item.unitPriceCurrency,
        ),
        quantity: item.quantity,
        discount,
      });
    });

    return Order.reconstitute({
      id: new OrderId(doc._id),
      customerId: doc.customerId,
      status: OrderStatus.fromString(doc.status),
      items,
      shippingAddress: ShippingAddress.create(doc.shippingAddress),
      trackingNumber: doc.trackingNumber,
      notes: doc.notes,
      createdAt: doc.createdAt,
      updatedAt: doc.updatedAt,
    });
  }

  private static toPersistence(order: Order): OrderDocument {
    const total = order.getTotal();

    return {
      _id: order.id.getValue(),
      customerId: order.customerId,
      status: order.status.getValue(),
      totalAmount: total.toCents(),
      totalCurrency: total.getCurrency(),
      shippingAddress: {
        street: order.shippingAddress.street,
        city: order.shippingAddress.city,
        state: order.shippingAddress.state,
        zipCode: order.shippingAddress.zipCode,
        country: order.shippingAddress.country,
      },
      trackingNumber: order.trackingNumber,
      notes: order.notes,
      items: order.items.map((item) => ({
        _id: item.getId().getValue(),
        productId: item.productId,
        productName: item.productName,
        unitPriceAmount: item.unitPrice.toCents(),
        unitPriceCurrency: item.unitPrice.getCurrency(),
        quantity: item.quantity,
        discountAmount: item.discount?.toCents() ?? null,
        discountCurrency: item.discount?.getCurrency() ?? null,
      })),
      createdAt: order.createdAt,
      updatedAt: order.updatedAt,
    };
  }
}
