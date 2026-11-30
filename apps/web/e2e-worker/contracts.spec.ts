import { expect, request as newRequest, test } from '@playwright/test';
import { checkoutPayload, createStockedVariant, get, openRegister, post, registerMerchant } from './support';

test.describe('real HTTP contract gates · local Wrangler + D1 (no network mocks)', () => {
  test('tenant boundaries, anonymous access, CSRF and customer attribution', async ({ request }) => {
    // A second APIRequestContext has its own cookie jar.
    const outsider = await newRequest.newContext({ baseURL: 'http://localhost:8787' });
    try {
      expect((await request.get('/api/v1/orders')).status()).toBe(401);
      const owner = await registerMerchant(request, 'Tenant A');
      const other = await registerMerchant(outsider, 'Tenant B');
      const me = await get<{data:{organizationId:string;csrfToken:string}}>(request, '/auth/me');
      expect(me.data.organizationId).toBe(owner.organizationId);
      expect(me.data.csrfToken).toBe(owner.csrfToken);
      const noCsrf = await request.post('/api/v1/categories', { data: {name: 'Unauthorized change'} });
      expect(noCsrf.status()).toBe(403);

      const variant = await createStockedVariant(request, owner, 2);
      const foreignInventory = await post<{error:{code:string}}>(outsider, '/inventory/adjustments', {
        storeId: owner.storeId, variantId: variant, delta: 1, reason: 'Cross-tenant exploit attempt',
      }, other, 404);
      expect(foreignInventory.error.code).toBe('NOT_FOUND');

      const local = await post<{data:{id:string}}>(request, '/customers', {name: 'Own Customer'}, owner);
      const foreign = await post<{data:{id:string}}>(outsider, '/customers', {name: 'Foreign Customer'}, other);
      const shift = await openRegister(request, owner);
      const crossSale = checkoutPayload(shift, variant);
      const rejected = await post<{error:{code:string}}>(request, '/checkout', {
        ...crossSale, customerId: foreign.data.id,
      }, owner, 404, crossSale.idempotencyKey);
      expect(rejected.error.code).toBe('CUSTOMER_NOT_FOUND');
      const ownSale = checkoutPayload(shift, variant);
      const confirmed = await post<{data:{id:string;status:string}}>(request, '/checkout', {
        ...ownSale, customerId: local.data.id,
      }, owner, 201, ownSale.idempotencyKey);
      expect(confirmed.data.status).toBe('completed');
      const detail = await get<{data:{customerId:string}}>(request, '/orders/' + confirmed.data.id);
      expect(detail.data.customerId).toBe(local.data.id);
      const foreignRead = await get<{error:{code:string}}>(outsider, '/orders/' + confirmed.data.id, 404);
      expect(foreignRead.error.code).toBe('NOT_FOUND');
    } finally { await outsider.dispose(); }
  });

  test('last-unit concurrency, duplicate replay and changed idempotency payload', async ({ request }) => {
    const owner = await registerMerchant(request, 'Last Unit');
    const variant = await createStockedVariant(request, owner, 1);
    const shift = await openRegister(request, owner);
    const first = checkoutPayload(shift, variant);
    const second = checkoutPayload(shift, variant);
    const send = (body: typeof first) => request.post('/api/v1/checkout', {
      data: body,
      headers: { 'x-csrf-token': owner.csrfToken, 'idempotency-key': body.idempotencyKey },
    });
    const [responseA,responseB] = await Promise.all([send(first),send(second)]);
    const responses = [responseA,responseB];
    expect(responses.map(r => r.status()).sort()).toEqual([201,409]);
    const successIndex = responses.findIndex(r => r.status() === 201);
    const winner = successIndex === 0 ? first : second;
    const winningSale = (await responses[successIndex]!.json()).data;
    const failure = (await responses[1-successIndex]!.json()).error;
    expect(failure.code).toBe('STOCK_CONFLICT');
    const replay = await send(winner);
    expect(replay.status()).toBe(200);
    expect((await replay.json()).data.id).toBe(winningSale.id);
    const modified = await send({...winner,lines:[{variantId:variant,quantity:2}]});
    expect(modified.status()).toBe(409);
    expect((await modified.json()).error.code).toBe('DUPLICATE_IDEMPOTENCY_CONFLICT');
    const stock = await get<{data:Array<{variantId:string;quantity:number}>}>(request, '/inventory?storeId='+owner.storeId);
    expect(stock.data.find(v=>v.variantId===variant)?.quantity).toBe(0);
    const orders = await get<{data:Array<{id:string}>}>(request, '/orders?storeId='+owner.storeId);
    expect(orders.data.map(o=>o.id)).toEqual([winningSale.id]);
  });

  test('partial return, refund caps, restock ledger and cash reconciliation', async ({ request }) => {
    const owner = await registerMerchant(request, 'Refund Control');
    const variant = await createStockedVariant(request, owner, 2);
    const shift = await openRegister(request, owner, 10000);
    const sale = checkoutPayload(shift, variant, 2);
    const purchased = await post<{data:{id:string;totalMinor:number}}>(request, '/checkout',
      sale, owner, 201, sale.idempotencyKey);
    expect(purchased.data.totalMinor).toBe(5000);
    const detail = await get<{data:{items:Array<{id:string}>}}>(request, '/orders/'+purchased.data.id);
    const itemId = detail.data.items[0]?.id;
    expect(itemId).toBeTruthy();
    const key=crypto.randomUUID();
    const refundPayload = {
      idempotencyKey:key,registerSessionId:shift,
      reason: 'One item returned by customer', method: 'cash',
      items: [{orderItemId:itemId,quantity:1,restock:true}],
    };
    const firstRefund = await post<{data:{id:string;amountMinor:number;refundVerification:string}}>(
      request, '/orders/'+purchased.data.id+'/returns', refundPayload, owner,201,key);
    expect(firstRefund.data.amountMinor).toBe(2500);
    expect(firstRefund.data.refundVerification).toBe('cashier_attested');
    const replay = await post<{data:{id:string}}>(request, '/orders/'+purchased.data.id+'/returns',refundPayload,owner,200,key);
    expect(replay.data.id).toBe(firstRefund.data.id);
    const excessKey=crypto.randomUUID();
    const excess = await request.post('/api/v1/orders/'+purchased.data.id+'/returns', {
      data:{...refundPayload,idempotencyKey:excessKey,items:[{orderItemId:itemId,quantity:2,restock:true}]},
      headers:{'x-csrf-token':owner.csrfToken,'idempotency-key':excessKey},
    });
    expect(excess.status()).toBe(409);
    const stock = await get<{data:Array<{variantId:string;quantity:number}>}>(
      request,'/inventory?storeId='+owner.storeId);
    expect(stock.data.find(v=>v.variantId===variant)?.quantity).toBe(1);

    const expected = await get<{data:{expectedCashMinor:number}}>(
      request,'/register-sessions/'+shift+'/summary');
    expect(expected.data.expectedCashMinor).toBe(12500);
    await post(request,'/register-sessions/'+shift+'/close',{closingCashMinor:12500},owner,200);
    const final = await get<{data:{expectedCashMinor:number;cashDifferenceMinor:number}}>(
      request,'/register-sessions/'+shift+'/summary');
    expect(final.data.expectedCashMinor).toBe(12500);
    expect(final.data.cashDifferenceMinor).toBe(0);
  });

  test('closed shifts reject new sales and logout revokes the session', async ({ request }) => {
    const owner = await registerMerchant(request, 'Session Control');
    const variant = await createStockedVariant(request, owner, 1);
    const shift = await openRegister(request, owner);
    await post(request,'/register-sessions/'+shift+'/close',{closingCashMinor:10000},owner,200);
    const payload=checkoutPayload(shift,variant);
    const closed = await post<{error:{code:string}}>(request,'/checkout',payload,
      owner,409,payload.idempotencyKey);
    expect(closed.error.code).toBe('SESSION_CLOSED');
    await post(request,'/auth/logout',{},owner,200);
    expect((await request.get('/api/v1/orders')).status()).toBe(401);
  });
});
