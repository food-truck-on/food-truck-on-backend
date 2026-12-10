import { ApiProperty } from '@nestjs/swagger';
import { IsBoolean } from 'class-validator';

/** LOCATION-5 본문. 필수. 문자열 "true"·숫자 1·null 은 바꾸지 않고 400 이다. */
export class UpdateLocationFavoriteRequestDto {
  @ApiProperty({
    example: true,
    description: '목록 맨 위 고정(별) 여부. true 면 고정, false 면 고정 해제',
  })
  @IsBoolean({ message: 'is_favorite 는 boolean 이어야 합니다.' })
  is_favorite: boolean;
}
