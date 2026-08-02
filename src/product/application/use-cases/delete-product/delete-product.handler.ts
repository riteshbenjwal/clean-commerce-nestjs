import { CommandHandler, ICommandHandler } from '@nestjs/cqrs';
import { Inject } from '@nestjs/common';

import {
  ApplicationException,
  ApplicationExceptionCode,
} from '../../../../shared/domain/exceptions/application.exception';
import { DeleteProductCommand } from './delete-product.command';
import { ProductId } from '../../../domain/value_objects/product-id.vo';
import {
  PRODUCT_REPOSITORY,
  ProductRepository,
} from '../../ports/product.respository.port';

@CommandHandler(DeleteProductCommand)
export class DeleteProductHandler implements ICommandHandler<
  DeleteProductCommand,
  void
> {
  constructor(
    @Inject(PRODUCT_REPOSITORY)
    private readonly productRepository: ProductRepository,
  ) {}

  async execute(command: DeleteProductCommand): Promise<void> {
    const productId = new ProductId(command.id);
    const product = await this.productRepository.findById(productId);

    if (!product) {
      throw new ApplicationException(
        `Product with ID ${command.id} was not found`,
        ApplicationExceptionCode.NOT_FOUND,
      );
    }
    await this.productRepository.delete(productId);
  }
}
