import { bestAmount, formatMoney, type LiveProductView } from '@pricepilot/shared';

/** A target worth mentioning, with the price that reached it. */
export interface Reached {
  productId: string;
  reachedAt: string;
  name: string;
  price: number;
  target: number;
  shop: string;
  /** Checked by the live client: https, and at the shop it claims to be. */
  url: string;
  beforeDelivery: boolean;
}

export interface AlertMessage {
  id: string;
  title: string;
  message: string;
  /** The shop's page. Null when it's about several products. */
  url: string | null;
}

/** More than this at once become a single notification. */
export const MAX_SEPARATE = 3;
const MAX_NAME = 80;
const ID_PREFIX = 'target:';

/** Page titles are only ever shown as plain text: one line, and not too long. */
function tidyName(name: string | null): string {
  const text = (name ?? '').replace(/[\p{Cc}\p{Cf}\s]+/gu, ' ').trim() || 'A product you’re comparing';
  const letters = [...text];
  return letters.length > MAX_NAME ? `${letters.slice(0, MAX_NAME - 1).join('').trimEnd()}…` : text;
}

/** Null unless the target has been reached and a price that can be bought now still meets it. */
export function reachedTarget(view: LiveProductView): Reached | null {
  const { target } = view;
  const price = bestAmount(view);
  if (!target?.reachedAt || price === null || price > target.amount) return null;
  const offer = view.ranked.find((o) => o.isCheapest)!;
  return {
    productId: view.id,
    reachedAt: target.reachedAt,
    name: tidyName(view.name),
    price,
    target: target.amount,
    shop: offer.retailerName,
    url: offer.url,
    beforeDelivery: view.beforeDelivery,
  };
}

/** One each for a few. One between them for many, so the screen isn't filled. */
export function messagesFor(reached: readonly Reached[]): { about: Reached[]; message: AlertMessage }[] {
  if (reached.length > MAX_SEPARATE) {
    const [first, second] = reached;
    return [
      {
        about: [...reached],
        message: {
          id: `${ID_PREFIX}several:${reached.map((r) => r.reachedAt).sort().at(-1)}`,
          title: `${reached.length} products reached your target price`,
          message: `${first!.name}\n${second!.name}\nand ${reached.length - 2} more. Open PricePilot to see them.`,
          url: null,
        },
      },
    ];
  }
  return reached.map((r) => ({
    about: [r],
    message: {
      id: `${ID_PREFIX}${r.productId}:${r.reachedAt}`,
      title: `Target reached: ${formatMoney(r.price)} at ${r.shop}`,
      message: `${r.name}\nYour target was ${formatMoney(r.target)}. ${r.beforeDelivery ? 'Before delivery.' : 'Including delivery.'}`,
      url: r.url,
    },
  }));
}

const linkKey = (id: string) => `alertLink:${id}`;

/** Resolves to whether Chrome accepted it. */
export async function showNotification({ id, title, message, url }: AlertMessage): Promise<boolean> {
  try {
    if ((await chrome.notifications.getPermissionLevel()) !== 'granted') return false;
    // Saved first, so a quick click finds it. Only for this Chrome session, like everything about a visit.
    if (url) await chrome.storage.session.set({ [linkKey(id)]: url });
    await chrome.notifications.create(id, {
      type: 'basic',
      iconUrl: chrome.runtime.getURL('icons/icon-128.png'),
      title,
      message,
    });
    return true;
  } catch {
    await forgetNotification(id).catch(() => {});
    return false;
  }
}

export async function forgetNotification(id: string): Promise<void> {
  if (id.startsWith(ID_PREFIX)) await chrome.storage.session.remove(linkKey(id));
}

/** Open the shop's page. A second click, or one after the link has gone, only closes it. */
export async function openNotification(id: string): Promise<void> {
  if (!id.startsWith(ID_PREFIX)) return;
  const key = linkKey(id);
  const url: unknown = (await chrome.storage.session.get(key))[key];
  await forgetNotification(id);
  await chrome.notifications.clear(id);
  if (typeof url !== 'string' || !url.startsWith('https://')) return;
  // With no window open there's nowhere to put a tab.
  await chrome.tabs.create({ url }).catch(() => chrome.windows.create({ url }));
}
