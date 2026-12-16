import { describe, expect, it } from 'vitest';
import { parseCachedRow } from '../../src/idempotency.js';

describe('cached idempotency response parsing', () => {
  it('revives only explicitly declared date fields', () => {
    const value = parseCachedRow<{
      id: string;
      organizationId: string;
      status: string;
      createdAt: Date;
      startedAt: string;
    }>(
      JSON.stringify({
        id: 'row-1',
        organizationId: 'org-1',
        status: 'posted',
        createdAt: '2026-02-01T10:00:00.000Z',
        startedAt: 'keep-as-text',
      }),
      'org-1',
      ['createdAt'],
    );

    expect(value?.createdAt).toBeInstanceOf(Date);
    expect(value?.startedAt).toBe('keep-as-text');
  });

  it('rejects invalid declared date fields and rows from another organization', () => {
    expect(
      parseCachedRow(
        JSON.stringify({
          id: 'row-1',
          organizationId: 'org-1',
          status: 'posted',
          createdAt: 'not-a-date',
        }),
        'org-1',
        ['createdAt'],
      ),
    ).toBeNull();
    expect(
      parseCachedRow(
        JSON.stringify({ id: 'row-1', organizationId: 'org-2', status: 'posted' }),
        'org-1',
      ),
    ).toBeNull();
  });
});
