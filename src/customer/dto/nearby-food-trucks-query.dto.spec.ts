import { BadRequestException, ValidationPipe } from '@nestjs/common';
import { NearbyFoodTrucksQueryDto } from './nearby-food-trucks-query.dto.js';

/** 전역 파이프(app.setup.ts)와 같은 설정 */
const pipe = new ValidationPipe({ whitelist: true, transform: true });

/** Express 가 넘기는 것처럼 문자열 값으로 검증한다. */
function run(
  query: Record<string, unknown>,
): Promise<NearbyFoodTrucksQueryDto> {
  return pipe.transform(query, {
    type: 'query',
    metatype: NearbyFoodTrucksQueryDto,
  }) as Promise<NearbyFoodTrucksQueryDto>;
}

const valid = { lat: '37.5', lng: '127.0012345', radius: '1500' };

describe('NearbyFoodTrucksQueryDto', () => {
  it('문자열 쿼리를 숫자로 바꾼다', async () => {
    const dto = await run(valid);

    expect(dto).toBeInstanceOf(NearbyFoodTrucksQueryDto);
    expect(dto).toEqual({ lat: 37.5, lng: 127.0012345, radius: 1500 });
  });

  it('radius 를 생략하면 1000', async () => {
    const dto = await run({ lat: '37', lng: '-127' });

    expect(dto).toEqual({ lat: 37, lng: -127, radius: 1000 });
  });

  it.each([
    ['lat', '-90'],
    ['lat', '90'],
    ['lng', '-180'],
    ['lng', '180'],
    ['radius', '100'],
    ['radius', '5000'],
  ])('경계값 %s=%s 는 통과한다', async (key, value) => {
    await expect(run({ ...valid, [key]: value })).resolves.toBeInstanceOf(
      NearbyFoodTrucksQueryDto,
    );
  });

  it('모르는 쿼리는 버린다', async () => {
    const dto = await run({ ...valid, extra: 'x' });

    expect(dto).not.toHaveProperty('extra');
  });

  it.each([
    ['lat 누락', { lng: '127' }],
    ['lng 누락', { lat: '37' }],
    ['lat 빈 문자열', { ...valid, lat: '' }],
    ['lat 공백', { ...valid, lat: ' ' }],
    ['lat 앞뒤 공백', { ...valid, lat: ' 37.5' }],
    ['lat 문자', { ...valid, lat: 'abc' }],
    ['lat NaN', { ...valid, lat: 'NaN' }],
    ['lat Infinity', { ...valid, lat: 'Infinity' }],
    ['lat 1e999', { ...valid, lat: '1e999' }],
    ['lat 지수 표기', { ...valid, lat: '3.75e1' }],
    ['lat 소수점 뒤 숫자 없음', { ...valid, lat: '37.' }],
    ['lat 소수점 앞 숫자 없음', { ...valid, lat: '.5' }],
    ['lat + 부호', { ...valid, lat: '+37.5' }],
    ['lat 아주 긴 숫자(Infinity)', { ...valid, lat: '9'.repeat(400) }],
    ['lat 90 초과', { ...valid, lat: '90.0000001' }],
    ['lat -90 미만', { ...valid, lat: '-91' }],
    ['lng 180 초과', { ...valid, lng: '180.5' }],
    ['lng -180 미만', { ...valid, lng: '-181' }],
    ['lat 여러 번(배열)', { ...valid, lat: ['37', '38'] }],
    ['radius 99', { ...valid, radius: '99' }],
    ['radius 5001', { ...valid, radius: '5001' }],
    ['radius 소수', { ...valid, radius: '1000.5' }],
    ['radius 1000.0', { ...valid, radius: '1000.0' }],
    ['radius 빈 문자열', { ...valid, radius: '' }],
    ['radius 문자', { ...valid, radius: 'abc' }],
  ])('%s 는 400', async (_name, query) => {
    await expect(run(query)).rejects.toBeInstanceOf(BadRequestException);
  });
});
