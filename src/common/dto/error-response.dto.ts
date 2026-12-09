import { ApiProperty } from '@nestjs/swagger';

export class ErrorDetailDto {
  @ApiProperty({ example: 'UNAUTHORIZED', description: '에러 코드' })
  code: string;

  @ApiProperty({ example: '인증이 필요합니다.', description: '에러 메시지' })
  message: string;
}

/** 공통 에러 응답 `{ error: { code, message } }` (Swagger 문서용) */
export class ErrorResponseDto {
  @ApiProperty({ type: ErrorDetailDto })
  error: ErrorDetailDto;
}
