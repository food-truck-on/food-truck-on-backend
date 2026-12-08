import {
  buildShareUrl,
  generateShareSlug,
  SHARE_SLUG_LENGTH,
} from './share-url.js';

describe('generateShareSlug', () => {
  it('소문자+숫자 10자를 만든다', () => {
    for (let i = 0; i < 50; i += 1) {
      expect(generateShareSlug()).toMatch(/^[a-z0-9]{10}$/);
    }
    expect(SHARE_SLUG_LENGTH).toBe(10);
  });

  it('호출마다 다른 값을 만든다', () => {
    const slugs = new Set(Array.from({ length: 100 }, generateShareSlug));

    expect(slugs.size).toBe(100);
  });
});

describe('buildShareUrl', () => {
  it('redirect URI 의 origin 에 /t/{slug} 를 붙인다', () => {
    expect(
      buildShareUrl('https://app.example.com/login/callback', 'a1b2c3d4e5'),
    ).toBe('https://app.example.com/t/a1b2c3d4e5');
  });

  it('포트는 유지하고 경로·쿼리·해시는 버린다', () => {
    expect(
      buildShareUrl('http://localhost:5173/login/callback?x=1#y', 'abc'),
    ).toBe('http://localhost:5173/t/abc');
  });
});
