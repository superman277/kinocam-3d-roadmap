import {prepare,trace} from './rod_trace.js';
import {thermal} from './rod_heat.js';
self.onmessage=({data})=>{
  try{
    const d=prepare(data),op=trace(d),result=thermal(d,op);
    delete result.op.heat;
    self.postMessage({result},[result.values.buffer]);
  }catch(error){self.postMessage({error:error.message})}
};
