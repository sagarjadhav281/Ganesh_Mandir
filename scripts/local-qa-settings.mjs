// Disposable settings for browser checks, restricted to the local demo emulator.
import { readFileSync } from 'node:fs';
const identity=JSON.parse(readFileSync('admin-identity.json','utf8'));
const base='http://127.0.0.1:8080/v1/projects/demo-ganesh-local/databases/(default)/documents/';
const marker='LOCAL_QA_DO_NOT_PAY';
const documents={
  'mandalConfig/main':{mandalNameMr:'स्थानिक चाचणी - पैसे पाठवू नका',mandalNameEn:'LOCAL QA - DO NOT PAY',regNumber:'LOCAL-QA-ONLY',addressMr:'फक्त स्थानिक एम्युलेटर चाचणी',addressEn:'Local emulator fixture, not official details',festivalYear:String(new Date().getFullYear()),upiId:'qa.mandal@bank',treasurerName:'LOCAL QA ONLY',helplinePhone:'0000000000',updatedBy:identity.uid,qaFixtureMarker:marker},
  'queueMetrics/main':{pendingUpiAmount:0,pendingUpiCount:0,outstandingPledgesAmount:0,outstandingPledgesCount:0,qaFixtureMarker:marker},
};
for(const [path,value] of Object.entries(documents)) {
  const url=base+path;
  if(process.argv.includes('--clear')) {
    const current=await fetch(url,{headers:{Authorization:'Bearer owner'}});
    if(current.status===404)continue;
    const data=await current.json();
    if(data.fields?.qaFixtureMarker?.stringValue!==marker)throw new Error('Refusing to remove non-fixture settings.');
    const response=await fetch(url,{method:'DELETE',headers:{Authorization:'Bearer owner'}});
    if(!response.ok)throw new Error('Local fixture cleanup failed.');
  } else {
    const fields=Object.fromEntries(Object.entries(value).map(([key,value])=>[key,typeof value==='number'?{integerValue:String(value)}:{stringValue:value}]));
    const response=await fetch(url+'?currentDocument.exists=false',{method:'PATCH',headers:{Authorization:'Bearer owner','Content-Type':'application/json'},body:JSON.stringify({fields})});
    if(!response.ok)throw new Error('Refusing to overwrite existing local settings.');
  }
}
console.log(process.argv.includes('--clear')?'Removed only marked local QA settings.':'Created marked local QA settings. This is not official payment information; do not pay.');
