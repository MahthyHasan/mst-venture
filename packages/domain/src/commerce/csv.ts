import { DomainError } from '../errors.js';

/**
 * Reads CSV text, as saved by Excel, Google Sheets and similar: commas,
 * quoted values (with "" for a quote), line breaks inside quotes, and an
 * optional byte-order mark. Lines with nothing in them are skipped.
 */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;

  const endField = () => {
    row.push(field);
    field = '';
  };
  const endRow = () => {
    endField();
    if (row.some((value) => value.trim() !== '')) rows.push(row);
    row = [];
  };

  const input = text.replace(/^﻿/, '');
  for (let i = 0; i < input.length; i++) {
    const char = input[i]!;
    if (quoted) {
      if (char === '"') {
        if (input[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          quoted = false;
        }
      } else {
        field += char;
      }
    } else if (char === '"' && field === '') {
      quoted = true;
    } else if (char === ',') {
      endField();
    } else if (char === '\n' || char === '\r') {
      if (char === '\r' && input[i + 1] === '\n') i++;
      endRow();
    } else {
      field += char;
    }
  }
  if (quoted) {
    throw new DomainError(
      'INVALID',
      'The file has a quotation mark that is never closed.',
    );
  }
  if (field !== '' || row.length > 0) endRow();
  return rows;
}
