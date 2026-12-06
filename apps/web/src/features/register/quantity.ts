/** Only known, tracked, non-backorder stock constrains local quantity increases. Server remains authoritative. */
export function knownQuantityLimit(tracked:boolean,backorder:boolean,onHand:number|undefined):number|undefined {
  return tracked&&!backorder&&onHand!==undefined&&Number.isSafeInteger(onHand)?Math.max(0,onHand):undefined;
}
export function quantityAllowed(current:number,next:number,limit:number|undefined):boolean {
  return Number.isSafeInteger(next)&&next>=0&&next<=100000&&(limit===undefined||next<=limit||next<current);
}
