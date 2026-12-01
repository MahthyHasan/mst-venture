import { describe, expect, it } from 'vitest';
import { parseCsv } from './csv.js';

describe('reading CSV', () => {
  it('reads plain rows, with either kind of line ending', () => {
    expect(parseCsv('a,b,c\n1,2,3\r\n4,5,6\r7,8,9')).toEqual([
      ['a', 'b', 'c'],
      ['1', '2', '3'],
      ['4', '5', '6'],
      ['7', '8', '9'],
    ]);
  });

  it('reads quoted values with commas, quotes and line breaks', () => {
    expect(parseCsv('a,"b, c","say ""hi""","two\nlines"')).toEqual([
      ['a', 'b, c', 'say "hi"', 'two\nlines'],
    ]);
  });

  it('keeps empty values and drops empty lines', () => {
    expect(parseCsv('a,,c\n\n,,\n1,2,\n')).toEqual([
      ['a', '', 'c'],
      ['1', '2', ''],
    ]);
  });

  it('ignores a byte-order mark and reads Arabic text', () => {
    expect(parseCsv('﻿sku,name_ar\nX-1,أرز سامبا')).toEqual([
      ['sku', 'name_ar'],
      ['X-1', 'أرز سامبا'],
    ]);
  });

  it('refuses a quotation mark that is never closed', () => {
    expect(() => parseCsv('a,"b\nc')).toThrow(/never closed/);
  });

  it('gives nothing for an empty file', () => {
    expect(parseCsv('')).toEqual([]);
    expect(parseCsv('\n\n')).toEqual([]);
  });
});
