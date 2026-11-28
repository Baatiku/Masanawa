import {describe,expect,it} from 'vitest';
import {walletAction,canHandoffWallet,walletHandoff,walletTaskLabel} from './citizenvoice_wallet.js';
describe('Signed-in canonical wallet handoff',()=>{
 const channelId='12345678-1234-1234-1234-123456789abc';
 const env={MASANAWA_CITIZENVOICE_WHATSAPP_PILOT_CHANNELS:channelId,MASANAWA_CITIZENVOICE_WHATSAPP_WALLET_CHANNELS:channelId};
 const ctx={channelId,numberPurpose:'service',roleLevel:5,permissions:['advanced_actions']};
 it('detects only wallet navigation intents and never forwards raw payment details',()=>{
  expect(walletAction('Send ₦1000 to @someone')).toBe('send');
  expect(walletAction('Tura kuɗi')).toBe('send');
  expect(walletAction('Request money')).toBe('request');
  expect(walletAction('Transaction history')).toBe('activity');
  expect(walletAction('Send me Kano news')).toBeNull();
  expect(walletAction('Buy airtime')).toBe('airtime');
  expect(walletAction('Resume my transfer')).toBe('send');
  expect(walletAction('Resume money request')).toBe('request');
  expect(walletAction('Ci gaba da neman kuɗi')).toBe('request');
  expect(walletAction('Resume transaction history')).toBe('activity');
  expect(walletAction('Ci gaba da duba tarihin ciniki')).toBe('activity');
  expect(walletTaskLabel('utility',true)).toContain('ci gaba da biyan kuɗin wuta');
  expect(walletTaskLabel('airtime',false)).toContain('resume airtime purchase');
  expect(walletAction('Ci gaba da biyan kuɗin wuta')).toBe('utility');
  expect(walletAction('Pay electricity bill')).toBe('utility');
  expect(walletAction('Biya kuɗin wuta')).toBe('utility');
  expect(walletHandoff('https://example.com','send',false)).toContain('https://example.com/?tab=wallet&walletAction=send');
  expect(walletHandoff('https://example.com','send',false)).toContain('No money has been sent or debited');
 });
 it('requires a dedicated qualified channel and advanced permission',()=>{
  expect(canHandoffWallet(ctx,env)).toBe(true);
  expect(canHandoffWallet(ctx,env,'airtime')).toBe(false);
  expect(canHandoffWallet(ctx,{...env,MASANAWA_CITIZENVOICE_WHATSAPP_BILLS_CHANNELS:channelId},'airtime')).toBe(true);
  expect(canHandoffWallet({...ctx,numberPurpose:'personal'},env)).toBe(false);
  expect(canHandoffWallet({...ctx,permissions:[]},env)).toBe(false);
  expect(canHandoffWallet(ctx,{})).toBe(false);
 });
});
