import { InternalServerErrorException } from '@nestjs/common';
import type { UsersRepository } from './users.repository.js';
import { UsersService } from './users.service.js';

describe('UsersService', () => {
  it('withdraw 는 사용자 행을 삭제한다', async () => {
    const remove = vi.fn(async () => undefined);
    const service = new UsersService({
      delete: remove,
    } as unknown as UsersRepository);

    await expect(service.withdraw(3)).resolves.toBeUndefined();
    expect(remove).toHaveBeenCalledWith(3);
    expect(remove).toHaveBeenCalledTimes(1);
  });

  it('withdraw 는 저장소 오류(500)를 그대로 전파한다', async () => {
    const service = new UsersService({
      delete: vi.fn(async () => {
        throw new InternalServerErrorException();
      }),
    } as unknown as UsersRepository);

    await expect(service.withdraw(3)).rejects.toBeInstanceOf(
      InternalServerErrorException,
    );
  });
});
