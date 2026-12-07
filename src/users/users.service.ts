import { Injectable } from '@nestjs/common';
import { UsersRepository } from './users.repository.js';

@Injectable()
export class UsersService {
  constructor(private readonly users: UsersRepository) {}

  /**
   * 회원탈퇴. `users` 행을 하드 삭제한다(복구 불가).
   * - refresh token 해시도 행과 함께 사라지므로 이후 재발급·로그아웃은 401 이 된다.
   * - 이미 발급된 access token 도 JwtAuthGuard 가 사용자를 찾지 못해 401 이 된다.
   * - 연관 데이터는 FK `ON DELETE CASCADE` 로 함께 지워진다.
   * - 동시 요청으로 이미 지워져 0행이 삭제돼도 오류로 보지 않는다(멱등, 204).
   */
  async withdraw(userId: number): Promise<void> {
    await this.users.delete(userId);
  }
}
