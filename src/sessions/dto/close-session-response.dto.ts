import { ApiProperty } from '@nestjs/swagger';

/** STORE-SESSION-3 응답 */
export class CloseSessionResponseDto {
  @ApiProperty({ example: 1, description: '영업 세션 id' })
  id: number;

  @ApiProperty({
    enum: ['closed'],
    example: 'closed',
    description: '항상 closed',
  })
  status: 'closed';
}
