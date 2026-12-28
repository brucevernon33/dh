import sharp from 'sharp';
import { describe, expect, it } from 'vitest';
import { makeCopy } from './copy.ts';
import { domainRecord, findIcons, hasDomainRecord } from './website.ts';

const picture = () =>
  sharp({ create: { width: 600, height: 300, channels: 3, background: '#aa2244' } });

describe('a copy of an image', () => {
  it('is a small WebP without location data (rule 26.8)', async () => {
    const source = await picture()
      .withExif({ IFD3: { GPSLatitude: '12/1 58/1 0/1', GPSLatitudeRef: 'N' } })
      .jpeg()
      .toBuffer();
    expect((await sharp(source).metadata()).exif).toBeDefined();
    const copy = await makeCopy(source, 'cover');
    const data = await sharp(copy).metadata();
    expect(data).toMatchObject({ format: 'webp', width: 256, height: 256 });
    expect(data.exif).toBeUndefined();
  });

  it('refuses other formats and large files (rule 26.6)', async () => {
    const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="9" height="9"/>');
    const gif = await picture().gif().toBuffer();
    for (const content of [svg, gif, Buffer.from('text')]) {
      await expect(makeCopy(content, 'cover')).rejects.toThrow('PNG, JPEG or WebP');
    }
    for (const content of [Buffer.alloc(0), Buffer.alloc(2 * 1024 * 1024 + 1)]) {
      await expect(makeCopy(content, 'cover')).rejects.toThrow('less than 2 MB');
    }
  });
});

describe('the logo of a website', () => {
  it('comes from the icons of the page', () => {
    const html = `<head><link rel="icon" href="/a.svg"><link rel='shortcut icon' href='/b.png?x=1&amp;y=2'>
      <link href=touch.png rel=apple-touch-icon><link rel="stylesheet" href="/c.png">
      <link rel="icon" href="javascript:alert(1)"></head>`;
    expect(findIcons(html, 'https://acme.example/en/')).toEqual([
      'https://acme.example/en/touch.png',
      'https://acme.example/b.png?x=1&y=2',
      'https://acme.example/apple-touch-icon.png',
    ]);
  });

  it('needs the record of this organisation (rule 26.4)', async () => {
    const record = domainRecord('one', 'https://www.acme.example/page');
    expect(record).toEqual({ name: '_dh.acme.example', value: 'dh-organisation=one' });
    const answer = (value: string) => ({ resolveText: async () => [['other'], [value]] });
    expect(await hasDomainRecord(record, answer('dh-organisation=one'))).toBe(true);
    expect(await hasDomainRecord(record, answer('dh-organisation=two'))).toBe(false);
    const missing = { resolveText: () => Promise.reject(new Error('ENOTFOUND')) };
    expect(await hasDomainRecord(record, missing)).toBe(false);
  });
});
