import { describe, expect, it } from 'vitest';
import { engineeringNotes } from './fixtures/engineering-notes';
import { sanitizePlainText as access } from '../src/server/access-control/errors';
import { sanitizePlainText as capacity } from '../src/server/capacity-baseline/errors';
import { sanitizePlainText as scores } from '../src/server/cbb-trl-score/errors';
import { sanitizePlainText as comments } from '../src/server/collab-ops/errors';
import { sanitizePlainText as commercial } from '../src/server/commercial-loop/errors';
import { sanitizePlainText as pilot } from '../src/server/doc-rma-pilot/errors';

describe.each(Object.entries({ access, capacity, scores, comments, commercial, pilot }))(
  '%s plain text',
  (_module, clean) => {
    it.each(engineeringNotes)('preserves the exact engineering note %j', (body) => {
      expect(clean(body)).toBe(body);
    });
    it('keeps the visible text of formatted notes and truncated exports', () => {
      expect(clean('<b>评审</b>通过')).toBe('评审通过');
      expect(clean('<style>评审说明')).toBe('评审说明');
      expect(clean('<b>Vin<Vref，Vout>0</b>')).toBe('Vin<Vref，Vout>0');
    });
    it('preserves engineering notation, literal entities and line breaks', () => {
      expect(clean('  1 < 2 &amp; 4 > 3\r\n A\tB  ')).toBe('1 < 2 &amp; 4 > 3\r\n A\tB');
    });
    it('keeps the text of formatted notes in order', () => {
      expect(clean(' <b>阶段<i>评审</i></b>\u0007 <span title="A > B">通过</span> ')).toBe('阶段评审 通过');
    });
    it('omits non-display sections of rich text exports', () => {
      expect(clean('<style>p { color: gray }</style><p>计划</p><script type="application/json">{}</script>')).toBe('计划');
    });
  },
);
