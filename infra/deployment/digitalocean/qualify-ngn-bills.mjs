/** Run inside the exact reviewed Gateway image on the allowlisted Droplet.
 * Reads provider product metadata only. Never turns on the service. */
import {createRequire} from 'node:module';
import {qualifyBillCatalogue} from './qualify-ngn-bills-core.mjs';
import {parseApprovedBills} from '../../../services/gateway/dist/ngn_bills/service.js';
const gateway=createRequire(new URL('../../../services/gateway/package.json',import.meta.url));
const {FlutterwaveBillsClient,FlutterwaveHttpTransport}=await import(gateway.resolve('@masanawa/providers'));
let stage='configuration';
try{
 const missing=['FLUTTERWAVE_SECRET_KEY','FLUTTERWAVE_WEBHOOK_SECRET_HASH','MASANAWA_NGN_BILL_APPROVALS_JSON'].filter(k=>!process.env[k]?.trim());
 if(missing.length){
  console.error(JSON.stringify({event:'ngn_bills.qualification.failed',stage,code:'missing_settings',missing}));
  process.exitCode=1;
 }else{
  const approved=parseApprovedBills(process.env.MASANAWA_NGN_BILL_APPROVALS_JSON);
  stage='provider_catalogue';
  const provider=new FlutterwaveBillsClient({secretKey:process.env.FLUTTERWAVE_SECRET_KEY.trim(),country:'NG',transport:new FlutterwaveHttpTransport({})});
  const categories=await provider.listCategories();
  if(!Array.isArray(categories)||!categories.length)throw Error('empty_catalogue');
  const result=await qualifyBillCatalogue({approved,provider});
  console.log(JSON.stringify({event:'ngn_bills.qualification.catalogue',...result}));
  if(!result.catalogueQualified)process.exitCode=1;
 }
}catch{
 // Provider errors and raw configuration can contain sensitive information.
 console.error(JSON.stringify({event:'ngn_bills.qualification.failed',stage,code:'qualification_unavailable'}));
 process.exitCode=1;
}
