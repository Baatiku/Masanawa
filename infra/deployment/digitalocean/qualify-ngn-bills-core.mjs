/** Read-only qualification of explicitly approved NGN airtime/utility products.
 * No customer identifier, provider payment, database mutation or approval renewal. */
function kobo(s){
 if(typeof s!=='string'||!/^(0|[1-9]\d{0,7})(?:\.\d{1,2}0*)?$/.test(s))return null;
 const [whole,fraction='']=s.split('.');
 const n=Number(whole)*100+Number((fraction+'00').slice(0,2));
 return Number.isSafeInteger(n)?n:null;
}
export async function qualifyBillCatalogue({approved,provider,now=Date.now()}){
 if(!Array.isArray(approved)||!approved.length||approved.length>100)throw Error('invalid_approved_catalogue');
 const itemsByBiller=new Map(),results=[];
 for(const [index,item] of approved.entries()){
  let reason='matched',fixedKobo=null;
  if(!Number.isFinite(Date.parse(item.expiresAt))||Date.parse(item.expiresAt)<=now)reason='approval_expired';
  else{
   if(!itemsByBiller.has(item.billerCode)){
    try{
     const live=await provider.listItems(item.billerCode);
     itemsByBiller.set(item.billerCode,Array.isArray(live)?live:null);
    }catch{itemsByBiller.set(item.billerCode,null);}
   }
   const live=itemsByBiller.get(item.billerCode);
   if(!live)reason='provider_unavailable';
   else{
    const matches=live.filter(x=>x&&x.billerCode===item.billerCode&&x.itemCode===item.itemCode);
    if(matches.length!==1)reason='item_missing_or_ambiguous';
    else if(matches[0].currency!=='NGN')reason='currency_mismatch';
    else{
     fixedKobo=kobo(matches[0].amount);
     if(fixedKobo===null)reason='invalid_provider_amount';
     else if(fixedKobo>0&&(fixedKobo<item.minKobo||fixedKobo>item.maxKobo))reason='price_outside_approval';
    }
   }
  }
  results.push({index,kind:item.kind,result:reason,...(reason==='matched'?{fixedKobo}: {})});
 }
 const matched=results.filter(x=>x.result==='matched').length;
 return {catalogueQualified:matched===approved.length,matched,unmatched:approved.length-matched,results,
  customerValidation:'not_exercised',paymentSettlement:'not_exercised',refunds:'not_exercised'};
}
