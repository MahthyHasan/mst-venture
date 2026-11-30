import { readdirSync, readFileSync } from 'node:fs';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { MarketList } from './markets.js';
import { TextField } from './text-field.js';

describe('components', () => {
  it('shows each market with its state', () => {
    const html = renderToStaticMarkup(
      <MarketList
        markets={[
          {
            countryCode: 'LK',
            name: 'Sri Lanka',
            currency: 'LKR',
            currencyExponent: 2,
            timeZone: 'Asia/Colombo',
            isEnabled: false,
          },
        ]}
      />,
    );

    expect(html).toContain('Sri Lanka');
    expect(html).toContain('Not open yet');
  });

  it('has an empty state', () => {
    expect(renderToStaticMarkup(<MarketList markets={[]} />)).toContain(
      'No markets are set up',
    );
  });

  it('links an input to its error message', () => {
    const html = renderToStaticMarkup(
      <TextField id="phone" label="Phone" error="Required" />,
    );

    expect(html).toContain('for="phone"');
    expect(html).toContain('aria-invalid="true"');
    expect(html).toContain('aria-describedby="phone-message"');
  });
});

describe('right-to-left support', () => {
  // Use start and end utilities (ms-, pe-, text-start) so layouts mirror.
  const physical =
    /(?<![\w-])(?:-?m[lr]-|p[lr]-|text-(?:left|right)\b|(?:left|right)-\d|rounded-[lr]-|border-[lr]\b)/;

  const sources = readdirSync(new URL('.', import.meta.url)).filter(
    (name) => name.endsWith('.tsx') && !name.endsWith('.spec.tsx'),
  );

  it.each(sources)('%s uses no left or right classes', (name) => {
    const source = readFileSync(new URL(name, import.meta.url), 'utf8');

    expect(source.match(physical)?.[0]).toBeUndefined();
  });
});
