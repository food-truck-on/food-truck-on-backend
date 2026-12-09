import { BadRequestException, ValidationPipe } from '@nestjs/common';
import {
  CreateFoodTruckRequestDto,
  FOOD_TRUCK_DESCRIPTION_MAX_LENGTH,
  FOOD_TRUCK_NAME_MAX_LENGTH,
} from './create-food-truck-request.dto.js';
import { UpdateFoodTruckRequestDto } from './update-food-truck-request.dto.js';

/** 전역 파이프(app.setup.ts)와 같은 설정 */
const pipe = new ValidationPipe({ whitelist: true, transform: true });

type Metatype =
  typeof CreateFoodTruckRequestDto | typeof UpdateFoodTruckRequestDto;

function run(
  metatype: Metatype,
  body: unknown,
): Promise<CreateFoodTruckRequestDto> {
  return pipe.transform(body, {
    type: 'body',
    metatype,
  }) as Promise<CreateFoodTruckRequestDto>;
}

// 등록(FOOD-TRUCK-2)과 수정(FOOD-TRUCK-3)은 같은 규칙을 쓴다.
describe.each<[string, Metatype]>([
  ['CreateFoodTruckRequestDto', CreateFoodTruckRequestDto],
  ['UpdateFoodTruckRequestDto', UpdateFoodTruckRequestDto],
])('%s', (_name, metatype) => {
  it('상수는 이름 30자, 소개글 200자다', () => {
    expect(FOOD_TRUCK_NAME_MAX_LENGTH).toBe(30);
    expect(FOOD_TRUCK_DESCRIPTION_MAX_LENGTH).toBe(200);
  });

  it('name·description 의 앞뒤 공백을 제거한다', async () => {
    const dto = await run(metatype, {
      name: '  타코야끼 달인  ',
      description: '  겉바속촉 타코야끼  ',
    });

    expect(dto).toBeInstanceOf(metatype);
    expect(dto.name).toBe('타코야끼 달인');
    expect(dto.description).toBe('겉바속촉 타코야끼');
  });

  it('description 을 생략하면 값이 없다(컨트롤러가 null 로 바꾼다)', async () => {
    const dto = await run(metatype, { name: '트럭' });

    expect(dto.description).toBeUndefined();
  });

  it.each<[string, unknown]>([
    ['null', null],
    ['빈 문자열', ''],
    ['공백만', '   '],
    ['줄바꿈·탭만', '\n\t '],
  ])('description 이 %s 이면 null(소개글 없음)', async (_label, value) => {
    const dto = await run(metatype, { name: '트럭', description: value });

    expect(dto.description).toBeNull();
  });

  it('description 200자는 받는다', async () => {
    const description = '가'.repeat(FOOD_TRUCK_DESCRIPTION_MAX_LENGTH);

    const dto = await run(metatype, { name: '트럭', description });

    expect(dto.description).toBe(description);
  });

  it('앞뒤 공백을 빼면 200자인 description 은 받는다', async () => {
    const description = '가'.repeat(FOOD_TRUCK_DESCRIPTION_MAX_LENGTH);

    const dto = await run(metatype, {
      name: '트럭',
      description: `  ${description}  `,
    });

    expect(dto.description).toBe(description);
  });

  it('name 30자는 받는다', async () => {
    const name = '가'.repeat(FOOD_TRUCK_NAME_MAX_LENGTH);

    const dto = await run(metatype, { name });

    expect(dto.name).toBe(name);
  });

  it('모르는 필드는 버린다', async () => {
    const dto = await run(metatype, {
      name: '트럭',
      share_slug: 'hijack0001',
    });

    expect(dto).not.toHaveProperty('share_slug');
  });

  it.each<[string, unknown]>([
    ['name 없음', {}],
    ['name 빈 문자열', { name: '' }],
    ['name 공백만', { name: '   ' }],
    ['name 31자', { name: '가'.repeat(31) }],
    ['name 숫자', { name: 123 }],
    ['name null', { name: null }],
    ['name 배열', { name: ['트럭'] }],
    ['description 201자', { name: '트럭', description: '가'.repeat(201) }],
    ['description 숫자', { name: '트럭', description: 123 }],
    ['description boolean', { name: '트럭', description: true }],
    ['description 배열', { name: '트럭', description: ['소개'] }],
    ['description 객체', { name: '트럭', description: { text: '소개' } }],
  ])('%s 이면 400', async (_label, body) => {
    await expect(run(metatype, body)).rejects.toBeInstanceOf(
      BadRequestException,
    );
  });
});
