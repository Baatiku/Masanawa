import {expect,it} from 'vitest';
import {publicRatingSummary,validCivicRatingBody} from './civic_rating_routes.js';
it('suppresses small samples and publishes only coarse aggregate statistics',()=>{
 expect(publicRatingSummary([0,0,0,0,19])).toEqual({published:false,minimum:20,count:null,average:null,approval:null});
 expect(publicRatingSummary([2,2,4,6,6])).toEqual({published:true,minimum:20,count:20,average:3.6,approval:60});
 expect(publicRatingSummary([0,0,0,0,23]).count).toBe(20);
});
it('requires voluntary consent and rejects comments, invalid ratings and arbitrary input',()=>{
 expect(validCivicRatingBody({score:5,consentVersion:1})).toBe(true);
 expect(validCivicRatingBody({score:5,consentVersion:2})).toBe(true);
 expect(validCivicRatingBody({score:null})).toBe(true);
 for(const value of [{score:5},{score:0,consentVersion:1},{score:2.5,consentVersion:1},{score:5,consentVersion:1,comment:'text'},{score:null,consentVersion:1},null])expect(validCivicRatingBody(value)).toBe(false);
});

import {liveProfileRatingSummary,selectedProfileRatingSummary} from './civic_rating_routes.js';
it('publishes live profile counts from the first assessment, including edits/removal and neutral responses',()=>{
 expect(liveProfileRatingSummary([0,0,0,0,0])).toEqual({published:false,minimum:1,count:null,average:null,approval:null});
 expect(liveProfileRatingSummary([0,0,0,0,1])).toEqual({published:true,minimum:1,count:1,average:5,approval:100});
 expect(liveProfileRatingSummary([1,0,1,0,1])).toMatchObject({count:3,approval:33});
 expect(liveProfileRatingSummary([1,0,0,0,0])).toMatchObject({count:1,approval:0});
});

it('does not publish precise results from prior coarse-only consent',()=>{
 expect(selectedProfileRatingSummary([0,0,0,0,1],[0,0,0,0,0])).toMatchObject({published:false,minimum:20,count:null});
 expect(selectedProfileRatingSummary([0,0,0,0,2],[0,0,0,0,1])).toMatchObject({published:true,minimum:1,count:1,approval:100});
});
