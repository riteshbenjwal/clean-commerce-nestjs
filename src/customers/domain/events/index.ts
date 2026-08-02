import { CustomerRegisteredHandler } from './customer-registered.handler';
import { CustomerRegisteredEvent } from './customer-registered.event';

export const EventHandlers = [
  CustomerRegisteredHandler,
  CustomerRegisteredEvent,
];
