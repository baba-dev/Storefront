import Dexie, { type Table } from 'dexie';

/**
 * Offline scaffolding, not a payment/order authority.
 * All scoped data MUST be cleared when the user logs out or changes organizations.
 * Pending financial operations require explicit PR-A authorization and conflict rules.
 */
export type CatalogCacheRecord = {
  key: string; accountId: string; organizationId: string; storeId: string;
  variantId: string; name: string; barcode?: string; priceMinor: number;
  currency: string; updatedAt: number;
};
export type CartDraftRecord = {
  key: string; accountId: string; organizationId: string; storeId: string;
  registerId: string; dataJson: string; updatedAt: number;
};
class StorefrontOfflineDB extends Dexie {
  catalog!: Table<CatalogCacheRecord, string>;
  drafts!: Table<CartDraftRecord, string>;
  constructor() {
    super('storefront-offline');
    this.version(1).stores({
      catalog: 'key, accountId, organizationId, storeId, variantId, barcode',
      drafts: 'key, accountId, organizationId, storeId, registerId',
    });
  }
}
export const offlineDB = new StorefrontOfflineDB();

export async function purgeOfflineAccount(accountId: string): Promise<void> {
  await offlineDB.transaction('rw', offlineDB.catalog, offlineDB.drafts, async () => {
    await offlineDB.catalog.where('accountId').equals(accountId).delete();
    await offlineDB.drafts.where('accountId').equals(accountId).delete();
  });
}

/** Purge all local merchant state for security-sensitive global logout. */
export async function purgeAllOfflineData(): Promise<void> {
  await Promise.all([offlineDB.catalog.clear(), offlineDB.drafts.clear()]);
}
