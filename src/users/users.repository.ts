import {
  Inject,
  Injectable,
  InternalServerErrorException,
  Logger,
} from '@nestjs/common';
import type { SupabaseClient } from '@supabase/supabase-js';
import { SUPABASE_CLIENT } from '../database/supabase.constants.js';
import type { AuthProvider, CreateUserInput, User } from './user.model.js';

const TABLE = 'users';

/** `users` 테이블 행 (snake_case) */
export interface UserRow {
  id: number;
  provider: AuthProvider;
  provider_id: string;
  nickname: string;
  refresh_token_hash: string | null;
  refresh_token_expires_at: string | null;
  created_at: string;
  updated_at: string;
}

interface SupabaseErrorLike {
  message: string;
  code?: string;
}

/** PostgreSQL unique_violation */
const UNIQUE_VIOLATION = '23505';

/**
 * 같은 (provider, provider_id) 사용자가 이미 있어 가입(INSERT)이 거절됨.
 * 동시 로그인 경쟁에서 생긴다. 호출자가 기존 사용자를 다시 조회해 처리한다.
 * DB 오류 원문은 담지 않는다.
 */
export class UserAlreadyExistsError extends Error {
  constructor() {
    super('이미 가입된 사용자입니다.');
    this.name = 'UserAlreadyExistsError';
  }
}

export function toUser(row: UserRow): User {
  return {
    id: Number(row.id),
    provider: row.provider,
    providerId: row.provider_id,
    nickname: row.nickname,
    refreshTokenHash: row.refresh_token_hash,
    refreshTokenExpiresAt:
      row.refresh_token_expires_at === null
        ? null
        : new Date(row.refresh_token_expires_at),
    createdAt: new Date(row.created_at),
    updatedAt: new Date(row.updated_at),
  };
}

/** `users` 테이블만 다룬다. Supabase 오류 원문은 로그로만 남기고 500 으로 바꾼다. */
@Injectable()
export class UsersRepository {
  private readonly logger = new Logger(UsersRepository.name);

  constructor(
    @Inject(SUPABASE_CLIENT) private readonly client: SupabaseClient,
  ) {}

  async findById(id: number): Promise<User | null> {
    const { data, error } = await this.client
      .from(TABLE)
      .select('*')
      .eq('id', id)
      .maybeSingle();
    if (error) {
      throw this.fail('findById', error);
    }
    return data ? toUser(data as UserRow) : null;
  }

  async findByProvider(
    provider: AuthProvider,
    providerId: string,
  ): Promise<User | null> {
    const { data, error } = await this.client
      .from(TABLE)
      .select('*')
      .eq('provider', provider)
      .eq('provider_id', providerId)
      .maybeSingle();
    if (error) {
      throw this.fail('findByProvider', error);
    }
    return data ? toUser(data as UserRow) : null;
  }

  /** 같은 (provider, provider_id) 사용자가 이미 있으면 UserAlreadyExistsError. */
  async create(input: CreateUserInput): Promise<User> {
    const { data, error } = await this.client
      .from(TABLE)
      .insert({
        provider: input.provider,
        provider_id: input.providerId,
        nickname: input.nickname,
      })
      .select('*')
      .single();
    if (error) {
      if (error.code === UNIQUE_VIOLATION) {
        this.logger.warn('users.create: 이미 가입된 (provider, provider_id)');
        throw new UserAlreadyExistsError();
      }
      throw this.fail('create', error);
    }
    return toUser(data as UserRow);
  }

  async setRefreshToken(
    id: number,
    hash: string,
    expiresAt: Date,
  ): Promise<void> {
    const { error } = await this.client
      .from(TABLE)
      .update({
        refresh_token_hash: hash,
        refresh_token_expires_at: expiresAt.toISOString(),
      })
      .eq('id', id);
    if (error) {
      throw this.fail('setRefreshToken', error);
    }
  }

  /**
   * 해시가 `oldHash` 이고 아직 만료되지 않은 사용자의 refresh token 을 새 값으로 바꾼다.
   * 조건과 갱신을 UPDATE 한 번으로 처리해, 같은 토큰으로 동시에 요청해도 한 번만 성공한다.
   * 맞는 사용자가 없으면(없음·만료·이미 교체됨) null.
   */
  async rotateRefreshToken(
    oldHash: string,
    newHash: string,
    newExpiresAt: Date,
  ): Promise<User | null> {
    const { data, error } = await this.client
      .from(TABLE)
      .update({
        refresh_token_hash: newHash,
        refresh_token_expires_at: newExpiresAt.toISOString(),
      })
      .eq('refresh_token_hash', oldHash)
      .gt('refresh_token_expires_at', new Date().toISOString())
      .select('*');
    if (error) {
      throw this.fail('rotateRefreshToken', error);
    }
    const rows = (data ?? []) as UserRow[];
    return rows.length > 0 ? toUser(rows[0]) : null;
  }

  async clearRefreshToken(id: number): Promise<void> {
    const { error } = await this.client
      .from(TABLE)
      .update({ refresh_token_hash: null, refresh_token_expires_at: null })
      .eq('id', id);
    if (error) {
      throw this.fail('clearRefreshToken', error);
    }
  }

  async delete(id: number): Promise<void> {
    const { error } = await this.client.from(TABLE).delete().eq('id', id);
    if (error) {
      throw this.fail('delete', error);
    }
  }

  private fail(
    operation: string,
    error: SupabaseErrorLike,
  ): InternalServerErrorException {
    this.logger.error(
      `users.${operation} 실패: code=${error.code ?? '-'} message=${error.message}`,
    );
    return new InternalServerErrorException();
  }
}
