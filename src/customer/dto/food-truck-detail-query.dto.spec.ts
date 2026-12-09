import { BadRequestException, ValidationPipe } from '@nestjs/common';
import {
  COORDINATE_PAIR_MESSAGE,
  FoodTruckDetailQueryDto,
} from './food-truck-detail-query.dto.js';

/** 전역 파이프(app.setup.ts)와 같은 설정 */
const pipe = new ValidationPipe({ whitelist: true, transform: true });

/** Express 가 넘기는 것처럼 문자열 값으로 검증한다. */
function run(query: Record<string, unknown>): Promise<FoodTruckDetailQueryDto> {
  return pipe.transform(query, {
    type: 'query',
    metatype: FoodTruckDetailQueryDto,
  }) as Promise<FoodTruckDetailQueryDto>;
}

const valid = { lat: '37.5', lng: '127.0012345' };

describe('FoodTruckDetailQueryDto', () => {
  it('lat·lng 를 둘 다 보내면 숫자로 바꾼다', async () => {
    const dto = await run(valid);

    expect(dto).toBeInstanceOf(FoodTruckDetailQueryDto);
    expect(dto).toEqual({ lat: 37.5, lng: 127.0012345 });
  });

  it('둘 다 없으면 통과하고 값이 없다', async () => {
    const dto = await run({});

    expect(dto.lat).toBeUndefined();
    expect(dto.lng).toBeUndefined();
  });

  it('모르는 쿼리는 버린다', async () => {
    const dto = await run({ ...valid, extra: 'x' });

    expect(dto).not.toHaveProperty('extra');
  });

  it.each([
    ['lat', '-90'],
    ['lat', '90'],
    ['lng', '-180'],
    ['lng', '180'],
  ])('경계값 %s=%s 는 통과한다', async (key, value) => {
    await expect(run({ ...valid, [key]: value })).resolves.toBeInstanceOf(
      FoodTruckDetailQueryDto,
    );
  });

  it.each([
    ['lat 만', { lat: '37.5' }],
    ['lng 만', { lng: '127' }],
  ])('%s 보내면 400 (함께 보내야 함)', async (_name, query) => {
    const promise = run(query);

    await expect(promise).rejects.toBeInstanceOf(BadRequestException);
    await expect(promise).rejects.toMatchObject({
      response: { message: expect.arrayContaining([COORDINATE_PAIR_MESSAGE]) },
    });
  });

  it.each([
    ['lat 빈 문자열', { ...valid, lat: '' }],
    ['lng 빈 문자열만', { lng: '' }],
    ['lat 공백', { ...valid, lat: ' ' }],
    ['lat 문자', { ...valid, lat: 'abc' }],
    ['lat NaN', { ...valid, lat: 'NaN' }],
    ['lat Infinity', { ...valid, lat: 'Infinity' }],
    ['lat 1e999', { ...valid, lat: '1e999' }],
    ['lat 지수 표기', { ...valid, lat: '3.75e1' }],
    ['lat 소수점 뒤 숫자 없음', { ...valid, lat: '37.' }],
    ['lng 소수점 앞 숫자 없음', { ...valid, lng: '.5' }],
    ['lat + 부호', { ...valid, lat: '+37.5' }],
    ['lat 90 초과', { ...valid, lat: '90.0000001' }],
    ['lat -90 미만', { ...valid, lat: '-91' }],
    ['lng 180 초과', { ...valid, lng: '180.5' }],
    ['lng -180 미만', { ...valid, lng: '-181' }],
    ['lat 여러 번(배열)', { ...valid, lat: ['37', '38'] }],
  ])('%s 는 400', async (_name, query) => {
    await expect(run(query)).rejects.toBeInstanceOf(BadRequestException);
  });
});
