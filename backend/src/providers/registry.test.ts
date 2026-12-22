import { describe, expect, it } from 'vitest';
import type { ProductDataProvider, PriceSource } from '@pricepilot/shared';
import { ProviderRegistry } from './registry';

const fake = (id: string, source: PriceSource, configured = true): ProductDataProvider => ({
  id,
  source,
  retailers: ['currys'],
  isConfigured: () => configured,
  findOffers: async () => [],
});

describe('ProviderRegistry', () => {
  const registry = new ProviderRegistry()
    .register(fake('mock', 'demo'))
    .register(fake('awin', 'live', true))
    .register(fake('amazon', 'live', false));

  it('demo mode uses only demo providers', () => {
    expect(registry.active('demo').map((p) => p.id)).toEqual(['mock']);
  });

  it('live mode uses only configured live providers — never demo data', () => {
    expect(registry.active('live').map((p) => p.id)).toEqual(['awin']);
  });

  it('rejects duplicate provider ids', () => {
    expect(() => new ProviderRegistry().register(fake('x', 'demo')).register(fake('x', 'demo'))).toThrow();
  });
});
