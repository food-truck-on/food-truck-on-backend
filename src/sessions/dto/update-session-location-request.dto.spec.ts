import { BadRequestException, ValidationPipe } from '@nestjs/common';
import { UpdateSessionLocationRequestDto } from './update-session-location-request.dto.js';

/** 전역 파이프(app.setup.ts)와 같은 설정 */
const pipe = new ValidationPipe({ whitelist: true, transform: true });

function run(body: unknown): Promise<UpdateSessionLocationRequestDto> {
  return pipe.transform(body, {
    type: 'body',
    metatype: UpdateSessionLocationRequestDto,
  }) as Promise<UpdateSessionLocationRequestDto>;
}

const valid = {
  location_id: 1,
  latitude: 37.1234567,
  longitude: 127.1234567,
  location_label: '행복아파트 정문 앞',
  open_time: '11:00',
  close_time: '20:00',
};

describe('UpdateSessionLocationRequestDto', () => {
  it('올바른 본문은 그대로 통과한다', async () => {
    await expect(run(valid)).resolves.toMatchObject(valid);
  });

  it('location_label 은 앞뒤 공백을 제거한다', async () => {
    const dto = await run({ ...valid, location_label: '  정문 앞  ' });

    expect(dto.location_label).toBe('정문 앞');
  });

  it('선택 필드(location_id·open_time·close_time)를 생략해도 통과하고 undefined 다', async () => {
    const dto = await run({
      latitude: 1,
      longitude: 2,
      location_label: '직접 입력',
    });

    expect(dto.location_id).toBeUndefined();
    expect(dto.open_time).toBeUndefined();
    expect(dto.close_time).toBeUndefined();
  });

  it('선택 필드에 null 을 주면 통과하고 null 로 남는다', async () => {
    const dto = await run({
      ...valid,
      location_id: null,
      open_time: null,
      close_time: null,
    });

    expect(dto.location_id).toBeNull();
    expect(dto.open_time).toBeNull();
    expect(dto.close_time).toBeNull();
  });

  it('whitelist 밖 필드는 지운다', async () => {
    const dto = await run({ ...valid, status: 'closed', food_truck_id: 9 });

    expect(dto).not.toHaveProperty('status');
    expect(dto).not.toHaveProperty('food_truck_id');
  });

  it.each<[string, number]>([
    ['위도 -90', -90],
    ['위도 90', 90],
  ])('%s 경계는 통과한다', async (_label, latitude) => {
    await expect(run({ ...valid, latitude })).resolves.toBeDefined();
  });

  it.each<[string, number]>([
    ['경도 -180', -180],
    ['경도 180', 180],
  ])('%s 경계는 통과한다', async (_label, longitude) => {
    await expect(run({ ...valid, longitude })).resolves.toBeDefined();
  });

  it('location_label 100자는 통과한다', async () => {
    await expect(
      run({ ...valid, location_label: '가'.repeat(100) }),
    ).resolves.toBeDefined();
  });

  it.each(['00:00', '23:59', '09:05', '12:30'])(
    '시간 %s 는 통과한다',
    async (time) => {
      await expect(
        run({ ...valid, open_time: time, close_time: time }),
      ).resolves.toBeDefined();
    },
  );

  it('close_time 이 open_time 보다 일러도(자정 넘는 영업) 통과한다', async () => {
    await expect(
      run({ ...valid, open_time: '18:00', close_time: '02:00' }),
    ).resolves.toBeDefined();
  });

  it.each<[string, Record<string, unknown>]>([
    ['location_id 0', { location_id: 0 }],
    ['location_id 음수', { location_id: -1 }],
    ['location_id 소수', { location_id: 1.5 }],
    ['location_id 문자열', { location_id: '1' }],
    ['location_id boolean', { location_id: true }],
    ['latitude 누락', { latitude: undefined }],
    ['latitude null', { latitude: null }],
    ['latitude 문자열', { latitude: '37.1' }],
    ['latitude -90.0001', { latitude: -90.0001 }],
    ['latitude 90.0001', { latitude: 90.0001 }],
    ['latitude NaN', { latitude: Number.NaN }],
    ['longitude 누락', { longitude: undefined }],
    ['longitude -180.0001', { longitude: -180.0001 }],
    ['longitude 180.0001', { longitude: 180.0001 }],
    ['longitude Infinity', { longitude: Number.POSITIVE_INFINITY }],
    ['location_label 누락', { location_label: undefined }],
    ['location_label null', { location_label: null }],
    ['location_label 빈 문자열', { location_label: '' }],
    ['location_label 공백만', { location_label: '   ' }],
    ['location_label 101자', { location_label: '가'.repeat(101) }],
    ['location_label 숫자', { location_label: 123 }],
    ['open_time 24:00', { open_time: '24:00' }],
    ['open_time 9:00', { open_time: '9:00' }],
    ['open_time 12:60', { open_time: '12:60' }],
    ['open_time 초 포함', { open_time: '12:00:00' }],
    ['open_time 빈 문자열', { open_time: '' }],
    ['open_time 숫자', { open_time: 1100 }],
    ['close_time 24:00', { close_time: '24:00' }],
    ['close_time 9:00', { close_time: '9:00' }],
    ['close_time 12:60', { close_time: '12:60' }],
    ['close_time 앞뒤 공백', { close_time: ' 12:00' }],
  ])('%s 이면 400', async (_label, override) => {
    await expect(run({ ...valid, ...override })).rejects.toBeInstanceOf(
      BadRequestException,
    );
  });
});
