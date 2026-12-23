import type { DataMode, ProductDataProvider } from '@pricepilot/shared';

/**
 * Provider registry: the single place that decides which data providers are
 * active. Comparison and tracking code asks the registry, never a specific
 * provider, so adding a retailer feed is a one-line registration.
 *
 * Demo mode → only providers whose source is "demo".
 * Live mode → only configured providers of real prices: authorised feeds ("live")
 * and shop pages ("scraped"). Each offer keeps its source, so the screens can say which.
 * Demo and real never mix.
 */
export class ProviderRegistry {
  private readonly providers: ProductDataProvider[] = [];

  register(provider: ProductDataProvider): this {
    if (this.providers.some((p) => p.id === provider.id)) {
      throw new Error(`Provider "${provider.id}" is already registered`);
    }
    this.providers.push(provider);
    return this;
  }

  active(mode: DataMode): ProductDataProvider[] {
    return this.providers.filter((p) =>
      mode === 'demo' ? p.source === 'demo' : (p.source === 'live' || p.source === 'scraped') && p.isConfigured(),
    );
  }
}
