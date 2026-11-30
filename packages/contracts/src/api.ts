/**
 * Shared API result shape. PR-B imports these types from @storefront/contracts
 * rather than duplicating financial DTOs in the browser.
 * API responses must be treated as untrusted until parsed/validated.
 */
export type ApiEnvelope<T>={data:T};
export type ApiPage<T>={data:T[];page:{cursor:string|null}};
export type ApiErrorEnvelope={error:{code:string;message:string;details:unknown[]}};
export type MerchantRole='owner'|'manager'|'cashier'|'inventory';
export type MoneyMinor=number;
export type UnixSeconds=number;
export type MemberOrg={organizationId:string;name:string;role:MerchantRole};
export type AuthSession={
 id:string;email:string;organizationId:string;role:MerchantRole;
 csrfToken:string;emailVerified?:boolean;organizations?:MemberOrg[];
 storeId?:string;registerId?:string;
};
export type Store={id:string;name:string;timezone:string;createdAt:UnixSeconds};
export type Register={id:string;storeId:string;name:string};
export type Category={id:string;name:string};
export type ProductSummary={
 id:string;name:string;status:'active'|'archived';
 categoryId:string|null;imageAssetId?:string|null;createdAt:UnixSeconds;
 variantId:string|null;variantName:string|null;sku:string|null;
 barcode:string|null;priceMinor:MoneyMinor|null;
 taxRateBps?:number|null;taxMode?:'exclusive'|'inclusive';currency:string|null;stock:number|null;
};
export type Variant={
 id:string;productId:string;name:string;sku:string|null;barcode:string|null;
 priceMinor:MoneyMinor;costMinor?:MoneyMinor;taxRateBps:number;taxMode?:'exclusive'|'inclusive';
 currency:string;trackStock:boolean|number;
};
export type StockBalance={
 storeId:string;variantId:string;name:string;sku:string|null;
 quantity:number;version:number;priceMinor:MoneyMinor;
};
export type Customer={id:string;name:string;email:string|null;phone:string|null;notes:string|null;createdAt?:UnixSeconds};
export type RegisterSession={
 id:string;registerId:string;openedAt:UnixSeconds;openingCashMinor:MoneyMinor;
 closedAt?:UnixSeconds|null;closingCashMinor?:MoneyMinor|null;
};
export type SaleTenderMethod='cash'|'external_card'|'manual_upi';
export type SaleReceipt={
 id:string;status:'completed';currency:string;
 subtotalMinor:MoneyMinor;discountMinor:MoneyMinor;taxMinor:MoneyMinor;totalMinor:MoneyMinor;
 changeMinor:MoneyMinor;storeId:string;paymentMethod:SaleTenderMethod;
 paymentVerification:'cashier_attested';createdAt:UnixSeconds;
};
export type SaleOrderSummary={
 id:string;storeId:string;registerSessionId:string|null;customerId?:string|null;
 status:string;currency:string;subtotalMinor:MoneyMinor;
 discountMinor:MoneyMinor;taxMinor:MoneyMinor;totalMinor:MoneyMinor;createdAt:UnixSeconds;
};
export type SaleOrderLine={
 id:string;variantId:string|null;name:string;sku:string|null;quantity:number;
 unitPriceMinor:MoneyMinor;discountMinor:MoneyMinor;taxMinor:MoneyMinor;totalMinor:MoneyMinor;
 taxMode?:'exclusive'|'inclusive';taxableMinor?:MoneyMinor;returnedQuantity?:number;
};
export type SaleOrderDetail=SaleOrderSummary&{
 cashierId:string;items:SaleOrderLine[];
 payments:Array<{id:string;method:SaleTenderMethod;amountMinor:MoneyMinor;status:string;
  verification?:'cashier_attested'|'provider_verified';attestedByUserId?:string|null}>;
};
export type SalesSummary={
 orderCount:number;grossSalesMinor:MoneyMinor;taxMinor:MoneyMinor;
 refundedMinor:MoneyMinor;netSalesMinor:MoneyMinor;refundedTaxMinor?:MoneyMinor;netTaxMinor?:MoneyMinor;
};
export type PlanSummary={
 plan:'free'|'pro'|'business';
 limits:{stores:number;registers:number;products:number};
 usage:{stores:number;registers:number;products:number};
 providerConnected:false;
};
export type WooStatus={
 id:string;status:string;siteUrl:string;createdAt:UnixSeconds;
 pendingWebhookEvents:number;lastSyncAt:UnixSeconds|null;
 fieldOwnership:{catalog:'woocommerce';physicalStock:'storefront'};
 fulfillmentStoreId:string|null;
};
export type PurchaseOrderLine={
 id:string;variantId:string;name?:string;quantity:number;
 receivedQuantity:number;unitCostMinor:MoneyMinor;
};
export type PurchaseOrder={
 id:string;storeId:string;supplierId:string;status:'ordered'|'partial'|'received'|'cancelled';
 createdAt:UnixSeconds;items:PurchaseOrderLine[];
};
